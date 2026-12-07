import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateAli1688BrowserTokens1794474000000 implements MigrationInterface {
  name = 'CreateAli1688BrowserTokens1794474000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE IF NOT EXISTS ali1688_browser_tokens (
      id int NOT NULL AUTO_INCREMENT,
      createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updatedAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      deletedAt timestamp NULL DEFAULT NULL,
      userId int NOT NULL,
      name varchar(80) NOT NULL,
      tokenHash varchar(64) NOT NULL,
      tokenPrefix varchar(16) NOT NULL,
      isActive tinyint NOT NULL DEFAULT 1,
      expiresAt datetime NOT NULL,
      lastUsedAt datetime NULL,
      UNIQUE INDEX UQ_ali1688_browser_token_hash (tokenHash),
      INDEX IDX_ali1688_browser_token_user_active (userId, isActive),
      PRIMARY KEY (id)
    ) ENGINE=InnoDB`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS ali1688_browser_tokens');
  }
}
