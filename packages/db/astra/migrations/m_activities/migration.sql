BEGIN;
-- CreateTable
CREATE TABLE "Activity" (
    "id" UUID NOT NULL,
    "creatorId" UUID NOT NULL,
    "title" VARCHAR(100) NOT NULL,
    "kind" VARCHAR(10) NOT NULL,
    "startsAt" TIMESTAMPTZ(3) NOT NULL,
    "endsAt" TIMESTAMPTZ(3) NOT NULL,
    "registrationClosesAt" TIMESTAMPTZ(3) NOT NULL,
    "capacity" INTEGER,
    "dutyId" TEXT,
    "dutyType" TEXT,
    "dutyName" VARCHAR(160),
    "composition" TEXT,
    "dutyRevision" INTEGER,
    "catalogVersion" TEXT,
    "address" VARCHAR(500),
    "meeting" VARCHAR(2000),
    "agenda" JSONB NOT NULL,
    "requirements" VARCHAR(2000) NOT NULL,
    "coverUrl" TEXT,
    "scheduleVersion" INTEGER NOT NULL DEFAULT 1,
    "rosterVersion" INTEGER NOT NULL DEFAULT 0,
    "canceledAt" TIMESTAMPTZ(3),
    "cancelCause" TEXT,
    "continuedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Activity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Seat" (
    "id" UUID NOT NULL,
    "activityId" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "groupKey" VARCHAR(1),
    "requirement" JSONB NOT NULL,

    CONSTRAINT "Seat_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ActivityTemplate" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "template" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ActivityTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Activity_startsAt_id_idx" ON "Activity"("startsAt", "id");

-- CreateIndex
CREATE INDEX "Activity_creatorId_endsAt_idx" ON "Activity"("creatorId", "endsAt");

-- CreateIndex
CREATE INDEX "Activity_canceledAt_registrationClosesAt_idx" ON "Activity"("canceledAt", "registrationClosesAt");

-- CreateIndex
CREATE INDEX "Activity_endsAt_id_idx" ON "Activity"("endsAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Seat_id_activityId_key" ON "Seat"("id", "activityId");

-- CreateIndex
CREATE UNIQUE INDEX "Seat_activityId_number_key" ON "Seat"("activityId", "number");

-- CreateIndex
CREATE INDEX "ActivityTemplate_ownerId_updatedAt_id_idx" ON "ActivityTemplate"("ownerId", "updatedAt", "id");

-- AddForeignKey
ALTER TABLE "Activity" ADD CONSTRAINT "Activity_creatorId_fkey" FOREIGN KEY ("creatorId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Seat" ADD CONSTRAINT "Seat_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "Activity"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityTemplate" ADD CONSTRAINT "ActivityTemplate_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Activity" ADD CONSTRAINT "Activity_fields" CHECK (
  "endsAt" > "startsAt" AND "registrationClosesAt" <= "startsAt"
  AND "scheduleVersion" > 0 AND "rosterVersion" >= 0
  AND char_length("title") > 0 AND char_length("requirements") > 0
  AND jsonb_typeof("agenda") = 'array' AND jsonb_array_length("agenda") > 0
  AND ("capacity" IS NULL OR "capacity" BETWEEN 1 AND 200)
  AND ("kind" = 'offline' OR "capacity" IS NOT NULL)
  AND (("kind" = 'offline' AND "address" IS NOT NULL AND char_length("address") > 0)
    OR ("kind" IN ('duty', 'social') AND "address" IS NULL AND "meeting" IS NULL))
  AND (("kind" = 'duty' AND "dutyName" IS NOT NULL AND "dutyType" IS NOT NULL AND "composition" IS NOT NULL)
    OR ("kind" <> 'duty' AND "dutyName" IS NULL AND "dutyType" IS NULL AND "dutyId" IS NULL)));
ALTER TABLE "Seat" ADD CONSTRAINT "Seat_position"
 CHECK ("number" BETWEEN 1 AND 200 AND ("groupKey" IS NULL OR "groupKey" IN ('A','B','C')));
COMMIT;
