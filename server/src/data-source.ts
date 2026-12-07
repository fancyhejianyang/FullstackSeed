import 'reflect-metadata';
import { existsSync, readFileSync } from 'fs';
import { resolve } from 'path';
import { DataSource } from 'typeorm';

function loadEnvFile() {
  const envPath = resolve(process.cwd(), '.env');
  if (!existsSync(envPath)) return;

  const lines = readFileSync(envPath, 'utf8').split(/\r?\n/);
  lines.forEach((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return;
    const index = trimmed.indexOf('=');
    if (index < 0) return;
    const key = trimmed.slice(0, index).trim();
    const value = trimmed
      .slice(index + 1)
      .trim()
      .replace(/^"(.*)"$/, '$1');
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  });
}

loadEnvFile();

const dataSource = new DataSource({
  type: 'mysql',
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3306),
  username: process.env.DB_USER || 'root',
  password: process.env.DB_PASS || '',
  database: process.env.DB_NAME || 'fullstack_seed',
  entities: [__dirname + '/**/*.entity{.ts,.js}'],
  // 历史迁移已归档到 migrations/archive（无法在空库重放），
  // 现行迁移以 1788000000000-InitialSchema 为基线；glob 不递归，归档目录不会被加载。
  // 仍用 extglob 排除 *.spec，避免 TypeORM CLI 把测试文件当迁移加载并触发 `describe is not defined`。
  migrations: [__dirname + '/migrations/!(*.spec){.ts,.js}'],
  synchronize: false,
});

export default dataSource;
