BEGIN;
/*
  Warnings:

  - A unique constraint covering the columns `[activityId]` on the table `Album` will be added. If there are existing duplicate values, this will fail.

*/
-- AlterTable
ALTER TABLE "Album" ADD COLUMN     "activityId" UUID,
ALTER COLUMN "name" SET DATA TYPE VARCHAR(107);

-- CreateIndex
CREATE UNIQUE INDEX "Album_activityId_key" ON "Album"("activityId");

-- AddForeignKey
ALTER TABLE "Album" ADD CONSTRAINT "Album_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "Activity"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Album" ADD CONSTRAINT "Album_activity" CHECK (
 ("activityId" IS NULL AND "uploadMode" <> 'activity' AND char_length("name") <= 100)
 OR ("activityId" IS NOT NULL AND "uploadMode" = 'activity' AND "category" IN ('活动','线下')
    AND (char_length("name") <= 100 OR "name" LIKE '活动关联 - %'))
);

COMMIT;
