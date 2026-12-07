import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 模板增加匹配别名（中英同义词）。
 *
 * 背景：妙手采集箱标题是英文、模板类目是中文，规则层对这类商品命中率接近 0，
 * 每次匹配都要调模型（15 条约 50 秒）。生成模板时模型已经给出中英关键词，
 * 但只用于选类目就丢了；落进这一列后，同品类商品可在本地命中。
 *
 * 只在列不存在时添加，兼容已被手工加过列的库。
 */
export class AddMiaoshouTemplateAliases1795000300000 implements MigrationInterface {
  name = 'AddMiaoshouTemplateAliases1795000300000';

  async up(queryRunner: QueryRunner): Promise<void> {
    if (!(await queryRunner.hasTable('miaoshou_temu_templates'))) return;
    if (await queryRunner.hasColumn('miaoshou_temu_templates', 'aliases')) return;
    await queryRunner.query('ALTER TABLE miaoshou_temu_templates ADD COLUMN aliases json NULL');
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    if (!(await queryRunner.hasTable('miaoshou_temu_templates'))) return;
    if (!(await queryRunner.hasColumn('miaoshou_temu_templates', 'aliases'))) return;
    await queryRunner.query('ALTER TABLE miaoshou_temu_templates DROP COLUMN aliases');
  }
}
