import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 补齐 `miaoshou_temu_templates` 的建表语句。
 *
 * 这张表此前只靠开发环境 `synchronize` 自动创建，生产（synchronize=false）
 * 全新部署时表不存在，模板接口会直接 500。这里按实体定义补齐，
 * 并对更早用过 synchronize 的库做列级兜底（表存在但缺 defaultPackage）。
 */
export class CreateMiaoshouTemuTemplates1795000000000 implements MigrationInterface {
  name = 'CreateMiaoshouTemuTemplates1795000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE IF NOT EXISTS miaoshou_temu_templates (
      id varchar(64) NOT NULL,
      name varchar(80) NOT NULL DEFAULT '',
      categoryId varchar(40) NOT NULL DEFAULT '',
      categoryName varchar(160) NOT NULL DEFAULT '',
      categoryPath varchar(500) NOT NULL DEFAULT '',
      unit int NOT NULL DEFAULT 15,
      imageRatio varchar(20) NOT NULL DEFAULT '1:1',
      originCountry varchar(80) NOT NULL DEFAULT '',
      originProvince varchar(80) NOT NULL DEFAULT '',
      titleRule text NULL,
      imagePrompt text NULL,
      packageNote text NULL,
      manualNote text NULL,
      groupName varchar(40) NOT NULL DEFAULT '通用模板',
      boundCategories json NULL,
      carouselPrompts json NULL,
      defaultPackage json NULL,
      pricing json NULL,
      selectedPids json NULL,
      attributeDefaults json NULL,
      isActive tinyint(1) NOT NULL DEFAULT 0,
      sortOrder int NOT NULL DEFAULT 0,
      updatedAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX IDX_miaoshou_temu_templates_active (isActive),
      PRIMARY KEY (id)
    ) ENGINE=InnoDB`);

    // 早期由 synchronize 建过表的环境可能没有 defaultPackage 列
    if (!(await queryRunner.hasColumn('miaoshou_temu_templates', 'defaultPackage'))) {
      await queryRunner.query('ALTER TABLE miaoshou_temu_templates ADD COLUMN defaultPackage json NULL');
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS miaoshou_temu_templates');
  }
}
