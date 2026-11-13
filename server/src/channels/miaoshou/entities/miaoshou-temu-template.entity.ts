import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

/**
 * 妙手 Temu 全托「AI 模板」。
 *
 * 原本模板只存在浏览器 localStorage，换机或换人就要重配一遍；
 * 这里落到表里做服务端共享：同一套模板全组可见可改。
 * 主键沿用前端生成的字符串 ID（`tpl-xxx` / `seed-xxx`），
 * 这样前端草稿迁移时不需要重新编号。
 */
@Entity('miaoshou_temu_templates')
@Index('IDX_miaoshou_temu_templates_active', ['isActive'])
export class MiaoshouTemuTemplate {
  @PrimaryColumn({ type: 'varchar', length: 64 })
  id: string;

  @Column({ type: 'varchar', length: 80, default: '' })
  name: string;

  @Column({ type: 'varchar', length: 40, default: '' })
  categoryId: string;

  @Column({ type: 'varchar', length: 160, default: '' })
  categoryName: string;

  @Column({ type: 'varchar', length: 500, default: '' })
  categoryPath: string;

  @Column({ type: 'int', default: 15 })
  unit: number;

  @Column({ type: 'varchar', length: 20, default: '1:1' })
  imageRatio: string;

  @Column({ type: 'varchar', length: 80, default: '' })
  originCountry: string;

  @Column({ type: 'varchar', length: 80, default: '' })
  originProvince: string;

  @Column({ type: 'text', nullable: true })
  titleRule: string | null;

  @Column({ type: 'text', nullable: true })
  imagePrompt: string | null;

  @Column({ type: 'text', nullable: true })
  packageNote: string | null;

  @Column({ type: 'json', nullable: true })
  pricing: Record<string, unknown> | null;

  @Column({ type: 'json', nullable: true })
  selectedPids: number[] | null;

  /**
   * 属性的默认取值：`[{ pid, vid }]`。
   * AI 没给这些属性时由服务端按这里补齐，并记进 defaultedFields，
   * 既不让写入卡在必填项上，也不假装是模型推断出来的。
   */
  @Column({ type: 'json', nullable: true })
  attributeDefaults: Array<{ pid: number; vid: number }> | null;

  /** 当前生效模板，同一时刻只有一条为 true */
  @Column({ type: 'boolean', default: false })
  isActive: boolean;

  @Column({ type: 'int', default: 0 })
  sortOrder: number;

  @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
  updatedAt: Date;
}
