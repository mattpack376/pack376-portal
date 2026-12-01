-- Alerts go to everyone and need no sign-in, so no device stays tied to an account.
UPDATE "PushDevice"
SET "leaderAlerts" = false, "userId" = NULL, "userSessionVersion" = NULL
WHERE "leaderAlerts" OR "userId" IS NOT NULL OR "userSessionVersion" IS NOT NULL;
