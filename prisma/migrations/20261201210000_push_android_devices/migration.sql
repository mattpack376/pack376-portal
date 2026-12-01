-- Pack Alerts for the Android app.

-- AlterEnum
ALTER TYPE "PushDeviceKind" ADD VALUE 'ANDROID';

-- AlterTable
ALTER TABLE "RemovedAppDevice" ADD COLUMN     "kind" "PushDeviceKind" NOT NULL DEFAULT 'IOS';
