import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '../../entities/base.entity';

/**
 * 幂等记录：同一用户 + 同一接口 + 同一幂等键只执行一次。
 *
 * 典型场景：前端超时重试、用户连点两次「写入妙手」，如果不做幂等，
 * 会在妙手全托采集箱里生成两条一样的商品，事后只能人工删。
 */
@Entity('idempotency_records')
@Index('UQ_idempotency_user_scope_key', ['userId', 'scope', 'idemKey'], {
  unique: true,
})
@Index('IDX_idempotency_expires_at', ['expiresAt'])
export class IdempotencyRecord extends BaseEntity {
  @Column({ type: 'int' })
  userId: number;

  /** 业务范围，例如 `miaoshou.collectBox.create` */
  @Column({ type: 'varchar', length: 64 })
  scope: string;

  /** 客户端传入的 Idempotency-Key */
  @Column({ type: 'varchar', length: 128 })
  idemKey: string;

  /** 请求体指纹：同一个键换了请求体属于误用，直接拒绝而不是复用旧结果 */
  @Column({ type: 'varchar', length: 64 })
  requestHash: string;

  /** pending | success | failed */
  @Column({ type: 'varchar', length: 16, default: 'pending' })
  status: string;

  @Column({ type: 'int', default: 0 })
  httpStatus: number;

  /** 首次成功执行的返回值，重放时原样返回 */
  @Column({ type: 'json', nullable: true })
  responseBody: Record<string, unknown> | null;

  @Column({ type: 'varchar', length: 500, nullable: true })
  errorMessage: string | null;

  @Column({ type: 'datetime' })
  expiresAt: Date;
}
