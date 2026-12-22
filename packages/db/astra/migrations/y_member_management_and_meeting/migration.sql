BEGIN;
-- Reject inconsistent assignments rather than granting membership to anyone.
ALTER TABLE "Account" ADD CONSTRAINT "Account_admin_member"
  CHECK ("role" = 'NONE' OR "membership" = 'MEMBER');

-- Duty groups can leave a meeting note without exposing an offline address.
ALTER TABLE "Activity" DROP CONSTRAINT "Activity_fields";
ALTER TABLE "Activity" ADD CONSTRAINT "Activity_fields" CHECK (
  "endsAt" > "startsAt" AND "registrationClosesAt" <= "startsAt"
  AND "scheduleVersion" > 0 AND "rosterVersion" >= 0
  AND char_length("title") > 0 AND char_length("requirements") > 0
  AND jsonb_typeof("agenda") = 'array' AND jsonb_array_length("agenda") > 0
  AND ("capacity" IS NULL OR "capacity" BETWEEN 1 AND 200)
  AND ("kind" = 'offline' OR "capacity" IS NOT NULL)
  AND (("kind" = 'offline' AND "address" IS NOT NULL AND char_length("address") > 0)
    OR ("kind" = 'duty' AND "address" IS NULL)
    OR ("kind" = 'social' AND "address" IS NULL AND "meeting" IS NULL))
  AND (("kind" = 'duty' AND "dutyName" IS NOT NULL AND "dutyType" IS NOT NULL AND "composition" IS NOT NULL)
    OR ("kind" <> 'duty' AND "dutyName" IS NULL AND "dutyType" IS NULL AND "dutyId" IS NULL)));
COMMIT;
