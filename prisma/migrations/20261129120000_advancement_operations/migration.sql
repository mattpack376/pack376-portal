-- Day-to-day advancement operations:
--
-- * AdvancementRecord.note / ScoutRankAward.note (now any rank, 300 chars;
--   prior/transfer notes were capped at 200, so the type change is safe).
-- * Pending Awards' "Purchased / In Hand": AdvancementRecord.purchasedAt,
--   and RankBadgeTracking for a rank badge (a ScoutRankAward row only exists
--   once the badge is handed out).
-- * Scoutbook Plus reconciliation: scoutbookRecordedAt / ...ByUserId on
--   AdvancementRecord, ScoutRankAward and ScoutSpecialAward, and
--   scoutbookAwardRecorded where an entry can be made before the award.
-- * ScoutSpecialAward: religious emblems, Recruiter strip, pack awards.
--
-- Nothing to backfill: every new column is nullable or defaults to false.
-- CreateEnum
CREATE TYPE "SpecialAwardCategory" AS ENUM ('RELIGIOUS_EMBLEM', 'RECRUITER', 'PACK_AWARD', 'OTHER');

-- AlterTable
ALTER TABLE "AdvancementRecord" ADD COLUMN     "note" VARCHAR(300),
ADD COLUMN     "purchasedAt" DATE,
ADD COLUMN     "scoutbookAwardRecorded" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "scoutbookRecordedAt" DATE,
ADD COLUMN     "scoutbookRecordedByUserId" TEXT;

-- AlterTable
ALTER TABLE "ScoutRankAward" ADD COLUMN     "scoutbookRecordedAt" DATE,
ADD COLUMN     "scoutbookRecordedByUserId" TEXT,
ALTER COLUMN "note" SET DATA TYPE VARCHAR(300);

-- CreateTable
CREATE TABLE "RankBadgeTracking" (
    "id" TEXT NOT NULL,
    "scoutId" TEXT NOT NULL,
    "rank" "Rank" NOT NULL,
    "purchasedAt" DATE,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedByUserId" TEXT,

    CONSTRAINT "RankBadgeTracking_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ScoutSpecialAward" (
    "id" TEXT NOT NULL,
    "scoutId" TEXT NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "category" "SpecialAwardCategory" NOT NULL,
    "earnedDate" DATE NOT NULL,
    "awardedDate" DATE,
    "note" VARCHAR(300),
    "purchasedAt" DATE,
    "scoutbookRecordedAt" DATE,
    "scoutbookRecordedByUserId" TEXT,
    "scoutbookAwardRecorded" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedByUserId" TEXT,

    CONSTRAINT "ScoutSpecialAward_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RankBadgeTracking_scoutId_rank_key" ON "RankBadgeTracking"("scoutId", "rank");

-- CreateIndex
CREATE INDEX "ScoutSpecialAward_scoutId_idx" ON "ScoutSpecialAward"("scoutId");

-- AddForeignKey
ALTER TABLE "AdvancementRecord" ADD CONSTRAINT "AdvancementRecord_scoutbookRecordedByUserId_fkey" FOREIGN KEY ("scoutbookRecordedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScoutRankAward" ADD CONSTRAINT "ScoutRankAward_scoutbookRecordedByUserId_fkey" FOREIGN KEY ("scoutbookRecordedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RankBadgeTracking" ADD CONSTRAINT "RankBadgeTracking_scoutId_fkey" FOREIGN KEY ("scoutId") REFERENCES "Scout"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RankBadgeTracking" ADD CONSTRAINT "RankBadgeTracking_updatedByUserId_fkey" FOREIGN KEY ("updatedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScoutSpecialAward" ADD CONSTRAINT "ScoutSpecialAward_scoutId_fkey" FOREIGN KEY ("scoutId") REFERENCES "Scout"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScoutSpecialAward" ADD CONSTRAINT "ScoutSpecialAward_scoutbookRecordedByUserId_fkey" FOREIGN KEY ("scoutbookRecordedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScoutSpecialAward" ADD CONSTRAINT "ScoutSpecialAward_updatedByUserId_fkey" FOREIGN KEY ("updatedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

