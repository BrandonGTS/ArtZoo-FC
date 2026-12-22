BEGIN;
/*
  Warnings:

  - A unique constraint covering the columns `[seriesId,periodNumber]` on the table `Activity` will be added. If there are existing duplicate values, this will fail.

*/
-- AlterTable
ALTER TABLE "Activity" ADD COLUMN     "periodNumber" INTEGER,
ADD COLUMN     "seriesId" UUID;

-- CreateTable
CREATE TABLE "ActivitySeries" (
    "id" UUID NOT NULL,
    "total" INTEGER NOT NULL,
    "confirmedAt" TIMESTAMPTZ(3),
    "canceledAt" TIMESTAMPTZ(3),
    "remindedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ActivitySeries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Activity_periodNumber_canceledAt_registrationClosesAt_idx" ON "Activity"("periodNumber", "canceledAt", "registrationClosesAt");

-- CreateIndex
CREATE UNIQUE INDEX "Activity_seriesId_periodNumber_key" ON "Activity"("seriesId", "periodNumber");

-- AddForeignKey
ALTER TABLE "Activity" ADD CONSTRAINT "Activity_seriesId_fkey" FOREIGN KEY ("seriesId") REFERENCES "ActivitySeries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ActivitySeries" ADD CONSTRAINT "ActivitySeries_state" CHECK (
  "total" BETWEEN 2 AND 10 AND ("confirmedAt" IS NULL OR "canceledAt" IS NULL)
);
ALTER TABLE "Activity" ADD CONSTRAINT "Activity_period" CHECK (
  ("seriesId" IS NULL AND "periodNumber" IS NULL)
  OR ("seriesId" IS NOT NULL AND "periodNumber" IS NOT NULL
      AND "periodNumber" BETWEEN 1 AND 10 AND "kind" <> 'offline' AND "continuedAt" IS NULL)
);
COMMIT;
