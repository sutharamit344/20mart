-- Optimistic-concurrency versions for launch-reward rules and analytics settings. Additive only.

-- AlterTable
ALTER TABLE "PrelaunchRewardSettings" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "AnalyticsSettings" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 0;
