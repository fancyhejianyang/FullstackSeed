import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '../../../common/entities/base.entity';

export const TEMU_LISTING_DRAFT_STATUSES = ['draft', 'pending_review', 'approved'] as const;
export type TemuListingDraftStatus = (typeof TEMU_LISTING_DRAFT_STATUSES)[number];

@Entity('temu_listing_drafts')
@Index('UQ_temu_listing_draft_source_shop', ['sourceProductId', 'shopId'], { unique: true })
@Index('IDX_temu_listing_drafts_status_updated', ['status', 'updatedAt'])
export class TemuListingDraft extends BaseEntity {
  @Column({ type: 'int' }) sourceProductId: number;
  @Column({ type: 'varchar', length: 80 }) sourceOfferId: string;
  @Column({ type: 'int' }) shopId: number;
  @Column({ type: 'varchar', length: 500, default: '' }) title: string;
  @Column({ type: 'text', nullable: true }) description: string | null;
  @Column({ type: 'varchar', length: 100, nullable: true }) categoryId: string | null;
  @Column({ type: 'json' }) listingData: Record<string, unknown>;
  @Column({ type: 'json' }) sourceSnapshot: Record<string, unknown>;
  @Column({ type: 'varchar', length: 24, default: 'draft' }) status: TemuListingDraftStatus;
  @Column({ type: 'varchar', length: 1000, nullable: true }) reviewNote: string | null;
}
