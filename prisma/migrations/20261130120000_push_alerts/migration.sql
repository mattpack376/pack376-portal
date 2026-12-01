-- Pack Alerts: devices that turned on notifications, the dens each chose, and the
-- alerts Admins sent. New tables only; nothing existing changes.

-- CreateEnum
CREATE TYPE "PushAudience" AS ENUM ('ALL', 'DEN', 'LEADERS', 'TEST');

-- CreateTable
CREATE TABLE "PushDevice" (
    "id" TEXT NOT NULL,
    "endpoint" TEXT NOT NULL,
    "p256dh" TEXT NOT NULL,
    "auth" TEXT NOT NULL,
    "leaderAlerts" BOOLEAN NOT NULL DEFAULT false,
    "userId" TEXT,
    "userSessionVersion" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PushDevice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PushDeviceDen" (
    "deviceId" TEXT NOT NULL,
    "denId" TEXT NOT NULL,

    CONSTRAINT "PushDeviceDen_pkey" PRIMARY KEY ("deviceId","denId")
);

-- CreateTable
CREATE TABLE "PushMessage" (
    "id" TEXT NOT NULL,
    "requestKey" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "link" TEXT NOT NULL,
    "audience" "PushAudience" NOT NULL,
    "denId" TEXT,
    "audienceName" TEXT NOT NULL,
    "deviceCount" INTEGER NOT NULL DEFAULT 0,
    "deliveredCount" INTEGER NOT NULL DEFAULT 0,
    "goneCount" INTEGER NOT NULL DEFAULT 0,
    "failedCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "sentByUserId" TEXT,
    "sentByName" TEXT NOT NULL,

    CONSTRAINT "PushMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PushDevice_endpoint_key" ON "PushDevice"("endpoint");

-- CreateIndex
CREATE INDEX "PushDevice_userId_idx" ON "PushDevice"("userId");

-- CreateIndex
CREATE INDEX "PushDeviceDen_denId_idx" ON "PushDeviceDen"("denId");

-- CreateIndex
CREATE UNIQUE INDEX "PushMessage_requestKey_key" ON "PushMessage"("requestKey");

-- CreateIndex
CREATE INDEX "PushMessage_audience_createdAt_idx" ON "PushMessage"("audience", "createdAt");

-- AddForeignKey
ALTER TABLE "PushDevice" ADD CONSTRAINT "PushDevice_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PushDeviceDen" ADD CONSTRAINT "PushDeviceDen_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "PushDevice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PushDeviceDen" ADD CONSTRAINT "PushDeviceDen_denId_fkey" FOREIGN KEY ("denId") REFERENCES "Den"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PushMessage" ADD CONSTRAINT "PushMessage_denId_fkey" FOREIGN KEY ("denId") REFERENCES "Den"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PushMessage" ADD CONSTRAINT "PushMessage_sentByUserId_fkey" FOREIGN KEY ("sentByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

