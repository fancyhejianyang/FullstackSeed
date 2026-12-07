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

  /** 说明书模板：随商品一起给模型的口径说明（材质禁忌、合规提示等） */
  @Column({ type: 'text', nullable: true })
  manualNote: string | null;

  /** 左侧模板分组：通用模板 / 饰品配件 / 玩具礼品 / 服饰箱包 / 自定义模板 */
  @Column({ type: 'varchar', length: 40, default: '通用模板' })
  groupName: string;

  /**
   * 已绑定的常用类目：`[{ cid, name, path }]`。
   * 一个模板可以挂多个类目（同款商品跨几个叶子类目），生成时按商品实际类目匹配。
   */
  @Column({ type: 'json', nullable: true })
  boundCategories: Array<{ cid: string; name: string; path?: string }> | null;

  /** 轮播图提示词：`[{ ratio, prompt }]`，按第 1 张、第 2 张…的顺序生成 */
  @Column({ type: 'json', nullable: true })
  carouselPrompts: Array<{ ratio: string; prompt: string; /** 这一张的名称（封面图/场景图…），仅前端展示用 */ name?: string }> | null;

  /**
   * 匹配用别名：生成模板时模型给出的中英同义词。
   *
   * 只参与「商品 → 模板」判定，不展示、不影响生成内容。
   * 妙手标题是英文、模板类目是中文，没有这层同义词就只能每次都问模型；
   * 有了它，同品类商品在本地 5ms 内就能命中。
   */
  @Column({ type: 'json', nullable: true })
  aliases: string[] | null;

  /**
   * 默认包装尺寸与重量（cm / g）：货源资料确实没写尺寸重量时用它兜底，
   * 兜了哪些 SKU 字段会记进 defaultedFields，前台能看出这是模板值不是采集值。
   * 全 0 表示不兜底。
   */
  @Column({ type: 'json', nullable: true })
  defaultPackage: { length: number; width: number; height: number; weight: number } | null;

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
