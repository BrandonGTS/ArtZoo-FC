BEGIN;
-- CreateTable
CREATE TABLE "WishActivity" (
    "wishId" UUID NOT NULL,
    "activityId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "detachedAt" TIMESTAMPTZ(3),

    CONSTRAINT "WishActivity_pkey" PRIMARY KEY ("wishId")
);

-- CreateIndex
CREATE UNIQUE INDEX "WishActivity_activityId_key" ON "WishActivity"("activityId");

-- AddForeignKey
ALTER TABLE "WishActivity" ADD CONSTRAINT "WishActivity_wishId_fkey" FOREIGN KEY ("wishId") REFERENCES "Wish"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WishActivity" ADD CONSTRAINT "WishActivity_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "Activity"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
