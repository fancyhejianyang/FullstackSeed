import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '../../../common/entities/base.entity';

@Entity('ali1688_collected_products')
@Index('UQ_ali1688_collected_offer', ['offerId'], { unique: true })
export class Ali1688CollectedProduct extends BaseEntity {
  @Column({ type: 'bigint' }) offerId: string;
  @Column({ type: 'varchar', length: 500, default: '' }) title: string;
  @Column({ type: 'varchar', length: 1000, nullable: true }) imageUrl: string | null;
  @Column({ type: 'varchar', length: 1000, default: '' }) detailUrl: string;
  @Column({ type: 'json' }) productData: Record<string, unknown>;
  @Column({ type: 'varchar', length: 30, default: 'manual' }) source: string;
  @Column({ type: 'datetime' }) collectedAt: Date;
}
