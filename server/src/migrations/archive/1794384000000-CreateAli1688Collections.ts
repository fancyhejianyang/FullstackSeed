import { MigrationInterface, QueryRunner, Table, TableIndex } from 'typeorm';

export class CreateAli1688Collections1794384000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.createTable(new Table({
      name: 'ali1688_collected_products',
      columns: [
        { name: 'id', type: 'int', isPrimary: true, isGenerated: true, generationStrategy: 'increment' },
        { name: 'createdAt', type: 'timestamp', precision: 6, default: 'CURRENT_TIMESTAMP(6)' },
        { name: 'updatedAt', type: 'timestamp', precision: 6, default: 'CURRENT_TIMESTAMP(6)', onUpdate: 'CURRENT_TIMESTAMP(6)' },
        { name: 'deletedAt', type: 'timestamp', precision: 6, isNullable: true },
        { name: 'offerId', type: 'bigint' }, { name: 'title', type: 'varchar', length: '500', default: "''" },
        { name: 'imageUrl', type: 'varchar', length: '1000', isNullable: true }, { name: 'detailUrl', type: 'varchar', length: '1000', default: "''" },
        { name: 'productData', type: 'json' }, { name: 'source', type: 'varchar', length: '30', default: "'manual'" },
        { name: 'collectedAt', type: 'datetime' },
      ],
      indices: [new TableIndex({ name: 'UQ_ali1688_collected_offer', columnNames: ['offerId'], isUnique: true })],
    }), true);
    await queryRunner.createTable(new Table({
      name: 'ali1688_collection_rules',
      columns: [
        { name: 'id', type: 'int', isPrimary: true, isGenerated: true, generationStrategy: 'increment' },
        { name: 'createdAt', type: 'timestamp', precision: 6, default: 'CURRENT_TIMESTAMP(6)' },
        { name: 'updatedAt', type: 'timestamp', precision: 6, default: 'CURRENT_TIMESTAMP(6)', onUpdate: 'CURRENT_TIMESTAMP(6)' },
        { name: 'deletedAt', type: 'timestamp', precision: 6, isNullable: true },
        { name: 'name', type: 'varchar', length: '120' }, { name: 'keyword', type: 'varchar', length: '100' },
        { name: 'country', type: 'varchar', length: '10', default: "'en'" }, { name: 'intervalMinutes', type: 'int', default: 60 },
        { name: 'isActive', type: 'tinyint', default: 1 }, { name: 'nextRunAt', type: 'datetime', isNullable: true },
        { name: 'lastRunAt', type: 'datetime', isNullable: true }, { name: 'lastStatus', type: 'varchar', length: '30', default: "'pending'" },
        { name: 'lastError', type: 'varchar', length: '1000', isNullable: true },
      ],
    }), true);
    await queryRunner.createTable(new Table({
      name: 'ali1688_collection_runs',
      columns: [
        { name: 'id', type: 'int', isPrimary: true, isGenerated: true, generationStrategy: 'increment' },
        { name: 'createdAt', type: 'timestamp', precision: 6, default: 'CURRENT_TIMESTAMP(6)' },
        { name: 'updatedAt', type: 'timestamp', precision: 6, default: 'CURRENT_TIMESTAMP(6)', onUpdate: 'CURRENT_TIMESTAMP(6)' },
        { name: 'deletedAt', type: 'timestamp', precision: 6, isNullable: true },
        { name: 'ruleId', type: 'int', isNullable: true }, { name: 'source', type: 'varchar', length: '20' },
        { name: 'status', type: 'varchar', length: '20' }, { name: 'foundCount', type: 'int', default: 0 },
        { name: 'savedCount', type: 'int', default: 0 }, { name: 'errorMessage', type: 'varchar', length: '1000', isNullable: true },
      ],
      indices: [new TableIndex({ name: 'IDX_ali1688_collection_runs_rule_created', columnNames: ['ruleId', 'createdAt'] })],
    }), true);
  }
  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.dropTable('ali1688_collection_runs', true);
    await queryRunner.dropTable('ali1688_collection_rules', true);
    await queryRunner.dropTable('ali1688_collected_products', true);
  }
}
