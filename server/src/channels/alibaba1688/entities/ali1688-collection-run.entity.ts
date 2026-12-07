import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '../../../common/entities/base.entity';

@Entity('ali1688_collection_runs')
@Index('IDX_ali1688_collection_runs_rule_created', ['ruleId', 'createdAt'])
export class Ali1688CollectionRun extends BaseEntity {
  @Column({ type: 'int', nullable: true }) ruleId: number | null;
  @Column({ type: 'varchar', length: 20 }) source: 'manual' | 'scheduled' | 'browser_extension' | 'excel_import';
  @Column({ type: 'varchar', length: 20 }) status: 'running' | 'success' | 'failed';
  @Column({ type: 'int', default: 0 }) foundCount: number;
  @Column({ type: 'int', default: 0 }) savedCount: number;
  @Column({ type: 'varchar', length: 1000, nullable: true }) errorMessage: string | null;
}
