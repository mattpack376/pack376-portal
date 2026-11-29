-- Permanent scouts: one Scout row per child from Lion through Arrow of Light.
--
-- * ScoutDenEnrollment records every den a scout was in (backfilled from each
--   row's current den), and carries the per-year dues override that used to
--   sit on Scout.
-- * DuesPayment.scoutingYear tells a scout's seasons apart (backfilled from
--   the den the payment's scout row is in).
-- * Scout.graduatedOn / crossedOverTo for Graduate / Cross Over; a graduated
--   scout is always inactive.
-- * AdvancementRecord.completedByUserId / awardedByUserId, backfilled from
--   updatedByUserId.
-- * ScoutRankAward.origin / note for prior or transfer ranks.
-- * Rows linked by Scout.previousScoutId (Promote Den used to copy each
--   scout into the new den) are merged onto the newest row of their chain,
--   then previousScoutId is dropped.
--
-- Runs as one statement batch, so Postgres applies all of it or none of it.

CREATE TYPE "RankAwardOrigin" AS ENUM ('PORTAL', 'PRIOR_OR_TRANSFER');

ALTER TABLE "ScoutRankAward" ADD COLUMN "note" TEXT,
ADD COLUMN "origin" "RankAwardOrigin" NOT NULL DEFAULT 'PORTAL';

ALTER TABLE "Scout" ADD COLUMN "crossedOverTo" TEXT,
ADD COLUMN "graduatedOn" DATE;
ALTER TABLE "Scout" ADD CONSTRAINT "Scout_graduated_inactive" CHECK ("graduatedOn" IS NULL OR "active" = false);

-- ---- Attribution on adventure records ----

ALTER TABLE "AdvancementRecord" ADD COLUMN "awardedByUserId" TEXT,
ADD COLUMN "completedByUserId" TEXT;
ALTER TABLE "AdvancementRecord" ADD CONSTRAINT "AdvancementRecord_completedByUserId_fkey" FOREIGN KEY ("completedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "AdvancementRecord" ADD CONSTRAINT "AdvancementRecord_awardedByUserId_fkey" FOREIGN KEY ("awardedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
-- The best that can be known for existing rows: whoever last saved them.
UPDATE "AdvancementRecord" SET "completedByUserId" = "updatedByUserId" WHERE "completed" = true;
UPDATE "AdvancementRecord" SET "awardedByUserId" = "updatedByUserId" WHERE "awardedDate" IS NOT NULL;

-- ---- Dues by scouting year ----

ALTER TABLE "DuesPayment" ADD COLUMN "scoutingYear" TEXT;
UPDATE "DuesPayment" p SET "scoutingYear" = d."scoutingYear"
  FROM "Scout" s JOIN "Den" d ON d."id" = s."denId"
  WHERE s."id" = p."scoutId";
ALTER TABLE "DuesPayment" ALTER COLUMN "scoutingYear" SET NOT NULL;
CREATE INDEX "DuesPayment_scoutId_scoutingYear_idx" ON "DuesPayment"("scoutId", "scoutingYear");

-- ---- Den enrollments ----

CREATE TABLE "ScoutDenEnrollment" (
    "id" TEXT NOT NULL,
    "scoutId" TEXT NOT NULL,
    "denId" TEXT NOT NULL,
    "duesOverrideCents" INTEGER,
    "enrolledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ScoutDenEnrollment_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ScoutDenEnrollment_denId_idx" ON "ScoutDenEnrollment"("denId");
CREATE INDEX "ScoutDenEnrollment_scoutId_idx" ON "ScoutDenEnrollment"("scoutId");
CREATE UNIQUE INDEX "ScoutDenEnrollment_scoutId_denId_key" ON "ScoutDenEnrollment"("scoutId", "denId");
ALTER TABLE "ScoutDenEnrollment" ADD CONSTRAINT "ScoutDenEnrollment_scoutId_fkey" FOREIGN KEY ("scoutId") REFERENCES "Scout"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ScoutDenEnrollment" ADD CONSTRAINT "ScoutDenEnrollment_denId_fkey" FOREIGN KEY ("denId") REFERENCES "Den"("id") ON DELETE CASCADE ON UPDATE CASCADE;

INSERT INTO "ScoutDenEnrollment" ("id", "scoutId", "denId", "duesOverrideCents", "enrolledAt")
SELECT 'enr_' || md5(s."id" || ':' || s."denId"), s."id", s."denId", s."duesOverrideCents", s."createdAt"
FROM "Scout" s;

-- ---- Merge Promote Den copies onto one row per child ----
--
-- Every row some later row points back to (previousScoutId) is an older copy.
-- Each one's records move to the newest row of its chain; the older row's
-- enrollment moves too, so its den still lists the child. Nothing is
-- dropped: if a record would collide with one the newest row already has
-- (the same meeting, event, adventure, requirement or rank — which Promote
-- Den never produced) the migration stops rather than choose one.
DO $$
DECLARE
  link RECORD;
  clash TEXT;
  moved INT := 0;
BEGIN
  FOR link IN
    WITH RECURSIVE chain AS (
      -- Start from each newest row (no later row points at it) and walk back.
      SELECT s."id" AS head, s."previousScoutId" AS older, 1 AS depth
      FROM "Scout" s
      WHERE s."previousScoutId" IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM "Scout" n WHERE n."previousScoutId" = s."id")
      UNION ALL
      SELECT c.head, s."previousScoutId", c.depth + 1
      FROM chain c JOIN "Scout" s ON s."id" = c.older
      WHERE s."previousScoutId" IS NOT NULL AND c.depth < 10
    )
    SELECT head, older FROM chain ORDER BY head, depth
  LOOP
    SELECT string_agg(what, ', ') INTO clash FROM (
      SELECT 'adventure ' || o."adventureId" AS what FROM "AdvancementRecord" o
        JOIN "AdvancementRecord" h ON h."scoutId" = link.head AND h."adventureId" = o."adventureId"
        WHERE o."scoutId" = link.older
      UNION ALL
      SELECT 'requirement ' || o."requirementId" FROM "RequirementRecord" o
        JOIN "RequirementRecord" h ON h."scoutId" = link.head AND h."requirementId" = o."requirementId"
        WHERE o."scoutId" = link.older
      UNION ALL
      SELECT 'rank ' || o."rank" FROM "ScoutRankAward" o
        JOIN "ScoutRankAward" h ON h."scoutId" = link.head AND h."rank" = o."rank"
        WHERE o."scoutId" = link.older
      UNION ALL
      SELECT 'meeting ' || o."meetingDateId" FROM "Attendance" o
        JOIN "Attendance" h ON h."scoutId" = link.head AND h."meetingDateId" = o."meetingDateId"
        WHERE o."scoutId" = link.older
      UNION ALL
      SELECT 'event ' || o."eventId" FROM "EventRegistration" o
        JOIN "EventRegistration" h ON h."scoutId" = link.head AND h."eventId" = o."eventId"
        WHERE o."scoutId" = link.older
    ) clashes;
    IF clash IS NOT NULL THEN
      RAISE EXCEPTION 'Cannot merge scout % into %: both have %', link.older, link.head, clash;
    END IF;

    UPDATE "AdvancementRecord" SET "scoutId" = link.head WHERE "scoutId" = link.older;
    UPDATE "RequirementRecord" SET "scoutId" = link.head WHERE "scoutId" = link.older;
    UPDATE "ScoutRankAward" SET "scoutId" = link.head WHERE "scoutId" = link.older;
    UPDATE "Attendance" SET "scoutId" = link.head WHERE "scoutId" = link.older;
    UPDATE "DuesPayment" SET "scoutId" = link.head WHERE "scoutId" = link.older;
    UPDATE "EventRegistration" SET "scoutId" = link.head WHERE "scoutId" = link.older;
    UPDATE "EventGuestGroup" SET "guestOfScoutId" = link.head WHERE "guestOfScoutId" = link.older;
    UPDATE "ScoutDenEnrollment" SET "scoutId" = link.head WHERE "scoutId" = link.older;
    UPDATE "AuditLog" SET "entityId" = link.head WHERE "entityType" = 'Scout' AND "entityId" = link.older;

    -- Photo consent: one per child. The newest row's form stays; every
    -- signature ever given on the older form is already in its history,
    -- which moves across. With no form on the newest row, the older one moves.
    IF EXISTS (SELECT 1 FROM "PhotoConsent" WHERE "scoutId" = link.head) THEN
      UPDATE "PhotoConsentHistory" SET "photoConsentId" = (SELECT "id" FROM "PhotoConsent" WHERE "scoutId" = link.head)
        WHERE "photoConsentId" IN (SELECT "id" FROM "PhotoConsent" WHERE "scoutId" = link.older);
      DELETE FROM "PhotoConsent" WHERE "scoutId" = link.older;
    ELSE
      UPDATE "PhotoConsent" SET "scoutId" = link.head WHERE "scoutId" = link.older;
    END IF;

    -- Parent contacts were copied too; drop the exact copies, keep the rest.
    -- Logins that pointed at the older row are signed out so their next
    -- session is built from the surviving row.
    UPDATE "User" SET "sessionVersion" = "sessionVersion" + 1
      WHERE "id" IN (SELECT "userId" FROM "Parent" WHERE "scoutId" = link.older AND "userId" IS NOT NULL);
    DELETE FROM "Parent" o
      WHERE o."scoutId" = link.older
        AND EXISTS (
          SELECT 1 FROM "Parent" h
          WHERE h."scoutId" = link.head
            AND h."name" = o."name"
            AND h."email" IS NOT DISTINCT FROM o."email"
            AND h."phone" IS NOT DISTINCT FROM o."phone"
            AND h."userId" IS NOT DISTINCT FROM o."userId"
        );
    UPDATE "Parent" SET "scoutId" = link.head WHERE "scoutId" = link.older;

    UPDATE "Scout" h SET
      "notes" = COALESCE(h."notes", o."notes"),
      "scouterId" = COALESCE(h."scouterId", o."scouterId"),
      "registrationExpiresOn" = COALESCE(h."registrationExpiresOn", o."registrationExpiresOn"),
      "householdId" = COALESCE(h."householdId", o."householdId")
      FROM "Scout" o WHERE h."id" = link.head AND o."id" = link.older;

    moved := moved + 1;
  END LOOP;

  -- Older copies are now empty. Unlink first (the FK is ON DELETE SET NULL,
  -- but a chain deletes in any order), then remove them.
  CREATE TEMP TABLE merged_scouts ON COMMIT DROP AS
    SELECT DISTINCT "previousScoutId" AS id FROM "Scout" WHERE "previousScoutId" IS NOT NULL;
  UPDATE "Scout" SET "previousScoutId" = NULL WHERE "previousScoutId" IS NOT NULL;
  DELETE FROM "Scout" WHERE "id" IN (SELECT id FROM merged_scouts);

  RAISE LOG 'Merged % earlier scout row(s) onto their current row', moved;
END $$;

ALTER TABLE "Scout" DROP CONSTRAINT "Scout_previousScoutId_fkey";
DROP INDEX "Scout_previousScoutId_key";
ALTER TABLE "Scout" DROP COLUMN "previousScoutId",
DROP COLUMN "duesOverrideCents";
