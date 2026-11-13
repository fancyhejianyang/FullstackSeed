import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '../../../common/entities/base.entity';

@Entity('ali1688_browser_tokens')
@Index('UQ_ali1688_browser_token_hash', ['tokenHash'], { unique: true })
@Index('IDX_ali1688_browser_token_user_active', ['userId', 'isActive'])
export class Ali1688BrowserToken extends BaseEntity {
  @Column({ type: 'int' }) userId: number;
  @Column({ type: 'varchar', length: 80 }) name: string;
  @Column({ type: 'varchar', length: 64, select: false }) tokenHash: string;
  @Column({ type: 'varchar', length: 16 }) tokenPrefix: string;
  @Column({ type: 'tinyint', default: true }) isActive: boolean;
  @Column({ type: 'datetime' }) expiresAt: Date;
  @Column({ type: 'datetime', nullable: true }) lastUsedAt: Date | null;
  /** 最近一次回传的客户端，例如「Edge · 办公室电脑」；用于分辨多个浏览器共用令牌时的来源 */
  @Column({ type: 'varchar', length: 120, nullable: true }) lastClient: string | null;
}
