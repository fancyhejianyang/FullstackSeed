import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 写入接口幂等：防止前端超时重试或用户连点，在妙手采集箱里生成重复商品。
 * 幂等键按「用户 + 接口范围 + 客户端键」唯一。
 */
export class CreateIdempotencyRecords1795000200000 implements MigrationInterface {
  name = 'CreateIdempotencyRecords1795000200000';

  async up(queryRunner: QueryRunner): Promise<void> {
    if (await queryRunner.hasTable('idempotency_records')) return;
    await queryRunner.query(`
      CREATE TABLE idempotency_records (
        id int NOT NULL AUTO_INCREMENT,
        userId int NOT NULL,
        scope varchar(64) NOT NULL,
        idemKey varchar(128) NOT NULL,
        requestHash varchar(64) NOT NULL,
        status varchar(16) NOT NULL DEFAULT 'pending',
        httpStatus int NOT NULL DEFAULT 0,
        responseBody json NULL,
        errorMessage varchar(500) NULL,
        expiresAt datetime NOT NULL,
        createdAt timestamp(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        updatedAt timestamp(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
        deletedAt timestamp(6) NULL,
        PRIMARY KEY (id),
        UNIQUE KEY UQ_idempotency_user_scope_key (userId, scope, idemKey),
        KEY IDX_idempotency_expires_at (expiresAt)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    if (!(await queryRunner.hasTable('idempotency_records'))) return;
    await queryRunner.query('DROP TABLE idempotency_records');
  }
}
