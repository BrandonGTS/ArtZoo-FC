BEGIN;
-- AlterTable
ALTER TABLE "Activity" ADD COLUMN     "checkedAt" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "Registration" (
    "id" UUID NOT NULL,
    "activityId" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "seatId" UUID,
    "seatNumber" INTEGER,
    "job" VARCHAR(40),
    "registeredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "freeWithdrawal" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "endedAt" TIMESTAMPTZ(3),
    "exit" VARCHAR(12),

    CONSTRAINT "Registration_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Registration_accountId_endedAt_activityId_idx" ON "Registration"("accountId", "endedAt", "activityId");

-- CreateIndex
CREATE INDEX "Registration_activityId_endedAt_seatNumber_idx" ON "Registration"("activityId", "endedAt", "seatNumber");

-- CreateIndex
CREATE INDEX "Registration_seatId_activityId_idx" ON "Registration"("seatId", "activityId");

-- CreateIndex
CREATE INDEX "Activity_checkedAt_canceledAt_startsAt_idx" ON "Activity"("checkedAt", "canceledAt", "startsAt");

-- AddForeignKey
ALTER TABLE "Registration" ADD CONSTRAINT "Registration_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "Activity"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Registration" ADD CONSTRAINT "Registration_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Registration" ADD CONSTRAINT "Registration_seatId_activityId_fkey" FOREIGN KEY ("seatId", "activityId") REFERENCES "Seat"("id", "activityId") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE UNIQUE INDEX "Registration_person" ON "Registration" ("activityId","accountId") WHERE "endedAt" IS NULL;
CREATE UNIQUE INDEX "Registration_position" ON "Registration" ("activityId","seatId") WHERE "endedAt" IS NULL AND "seatId" IS NOT NULL;
ALTER TABLE "Registration" ADD CONSTRAINT "Registration_history" CHECK (
    "version" > 0
    AND (("seatId" IS NULL AND "seatNumber" IS NULL AND "job" IS NULL)
      OR ("seatId" IS NOT NULL AND "seatNumber" IS NOT NULL AND "seatNumber" BETWEEN 1 AND 200))
    AND (("endedAt" IS NULL AND "exit" IS NULL)
      OR ("endedAt" IS NOT NULL AND "exit" IS NOT NULL AND "exit" IN ('WITHDRAWN','CANCELED','DISABLED')))
);
COMMIT;
