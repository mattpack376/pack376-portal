-- Pack Alerts for the iPhone app: each device is a browser or an app install.

-- CreateEnum
CREATE TYPE "PushDeviceKind" AS ENUM ('WEB', 'IOS');

-- AlterTable
ALTER TABLE "PushDevice" ADD COLUMN     "kind" "PushDeviceKind" NOT NULL DEFAULT 'WEB',
ALTER COLUMN "p256dh" SET DEFAULT '',
ALTER COLUMN "auth" SET DEFAULT '';

