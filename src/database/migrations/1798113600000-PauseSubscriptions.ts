import type { MigrationInterface, QueryRunner } from 'typeorm';

export class PauseSubscriptions1798113600000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "steammy_bot"."subscription" ADD COLUMN "paused" boolean NOT NULL DEFAULT false',
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "steammy_bot"."subscription" DROP COLUMN "paused"',
    );
  }
}
