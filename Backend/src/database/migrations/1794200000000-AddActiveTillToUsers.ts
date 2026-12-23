import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A partner's ID stays active 3 months from joining, and 3 months more after a sale (replaces the
 * SRP monthly check). Partners already registered get their joining date + 3 months; those the old
 * SRP check switched off are active again while those 3 months run.
 */
export class AddActiveTillToUsers1794200000000 implements MigrationInterface {
  name = 'AddActiveTillToUsers1794200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "active_till" timestamptz(3)`);
    await queryRunner.query(
      `UPDATE "users" SET "active_till" = "created_at" + interval '3 months'
        WHERE "role" = 'PARTNER' AND "active_till" IS NULL`,
    );
    await queryRunner.query(
      `UPDATE "users" u SET "status" = 'ACTIVE'
        WHERE u."role" = 'PARTNER' AND u."status" = 'INACTIVE' AND u."active_till" > now()
          AND EXISTS (SELECT 1 FROM "notifications" n WHERE n."user_id" = u."id" AND n."key" = 'SRP_ID_DEACTIVATED')`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN IF EXISTS "active_till"`);
  }
}
