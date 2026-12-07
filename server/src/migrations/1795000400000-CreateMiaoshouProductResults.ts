import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * AI 转换结果落库（刷新后不再丢）。
 *
 * 结果体量几 KB–几十 KB，且结构随 prompt 演进而变，所以整份 JSON 存 longtext，
 * 不拆字段；图片单独一列 json，方便列表页直接展示。
 * 只在表不存在时创建，兼容手工建过表的库。
 */
export class CreateMiaoshouProductResults1795000400000 implements MigrationInterface {
  name = 'CreateMiaoshouProductResults1795000400000';

  async up(queryRunner: QueryRunner): Promise<void> {
    if (await queryRunner.hasTable('miaoshou_product_results')) return;
    await queryRunner.query(`
      CREATE TABLE miaoshou_product_results (
        id varchar(120) NOT NULL,
        resultJson longtext NULL,
        images json NULL,
        source varchar(20) NOT NULL DEFAULT '',
        updatedAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (id),
        KEY IDX_miaoshou_product_results_updated (updatedAt)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    if (!(await queryRunner.hasTable('miaoshou_product_results'))) return;
    await queryRunner.query('DROP TABLE miaoshou_product_results');
  }
}
