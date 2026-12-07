/**
 * 从源码编译产物读取所有内置模板，覆盖更新数据库里现有的对应模板。
 * 源码是唯一真相（seed 与库升级都读它），避免口径漂移。
 *
 * 覆盖范围（数据库里除 7 条 auto-* 之外的全部 11 条）：
 *   - 9 条 img-*：imagePrompt + 7 张 carousel，取自 BUILTIN_IMAGE_TEMPLATES
 *   - 2 条 seed-*：imagePrompt 取 WHITE_BG_RULE，carousel 取 buildTemuCarouselPrompts(品类)
 *
 * 前置：先 npm run build（确保 dist 是最新源码）。
 * 运行：node scripts/upgrade-all-templates-from-source.cjs
 * 运行前把将更新的行备份到 scripts/backups/。
 */
const mysql = require('mysql2/promise');
const fs = require('fs');
const path = require('path');

const {
  BUILTIN_IMAGE_TEMPLATES,
  WHITE_BG_RULE,
  buildTemuImageRule,
} = require('../dist/channels/miaoshou/miaoshou-temu-builtin-templates');
const { build1688SuitePrompts } = require('../dist/channels/miaoshou/temu/temu-1688-suite-presets');

// 2 条 seed 与其品类（与 miaoshou-temu-template.service.ts 的 SEED_TEMPLATES 一致）
const SEED_CATEGORY = {
  'seed-statue': { category: '雕像摆件', subject: '雕像摆件', selling: '造型比例与表面涂装质感' },
  'seed-pen-holder': { category: '笔筒', subject: '笔筒', selling: '材质工艺与桌面收纳容量' },
};

function buildUpdateRows() {
  const rows = [];
  for (const t of BUILTIN_IMAGE_TEMPLATES) {
    rows.push({
      id: t.id,
      // 每条 img-* 现在有自己的品类定制 5 段式总要求，直接取源码值；
      // 轮播统一换成 1688 七槽套图（含尺寸图），不再沿用旧的 6 张 Temu 提示词
      imagePrompt: t.imagePrompt,
      carouselPrompts: build1688SuitePrompts(t.categoryName || t.name || ''),
    });
  }
  for (const [id, meta] of Object.entries(SEED_CATEGORY)) {
    rows.push({
      id,
      imagePrompt: buildTemuImageRule(meta.subject, meta.selling),
      carouselPrompts: build1688SuitePrompts(meta.category),
    });
  }
  return rows;
}

(async () => {
  const updates = buildUpdateRows();
  const ids = updates.map((r) => r.id);
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASS || '',
    database: process.env.DB_NAME || 'fullstack_seed',
    charset: 'utf8mb4',
  });
  try {
    const [existing] = await conn.execute(
      `SELECT id, name, imagePrompt, carouselPrompts FROM miaoshou_temu_templates WHERE id IN (${ids.map(() => '?').join(',')})`,
      ids,
    );
    const backupDir = path.join(__dirname, 'backups');
    fs.mkdirSync(backupDir, { recursive: true });
    const backupFile = path.join(backupDir, `templates-before-source-upgrade-${Date.now()}.json`);
    fs.writeFileSync(backupFile, JSON.stringify(existing, null, 2), 'utf8');
    console.log('已备份旧值 →', backupFile, '（库中命中', existing.length, '条）');

    const existingIds = new Set(existing.map((r) => r.id));
    let done = 0;
    for (const u of updates) {
      if (!existingIds.has(u.id)) {
        console.log('跳过（库中不存在）', u.id);
        continue;
      }
      await conn.execute(
        'UPDATE miaoshou_temu_templates SET imagePrompt = ?, carouselPrompts = ?, updatedAt = NOW() WHERE id = ?',
        [u.imagePrompt, JSON.stringify(u.carouselPrompts), u.id],
      );
      console.log(`已升级 ${u.id}｜总要求 ${u.imagePrompt.length} 字｜轮播 ${u.carouselPrompts.length} 张`);
      done++;
    }

    const [check] = await conn.execute(
      `SELECT id, LENGTH(imagePrompt) AS len, JSON_LENGTH(carouselPrompts) AS cnt FROM miaoshou_temu_templates WHERE id IN (${ids.map(() => '?').join(',')})`,
      ids,
    );
    console.log('校验结果（共更新', done, '条）：');
    for (const row of check) console.log(`  ${row.id}  len=${row.len}  cnt=${row.cnt}`);
  } finally {
    await conn.end();
  }
})().catch((err) => {
  console.error('升级失败：', err);
  process.exit(1);
});
