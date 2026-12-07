import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 给商品结果加快照版本号与最后编辑人。
 *
 * 多人同时编辑同一商品时，原来的 upsert 是「后写覆盖先写」且没有任何提示。
 * 加 version 后，保存可以带 expectedVersion 做条件更新，冲突时返回 409；
 * updatedBy 只存用户名（不存昵称快照），用于在冲突提示里说清「谁刚刚改过」。
 */
export class AddMiaoshouProductResultVersion1795000500000
  implements MigrationInterface
{
  name = 'AddMiaoshouProductResultVersion1795000500000';

  async up(queryRunner: QueryRunner): Promise<void> {
    if (!(await queryRunner.hasTable('miaoshou_product_results'))) return;

    const hasVersion = await queryRunner.query(
      "SHOW COLUMNS FROM miaoshou_product_results LIKE 'version'",
    );
    if (!hasVersion.length) {
      await queryRunner.query(
        'ALTER TABLE miaoshou_product_results ADD COLUMN version int NOT NULL DEFAULT 0',
      );
    }

    const hasUpdatedBy = await queryRunner.query(
      "SHOW COLUMNS FROM miaoshou_product_results LIKE 'updatedBy'",
    );
    if (!hasUpdatedBy.length) {
      await queryRunner.query(
        "ALTER TABLE miaoshou_product_results ADD COLUMN updatedBy varchar(64) NOT NULL DEFAULT ''",
      );
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    if (!(await queryRunner.hasTable('miaoshou_product_results'))) return;
    const columns = await queryRunner.query(
      "SHOW COLUMNS FROM miaoshou_product_results LIKE 'version'",
    );
    if (columns.length) {
      await queryRunner.query(
        'ALTER TABLE miaoshou_product_results DROP COLUMN version',
      );
    }
    const updatedBy = await queryRunner.query(
      "SHOW COLUMNS FROM miaoshou_product_results LIKE 'updatedBy'",
    );
    if (updatedBy.length) {
      await queryRunner.query(
        'ALTER TABLE miaoshou_product_results DROP COLUMN updatedBy',
      );
    }
  }
}
