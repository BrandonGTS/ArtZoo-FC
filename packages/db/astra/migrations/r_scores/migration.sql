BEGIN;
-- AlterTable
ALTER TABLE "Activity" ADD COLUMN     "settledAt" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "Attendance" (
    "registrationId" UUID NOT NULL,
    "status" VARCHAR(8) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "source" VARCHAR(8) NOT NULL,
    "recorderId" UUID,
    "recordedAt" TIMESTAMPTZ(3) NOT NULL,
    "settledAt" TIMESTAMPTZ(3),

    CONSTRAINT "Attendance_pkey" PRIMARY KEY ("registrationId")
);

-- CreateTable
CREATE TABLE "ScoreEvent" (
    "id" UUID NOT NULL,
    "seq" BIGSERIAL NOT NULL,
    "eventKey" VARCHAR(128) NOT NULL,
    "accountId" UUID NOT NULL,
    "activityId" UUID NOT NULL,
    "registrationId" UUID,
    "kind" VARCHAR(12) NOT NULL,
    "delta" INTEGER NOT NULL,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL,
    "recordedAt" TIMESTAMPTZ(3) NOT NULL,
    "revokedAt" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "ScoreEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Standing" (
    "accountId" UUID NOT NULL,
    "points" INTEGER NOT NULL,
    "restrictedSince" TIMESTAMPTZ(3),
    "nextDecayAt" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "Standing_pkey" PRIMARY KEY ("accountId")
);

-- CreateTable
CREATE TABLE "ScoreChange" (
    "id" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "before" INTEGER NOT NULL,
    "after" INTEGER NOT NULL,
    "reason" VARCHAR(80) NOT NULL,
    "effectiveAt" TIMESTAMPTZ(3) NOT NULL,
    "recordedAt" TIMESTAMPTZ(3) NOT NULL,
    "sourceId" UUID,

    CONSTRAINT "ScoreChange_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Appeal" (
    "id" UUID NOT NULL,
    "seq" BIGSERIAL NOT NULL,
    "applicantId" UUID NOT NULL,
    "registrationId" UUID,
    "eventId" UUID,
    "sourceVersion" INTEGER NOT NULL,
    "original" VARCHAR(8),
    "requested" VARCHAR(8),
    "originalRecorderId" UUID,
    "status" VARCHAR(10) NOT NULL DEFAULT 'PENDING',
    "version" INTEGER NOT NULL DEFAULT 1,
    "reason" VARCHAR(1000) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL,
    "handlerId" UUID,
    "decisionReason" VARCHAR(1000),
    "decidedAt" TIMESTAMPTZ(3),
    "pointsBefore" INTEGER,
    "pointsAfter" INTEGER,

    CONSTRAINT "Appeal_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ScoreEvent_seq_key" ON "ScoreEvent"("seq");

-- CreateIndex
CREATE UNIQUE INDEX "ScoreEvent_eventKey_key" ON "ScoreEvent"("eventKey");

-- CreateIndex
CREATE INDEX "ScoreEvent_accountId_occurredAt_seq_idx" ON "ScoreEvent"("accountId", "occurredAt", "seq");

-- CreateIndex
CREATE INDEX "ScoreEvent_registrationId_revokedAt_idx" ON "ScoreEvent"("registrationId", "revokedAt");

-- CreateIndex
CREATE INDEX "ScoreEvent_activityId_accountId_idx" ON "ScoreEvent"("activityId", "accountId");

-- CreateIndex
CREATE INDEX "Standing_nextDecayAt_accountId_idx" ON "Standing"("nextDecayAt", "accountId");

-- CreateIndex
CREATE UNIQUE INDEX "ScoreChange_accountId_version_key" ON "ScoreChange"("accountId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "Appeal_seq_key" ON "Appeal"("seq");

-- CreateIndex
CREATE INDEX "Appeal_applicantId_seq_idx" ON "Appeal"("applicantId", "seq");

-- CreateIndex
CREATE INDEX "Appeal_eventId_seq_idx" ON "Appeal"("eventId", "seq");

-- CreateIndex
CREATE INDEX "Appeal_registrationId_seq_idx" ON "Appeal"("registrationId", "seq");

-- CreateIndex
CREATE INDEX "Activity_settledAt_canceledAt_endsAt_idx" ON "Activity"("settledAt", "canceledAt", "endsAt");

-- AddForeignKey
ALTER TABLE "Attendance" ADD CONSTRAINT "Attendance_registrationId_fkey" FOREIGN KEY ("registrationId") REFERENCES "Registration"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Attendance" ADD CONSTRAINT "Attendance_recorderId_fkey" FOREIGN KEY ("recorderId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScoreEvent" ADD CONSTRAINT "ScoreEvent_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScoreEvent" ADD CONSTRAINT "ScoreEvent_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "Activity"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScoreEvent" ADD CONSTRAINT "ScoreEvent_registrationId_fkey" FOREIGN KEY ("registrationId") REFERENCES "Registration"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Standing" ADD CONSTRAINT "Standing_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScoreChange" ADD CONSTRAINT "ScoreChange_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Appeal" ADD CONSTRAINT "Appeal_applicantId_fkey" FOREIGN KEY ("applicantId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Appeal" ADD CONSTRAINT "Appeal_registrationId_fkey" FOREIGN KEY ("registrationId") REFERENCES "Registration"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Appeal" ADD CONSTRAINT "Appeal_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "ScoreEvent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Appeal" ADD CONSTRAINT "Appeal_handlerId_fkey" FOREIGN KEY ("handlerId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Attendance" ADD CONSTRAINT "Attendance_state" CHECK (
  "status" IN ('PRESENT','ABSENT') AND "version" > 0 AND
  (("source" IN ('HOST','REVIEW') AND "recorderId" IS NOT NULL) OR
   ("source" = 'AUTO' AND "status" = 'ABSENT' AND "recorderId" IS NULL AND "settledAt" IS NOT NULL))
);
ALTER TABLE "ScoreEvent" ADD CONSTRAINT "ScoreEvent_kind" CHECK (
  (("kind" = 'CANCEL') = ("registrationId" IS NULL)) AND "version" > 0 AND
  (("kind" IN ('ABSENT','CANCEL') AND "delta" = 2) OR ("kind" = 'WITHDRAW' AND "delta" = 1)
    OR ("kind" = 'COMPLETE' AND "delta" = -1))
);
ALTER TABLE "Standing" ADD CONSTRAINT "Standing_state" CHECK (
  "version" > 0 AND "points" >= 0 AND
  (("points" < 3 AND "restrictedSince" IS NULL AND "nextDecayAt" IS NULL) OR
   ("points" >= 3 AND "restrictedSince" IS NOT NULL AND "nextDecayAt" IS NOT NULL AND "nextDecayAt" > "restrictedSince"))
);
ALTER TABLE "ScoreChange" ADD CONSTRAINT "ScoreChange_balance" CHECK (
  "version" > 0 AND "before" >= 0 AND "after" >= 0 AND LENGTH(TRIM("reason")) > 0
);
CREATE UNIQUE INDEX "Appeal_pending_event" ON "Appeal" ("eventId") WHERE "status" = 'PENDING' AND "eventId" IS NOT NULL;
CREATE UNIQUE INDEX "Appeal_pending_registration" ON "Appeal" ("registrationId") WHERE "status" = 'PENDING' AND "registrationId" IS NOT NULL;
ALTER TABLE "Appeal" ADD CONSTRAINT "Appeal_state" CHECK (
  "version" > 0 AND "sourceVersion" > 0 AND LENGTH(TRIM("reason")) > 0 AND
  (("eventId" IS NOT NULL AND "registrationId" IS NULL AND "original" IS NULL AND "requested" IS NULL AND "originalRecorderId" IS NULL)
    OR ("eventId" IS NULL AND "registrationId" IS NOT NULL AND "original" IS NOT NULL AND "requested" IS NOT NULL
        AND "original" IN ('PRESENT','ABSENT') AND "requested" IN ('PRESENT','ABSENT') AND "original" <> "requested")) AND
  (("status" = 'PENDING' AND "handlerId" IS NULL AND "decidedAt" IS NULL AND "decisionReason" IS NULL
      AND "pointsBefore" IS NULL AND "pointsAfter" IS NULL) OR
   ("status" IN ('APPROVED','REJECTED') AND "handlerId" IS NOT NULL AND "handlerId" <> "applicantId"
      AND "handlerId" IS DISTINCT FROM "originalRecorderId" AND "decidedAt" IS NOT NULL AND "decidedAt" >= "createdAt"
      AND "decisionReason" IS NOT NULL AND LENGTH(TRIM("decisionReason")) > 0
      AND "pointsBefore" IS NOT NULL AND "pointsAfter" IS NOT NULL AND "pointsBefore" >= 0 AND "pointsAfter" >= 0))
);
COMMIT;
