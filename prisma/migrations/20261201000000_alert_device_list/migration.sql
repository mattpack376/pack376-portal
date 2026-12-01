-- The Admin's list of devices with Pack Alerts on: what each device is and when an
-- alert last reached it, and which iPhone app installs an Admin removed. Adds only.

-- AlterTable
ALTER TABLE "PushDevice" ADD COLUMN     "deviceLabel" TEXT,
ADD COLUMN     "lastDeliveredAt" TIMESTAMP(3),
ADD COLUMN     "lastFailedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "RemovedAppDevice" (
    "id" TEXT NOT NULL,
    "endpointHash" TEXT NOT NULL,
    "signedUpAt" TIMESTAMP(3) NOT NULL,
    "removedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RemovedAppDevice_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RemovedAppDevice_endpointHash_key" ON "RemovedAppDevice"("endpointHash");
