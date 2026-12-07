import { Column, Entity } from 'typeorm';
import { BaseEntity } from '../../../common/entities/base.entity';

@Entity('ali1688_collection_rules')
export class Ali1688CollectionRule extends BaseEntity {
  @Column({ type: 'varchar', length: 120 }) name: string;
  @Column({ type: 'varchar', length: 100 }) keyword: string;
  @Column({ type: 'varchar', length: 10, default: 'en' }) country: string;
  @Column({ type: 'int', default: 60 }) intervalMinutes: number;
  @Column({ type: 'tinyint', default: 1 }) isActive: boolean;
  @Column({ type: 'datetime', nullable: true }) nextRunAt: Date | null;
  @Column({ type: 'datetime', nullable: true }) lastRunAt: Date | null;
  @Column({ type: 'varchar', length: 30, default: 'pending' }) lastStatus: string;
  @Column({ type: 'varchar', length: 1000, nullable: true }) lastError: string | null;
}
