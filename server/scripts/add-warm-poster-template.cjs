/**
 * 把「电商海报（自动风格）」内置模板写入已存在的模板表（幂等）。
 *
 * 背景：miaoshou-temu-template.service.list() 仅在模板表为空时才种入内置模板；
 * upgrade-all-templates-from-source.cjs 只 UPDATE 库中已存在的 id，会跳过新模板。
 * 因此对已有数据库，需要本脚本把新增的 img-warm-poster-ecom 模板插入进去。
 *
 * 前置：先 npm run build（确保 dist 是最新源码，脚本从 dist 读取模板定义）。
 * 运行：node scripts/add-warm-poster-template.cjs
 * 幂等：已存在则更新其提示词与轮播，不重复插入、不改动其它模板。
 * 运行前把目标行备份到 scripts/backups/。
 */
const mysql = require('mysql2/promise');
const fs = require('fs');
const path = require('path');

const {
  BUILTIN_IMAGE_TEMPLATES,
} = require('../dist/channels/miaoshou/miaoshou-temu-builtin-templates');

const DEFAULT_PRICING = {
  mode: 'formula',
  fixedPrice: 0,
  minPrice: 0,
  maxPrice: 0,
  profit: 2,
  headFee: 1.2,
  exchangeRate: 3.5,
  coefficient: 0.6,
};
const DEFAULT_PACKAGE = { length: 0, width: 0, height: 0, weight: 0 };
const TARGET_ID = 'img-warm-poster-ecom';

(async () => {
  const tpl = BUILTIN_IMAGE_TEMPLATES.find((item) => item.id === TARGET_ID);
  if (!tpl) {
    throw new Error(`编译产物中未找到 ${TARGET_ID}，请先执行 npm run build`);
  }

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
      'SELECT id, name, imagePrompt, carouselPrompts FROM miaoshou_temu_templates WHERE id = ?',
      [TARGET_ID],
    );
    const backupDir = path.join(__dirname, 'backups');
    fs.mkdirSync(backupDir, { recursive: true });
    const backupFile = path.join(backupDir, `warm-poster-before-${Date.now()}.json`);
    fs.writeFileSync(backupFile, JSON.stringify(existing, null, 2), 'utf8');
    console.log('已备份目标行 →', backupFile, '（库中命中', existing.length, '条）');

    const [maxSort] = await conn.execute(
      'SELECT COALESCE(MAX(sortOrder), -1) AS maxSort FROM miaoshou_temu_templates',
    );
    const sortOrder = Number(maxSort[0]?.maxSort ?? -1) + 1;

    const params = [
      tpl.id,
      tpl.name || '电商海报（自动风格）',
      tpl.categoryId || '',
      tpl.categoryName || '',
      tpl.categoryPath || '',
      tpl.unit ?? 15,
      tpl.imageRatio || '4:5',
      tpl.originCountry || 'CN',
      tpl.originProvince || '',
      tpl.titleRule || null,
      tpl.imagePrompt || null,
      tpl.packageNote || null,
      tpl.manualNote || null,
      tpl.groupName || '通用模板',
      JSON.stringify(tpl.boundCategories ?? []),
      JSON.stringify(tpl.carouselPrompts ?? []),
      JSON.stringify(tpl.aliases ?? []),
      JSON.stringify(DEFAULT_PACKAGE),
      JSON.stringify(DEFAULT_PRICING),
      JSON.stringify([]),
      JSON.stringify([]),
      existing.length ? 0 : 0, // 不抢占当前生效模板
      sortOrder,
    ];

    await conn.execute(
      `INSERT INTO miaoshou_temu_templates
        (id, name, categoryId, categoryName, categoryPath, unit, imageRatio,
         originCountry, originProvince, titleRule, imagePrompt, packageNote, manualNote,
         groupName, boundCategories, carouselPrompts, aliases, defaultPackage,
         pricing, selectedPids, attributeDefaults, isActive, sortOrder, updatedAt)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NOW())
       ON DUPLICATE KEY UPDATE
         name=VALUES(name), categoryId=VALUES(categoryId), categoryName=VALUES(categoryName),
         categoryPath=VALUES(categoryPath), imageRatio=VALUES(imageRatio),
         titleRule=VALUES(titleRule), imagePrompt=VALUES(imagePrompt),
         packageNote=VALUES(packageNote), manualNote=VALUES(manualNote),
         groupName=VALUES(groupName), boundCategories=VALUES(boundCategories),
         carouselPrompts=VALUES(carouselPrompts), updatedAt=NOW()`,
      params,
    );

    const [check] = await conn.execute(
      `SELECT id, name, imageRatio,
              LENGTH(imagePrompt) AS len, JSON_LENGTH(carouselPrompts) AS cnt, isActive
       FROM miaoshou_temu_templates WHERE id = ?`,
      [TARGET_ID],
    );
    console.log('写入结果：');
    for (const row of check)
      console.log(`  ${row.id}｜${row.name}｜比例 ${row.imageRatio}｜总要求 ${row.len} 字｜轮播 ${row.cnt} 张｜isActive=${row.isActive}`);
  } finally {
    await conn.end();
  }
})().catch((err) => {
  console.error('写入失败：', err);
  process.exit(1);
});
