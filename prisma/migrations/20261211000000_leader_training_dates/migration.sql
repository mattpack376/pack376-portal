-- Training & Registration tracker: Youth Protection completion and BSA
-- registration expiry for people on the Committee & Leaders list.
ALTER TABLE "AdultLeader" ADD COLUMN "yptCompletedOn" DATE;
ALTER TABLE "AdultLeader" ADD COLUMN "registrationExpiresOn" DATE;
