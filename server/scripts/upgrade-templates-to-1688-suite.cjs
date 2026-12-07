/**
 * 把数据库里已有模板的 carouselPrompts 全量替换为 1688 七槽套图（含项目尺寸图）。
 *
 * 前置：先在 server 目录执行 `npm run build`（本脚本读 dist 的新模块）。
 * 默认 dry-run，只打印将要改哪些模板；确认后加 `--apply` 才写库。
 * 写库前会把将更新的行备份到 scripts/backups/。
 *
 * 注意：这会覆盖模板里已有的自定义轮播提示词。已有 1688 标记的模板会跳过。
 *
 * 运行：
 *   node scripts/upgrade-templates-to-1688-suite.cjs
 *   node scripts/upgrade-templates-to-1688-suite.cjs --apply
 */
const mysql = require('mysql2/promise');
const fs = require('fs');
const path = require('path');

const { build1688SuitePrompts } = require('../dist/channels/miaoshou/temu/temu-1688-suite-presets');

const APPLY = process.argv.includes('--apply');

function has1688Suite(value) {
  try {
    return JSON.stringify(value ?? []).includes('【1688套图｜');
  } catch {
    return false;
  }
}

(async () => {
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASS || '',
    database: process.env.DB_NAME || 'fullstack_seed',
    charset: 'utf8mb4',
  });
  try {
    const [rows] = await conn.execute(
      'SELECT id, name, categoryName, imagePrompt, carouselPrompts FROM miaoshou_temu_templates ORDER BY sortOrder, id',
    );
    const plan = rows.map((row) => ({
      id: row.id,
      name: row.name,
      category: String(row.categoryName || row.name || '').trim(),
      oldCount: Array.isArray(row.carouselPrompts) ? row.carouselPrompts.length : 0,
      skip: has1688Suite(row.carouselPrompts),
      next: build1688SuitePrompts(String(row.categoryName || row.name || '').trim(), true),
      row,
    }));

    console.log(`共 ${plan.length} 条模板；${APPLY ? 'APPLY 模式' : 'DRY-RUN 模式（加 --apply 才写库）'}`);
    for (const item of plan) {
      console.log(
        `${item.skip ? '跳过（已是 1688）' : '待替换'} ${item.id}｜${item.name}｜旧 ${item.oldCount} 张 → 新 ${item.next.length} 张｜${item.category}`,
      );
    }

    const targets = plan.filter((item) => !item.skip);
    if (!APPLY) {
      console.log(`\n将替换 ${targets.length} 条；确认后执行：node scripts/upgrade-templates-to-1688-suite.cjs --apply`);
      return;
    }
    if (!targets.length) {
      console.log('没有需要替换的模板。');
      return;
    }

    const backupDir = path.join(__dirname, 'backups');
    fs.mkdirSync(backupDir, { recursive: true });
    const backupFile = path.join(backupDir, `templates-before-1688-suite-${Date.now()}.json`);
    fs.writeFileSync(
      backupFile,
      JSON.stringify(targets.map((item) => item.row), null, 2),
      'utf8',
    );
    console.log(`已备份 ${targets.length} 条旧值 → ${backupFile}`);

    let done = 0;
    for (const item of targets) {
      await conn.execute(
        'UPDATE miaoshou_temu_templates SET carouselPrompts = ?, updatedAt = NOW() WHERE id = ?',
        [JSON.stringify(item.next), item.id],
      );
      done++;
      console.log(`已替换 ${item.id}｜${item.name}｜${item.next.length} 张`);
    }
    console.log(`完成：${done} 条模板已换成 1688 七槽 + 尺寸图。`);
  } finally {
    await conn.end();
  }
})().catch((err) => {
  console.error('迁移失败：', err);
  process.exit(1);
});
