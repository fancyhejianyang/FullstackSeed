import { MigrationInterface, QueryRunner, Table, TableIndex } from 'typeorm';

export class CreateTemuListingDrafts1794470400000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.createTable(new Table({
      name: 'temu_listing_drafts',
      columns: [
        { name: 'id', type: 'int', isPrimary: true, isGenerated: true, generationStrategy: 'increment' },
        { name: 'createdAt', type: 'timestamp', precision: 6, default: 'CURRENT_TIMESTAMP(6)' },
        { name: 'updatedAt', type: 'timestamp', precision: 6, default: 'CURRENT_TIMESTAMP(6)', onUpdate: 'CURRENT_TIMESTAMP(6)' },
        { name: 'deletedAt', type: 'timestamp', precision: 6, isNullable: true },
        { name: 'sourceProductId', type: 'int' },
        { name: 'sourceOfferId', type: 'varchar', length: '80' },
        { name: 'shopId', type: 'int' },
        { name: 'title', type: 'varchar', length: '500', default: "''" },
        { name: 'description', type: 'text', isNullable: true },
        { name: 'categoryId', type: 'varchar', length: '100', isNullable: true },
        { name: 'listingData', type: 'json' },
        { name: 'sourceSnapshot', type: 'json' },
        { name: 'status', type: 'varchar', length: '24', default: "'draft'" },
        { name: 'reviewNote', type: 'varchar', length: '1000', isNullable: true },
      ],
      indices: [
        new TableIndex({ name: 'UQ_temu_listing_draft_source_shop', columnNames: ['sourceProductId', 'shopId'], isUnique: true }),
        new TableIndex({ name: 'IDX_temu_listing_drafts_status_updated', columnNames: ['status', 'updatedAt'] }),
      ],
    }), true);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.dropTable('temu_listing_drafts', true);
  }
}
