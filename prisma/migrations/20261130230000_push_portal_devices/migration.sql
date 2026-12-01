-- Pack Alerts on the portal's own address: which site a browser signed up on,
-- so a tapped alert opens a page there. Existing devices are all the main site's.

-- AlterTable
ALTER TABLE "PushDevice" ADD COLUMN     "portal" BOOLEAN NOT NULL DEFAULT false;
