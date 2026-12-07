import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

/**
 * 单商品的 AI 转换结果快照。
 *
 * 之前结果只存在浏览器内存里：切商品没事，一刷新就全没了，用户只能再等 2–3 分钟重跑。
 * 结果本身是「待写入妙手」的中间产物，体积几 KB–几十 KB，按商品 key 存一份即可：
 * - 刷新/换标签页/换浏览器都能接着用；
 * - 写入妙手后仍然保留，方便回溯当时填了什么；
 * - 由服务端按时间与条数定期清理，不无限增长。
 */
@Entity('miaoshou_product_results')
@Index('IDX_miaoshou_product_results_updated', ['updatedAt'])
export class MiaoshouProductResult {
  /**
   * 前端行 key：妙手是 `<公共箱ID>-<明细ID>`（同一商品可能挂多个店铺，必须带明细），
   * 1688 是 `ali-<offerId>`。沿用前端口径，避免再引入一套映射。
   */
  @PrimaryColumn({ type: 'varchar', length: 120 })
  id: string;

  /**
   * 转换结果（JSON 文本）。结构随 prompt 演进而变，且不需要按字段查询，
   * 因此不拆表、不建列，原样存 JSON，读取时由前端按现有字段消费。
   */
  @Column({ type: 'longtext', nullable: true })
  resultJson: string | null;

  /** 该商品 AI 生成的套图 URL，顺序即展示顺序（第 1 张是主图候选） */
  @Column({ type: 'json', nullable: true })
  images: string[] | null;

  /** 结果来源：batch（批量处理）/ editor（单商品编辑），用于排查数据是哪条链路写的 */
  @Column({ type: 'varchar', length: 20, default: '' })
  source: string;

  /**
   * 快照版本号：每次保存 +1。
   * 前端保存时带上自己读到的版本，不一致说明期间被别人改过，服务端返回 409 而不是直接覆盖。
   */
  @Column({ type: 'int', default: 0 })
  version: number;

  /** 最后写入人（用户名），冲突提示里用来指明「谁刚刚改过」 */
  @Column({ type: 'varchar', length: 64, default: '' })
  updatedBy: string;

  @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
  updatedAt: Date;
}
