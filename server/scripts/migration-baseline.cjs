#!/usr/bin/env node
/**
 * 迁移基线（baseline）。
 *
 * 用途：数据库是在「迁移体系之前」用 synchronize 建好的（现网、开发机都是），
 * 直接跑 migration:run 会把 70 条历史迁移重放一遍，而它们在已有表上会冲突。
 * 这个脚本把基线 + 历史迁移登记为「已执行」，之后 migration:run 只会跑新增迁移。
 *
 * 用法：
 *   npm run migration:baseline -- --dry-run    # 只看会写什么
 *   npm run migration:baseline                # 实际写入
 *   npm run migration:baseline -- --force     # migrations 表已有记录时强制补登
 *
 * 新库不要用这个脚本，直接 `npm run migration:run` 走基线迁移建全表。
 */
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');

const ROOT = path.resolve(__dirname, '..');
const BASELINE = { name: 'InitialSchema1788000000000', timestamp: 1788000000000 };
/** 基线之后新增的迁移：不能登记为已执行，必须让 migration:run 真正跑一遍 */
const KEEP_PENDING = new Set([
  'CreateMiaoshouTemuTemplates1795000000000',
  'AddAli1688BrowserTokenLastClient1795000100000',
]);
/** 判断「这是不是一套已经建好的库」的关键表 */
const REQUIRED_TABLES = ['users', 'roles', 'permissions', 'miaoshou_temu_templates'];
const MIN_TABLES = 60;

function loadEnv() {
  const envPath = path.join(ROOT, '.env');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const index = trimmed.indexOf('=');
    if (index < 0) continue;
    const key = trimmed.slice(0, index).trim();
    if (process.env[key] === undefined) {
      process.env[key] = trimmed.slice(index + 1).trim().replace(/^"(.*)"$/, '$1');
    }
  }
}

/** 归档迁移：文件名 `{timestamp}-{Name}.ts` → TypeORM 记录的 `${Name}${timestamp}` */
function readArchivedMigrations() {
  const dirs = ['src/migrations/archive', 'dist/migrations/archive'].map((dir) => path.join(ROOT, dir));
  const dir = dirs.find((candidate) => fs.existsSync(candidate));
  if (!dir) throw new Error('找不到迁移归档目录 src/migrations/archive');
  const found = new Map();
  for (const file of fs.readdirSync(dir)) {
    const match = file.match(/^(\d+)-(.+)\.(ts|js)$/);
    if (!match) continue;
    const [, timestamp, name] = match;
    // 归档目录里的都是被基线取代的历史迁移，全部登记为已执行
    found.set(`${name}${timestamp}`, Number(timestamp));
  }
  return [...found.entries()].map(([name, timestamp]) => ({ name, timestamp }));
}

(async () => {
  loadEnv();
  const dryRun = process.argv.includes('--dry-run');
  const force = process.argv.includes('--force');
  const database = process.env.DB_NAME || 'fullstack_seed';

  const connection = await mysql.createConnection({
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASS || '',
    database,
  });

  try {
    const [tableRows] = await connection.query(
      `SELECT table_name AS name FROM information_schema.tables WHERE table_schema = ? AND table_type = 'BASE TABLE'`,
      [database],
    );
    const tables = new Set(tableRows.map((row) => row.name));
    const missing = REQUIRED_TABLES.filter((table) => !tables.has(table));
    if (tables.size < MIN_TABLES || missing.length) {
      throw new Error(
        `这个库看起来还没有建好（表 ${tables.size} 张${missing.length ? `，缺 ${missing.join('/')}` : ''}）。` +
          '新库请直接执行 `npm run migration:run`，不要用基线脚本。',
      );
    }

    const [migrationsTable] = await connection.query(`SHOW TABLES LIKE 'migrations'`);
    const hasMigrationsTable = migrationsTable.length > 0;
    const already = new Set();
    if (hasMigrationsTable) {
      const [rows] = await connection.query('SELECT name FROM migrations');
      for (const row of rows) already.add(row.name);
      if (already.size && !force) {
        throw new Error(
          `migrations 表里已有 ${already.size} 条记录，基线可能已经执行过。` +
            '确认要补登请加 --force（不会重复插入同名记录）。',
        );
      }
    }

    const archived = readArchivedMigrations();
    const plan = [BASELINE, ...archived]
      .filter((migration) => !KEEP_PENDING.has(migration.name) && !already.has(migration.name))
      .sort((left, right) => left.timestamp - right.timestamp);

    console.log(`库：${database}　表：${tables.size} 张　历史迁移：${archived.length} 条`);
    console.log(`待登记：${plan.length} 条（基线 1 + 历史 ${plan.length - 1}）`);

    if (dryRun) {
      for (const migration of plan.slice(0, 5)) console.log(`  · ${migration.name}`);
      if (plan.length > 5) console.log(`  · …其余 ${plan.length - 5} 条`);
      console.log('dry-run：未写入任何记录');
      return;
    }

    if (!hasMigrationsTable) {
      await connection.query(
        'CREATE TABLE `migrations` (`id` int NOT NULL AUTO_INCREMENT, `timestamp` bigint NOT NULL, `name` varchar(255) NOT NULL, PRIMARY KEY (`id`)) ENGINE=InnoDB',
      );
      console.log('已创建 migrations 表');
    }

    if (plan.length) {
      await connection.query('INSERT INTO migrations (timestamp, name) VALUES ?', [
        plan.map((migration) => [migration.timestamp, migration.name]),
      ]);
    }

    const [rows] = await connection.query('SELECT COUNT(*) AS total FROM migrations');
    console.log(`登记完成：migrations 共 ${rows[0].total} 条`);
    console.log(`保留待执行：${[...KEEP_PENDING].join('、')}`);
    console.log('下一步：npm run migration:run');
  } finally {
    await connection.end();
  }
})().catch((error) => {
  console.error(`基线失败：${error.message}`);
  process.exit(1);
});
