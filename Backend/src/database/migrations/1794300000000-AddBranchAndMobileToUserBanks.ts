import { MigrationInterface, QueryRunner } from 'typeorm';

/** Collected when a partner adds a bank — nullable, older accounts don't have them. */
export class AddBranchAndMobileToUserBanks1794300000000 implements MigrationInterface {
  name = 'AddBranchAndMobileToUserBanks1794300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "user_banks"
        ADD COLUMN IF NOT EXISTS "branch" varchar(150),
        ADD COLUMN IF NOT EXISTS "mobile" varchar(15)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "user_banks"
        DROP COLUMN IF EXISTS "mobile",
        DROP COLUMN IF EXISTS "branch"
    `);
  }
}
