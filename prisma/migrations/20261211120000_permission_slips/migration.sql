-- Trip permission slips: a per-event switch and text, and one signed slip per
-- scout registration.
CREATE TYPE "PermissionSlipRelationship" AS ENUM ('FATHER', 'MOTHER', 'GUARDIAN');

ALTER TABLE "Event" ADD COLUMN "permissionSlipRequired" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Event" ADD COLUMN "permissionSlipText" TEXT;

CREATE TABLE "PermissionSlip" (
    "id" TEXT NOT NULL,
    "registrationId" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "signedAt" TIMESTAMP(3),
    "signedByName" TEXT,
    "signedRelationship" "PermissionSlipRelationship",
    "signatureImage" TEXT,
    "emergencyContactName" TEXT,
    "emergencyContactPhone" TEXT,
    "medicalNotes" TEXT,
    "permissionTextSigned" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PermissionSlip_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PermissionSlip_registrationId_key" ON "PermissionSlip"("registrationId");
CREATE UNIQUE INDEX "PermissionSlip_token_key" ON "PermissionSlip"("token");

ALTER TABLE "PermissionSlip" ADD CONSTRAINT "PermissionSlip_registrationId_fkey" FOREIGN KEY ("registrationId") REFERENCES "EventRegistration"("id") ON DELETE CASCADE ON UPDATE CASCADE;
