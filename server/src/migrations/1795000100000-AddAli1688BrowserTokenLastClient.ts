import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 采集插件支持多浏览器后，令牌需要记录「最近一次是哪个浏览器在用」。
 * 生产环境 synchronize 关闭，必须显式加列。
 */
export class AddAli1688BrowserTokenLastClient1795000100000 implements MigrationInterface {
  name = 'AddAli1688BrowserTokenLastClient1795000100000';

  async up(queryRunner: QueryRunner): Promise<void> {
    if (!(await queryRunner.hasTable('ali1688_browser_tokens'))) return;
    if (await queryRunner.hasColumn('ali1688_browser_tokens', 'lastClient')) return;
    await queryRunner.query('ALTER TABLE ali1688_browser_tokens ADD COLUMN lastClient varchar(120) NULL');
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    if (!(await queryRunner.hasTable('ali1688_browser_tokens'))) return;
    if (!(await queryRunner.hasColumn('ali1688_browser_tokens', 'lastClient'))) return;
    await queryRunner.query('ALTER TABLE ali1688_browser_tokens DROP COLUMN lastClient');
  }
}
