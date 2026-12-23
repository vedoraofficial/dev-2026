import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateWithdrawalExportJobs1794200000000 implements MigrationInterface {
  name = 'CreateWithdrawalExportJobs1794200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "withdrawal_export_jobs" (
        "id" BIGSERIAL NOT NULL,
        "requested_by_user_id" integer NOT NULL,
        "status" character varying(20) NOT NULL DEFAULT 'QUEUED',
        "filter_status" character varying(20) NOT NULL DEFAULT 'PENDING',
        "deliver_by_email" boolean NOT NULL DEFAULT false,
        "email_to" character varying(255),
        "emailed_at" TIMESTAMPTZ(3),
        "total_rows" integer NOT NULL DEFAULT 0,
        "processed_rows" integer NOT NULL DEFAULT 0,
        "file_name" character varying(255) NOT NULL,
        "file_path" text,
        "file_size_bytes" bigint,
        "error_message" text,
        "expires_at" TIMESTAMPTZ(3),
        "completed_at" TIMESTAMPTZ(3),
        "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
        CONSTRAINT "PK_withdrawal_export_jobs" PRIMARY KEY ("id"),
        CONSTRAINT "FK_withdrawal_export_jobs_user_id" FOREIGN KEY ("requested_by_user_id")
          REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION
      )
    `);

    await queryRunner.query(`
      CREATE INDEX "IDX_withdrawal_export_jobs_status_created_at"
      ON "withdrawal_export_jobs" ("status", "created_at")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "IDX_withdrawal_export_jobs_status_created_at"`);
    await queryRunner.query(`DROP TABLE "withdrawal_export_jobs"`);
  }
}
