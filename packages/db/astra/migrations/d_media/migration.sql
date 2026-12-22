BEGIN;
-- CreateEnum
CREATE TYPE "MediaStage" AS ENUM ('WRITING', 'READY', 'REMOVING', 'REMOVED');

-- CreateEnum
CREATE TYPE "MediaAudience" AS ENUM ('PUBLIC', 'SIGNED', 'MEMBER', 'OWNER');

-- CreateTable
CREATE TABLE "MediaRoot" (
    "name" TEXT NOT NULL,
    "identity" CHAR(64) NOT NULL,

    CONSTRAINT "MediaRoot_pkey" PRIMARY KEY ("name")
);

-- CreateTable
CREATE TABLE "MediaAsset" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "requestId" UUID NOT NULL,
    "fingerprint" CHAR(64) NOT NULL,
    "kind" VARCHAR(24) NOT NULL,
    "stage" "MediaStage" NOT NULL DEFAULT 'WRITING',
    "day" CHAR(10) NOT NULL,
    "uploaded" INTEGER NOT NULL,
    "bytes" INTEGER NOT NULL,
    "mime" TEXT NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "frames" INTEGER NOT NULL,
    "crop" JSONB,
    "generation" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3),
    "releasedAt" TIMESTAMPTZ(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "retryAt" TIMESTAMPTZ(3),
    "removedAt" TIMESTAMPTZ(3),

    CONSTRAINT "MediaAsset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MediaPart" (
    "id" UUID NOT NULL,
    "mediaId" UUID NOT NULL,
    "variant" VARCHAR(12) NOT NULL,
    "bytes" INTEGER NOT NULL,
    "hash" CHAR(64) NOT NULL,
    "identity" CHAR(64),
    "removingAt" TIMESTAMPTZ(3),
    "removedAt" TIMESTAMPTZ(3),

    CONSTRAINT "MediaPart_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MediaUse" (
    "id" UUID NOT NULL,
    "mediaId" UUID NOT NULL,
    "subject" VARCHAR(32) NOT NULL,
    "targetId" UUID NOT NULL,
    "audience" "MediaAudience" NOT NULL,
    "original" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MediaUse_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MediaAsset_generation_key" ON "MediaAsset"("generation");

-- CreateIndex
CREATE INDEX "MediaAsset_ownerId_day_idx" ON "MediaAsset"("ownerId", "day");

-- CreateIndex
CREATE INDEX "MediaAsset_stage_expiresAt_id_idx" ON "MediaAsset"("stage", "expiresAt", "id");

-- CreateIndex
CREATE INDEX "MediaAsset_retryAt_id_idx" ON "MediaAsset"("retryAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "MediaAsset_ownerId_requestId_key" ON "MediaAsset"("ownerId", "requestId");

-- CreateIndex
CREATE UNIQUE INDEX "MediaPart_mediaId_variant_key" ON "MediaPart"("mediaId", "variant");

-- CreateIndex
CREATE INDEX "MediaUse_subject_targetId_idx" ON "MediaUse"("subject", "targetId");

-- CreateIndex
CREATE UNIQUE INDEX "MediaUse_mediaId_subject_targetId_key" ON "MediaUse"("mediaId", "subject", "targetId");

-- AddForeignKey
ALTER TABLE "MediaAsset" ADD CONSTRAINT "MediaAsset_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MediaPart" ADD CONSTRAINT "MediaPart_mediaId_fkey" FOREIGN KEY ("mediaId") REFERENCES "MediaAsset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MediaUse" ADD CONSTRAINT "MediaUse_mediaId_fkey" FOREIGN KEY ("mediaId") REFERENCES "MediaAsset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "MediaRoot" ADD CONSTRAINT "MediaRoot_single" CHECK ("name"='primary');
ALTER TABLE "MediaAsset" ADD CONSTRAINT "MediaAsset_limits" CHECK (
  "bytes" > 0 AND "uploaded" BETWEEN 1 AND 31457280 AND "attempts" >= 0
  AND "width" > 0 AND "height" > 0 AND "frames" BETWEEN 1 AND 300
  AND "width"::bigint * "height" <= 40000000
  AND "width"::bigint * "height" * "frames" <= 80000000
  AND ("stage"='REMOVED') = ("removedAt" IS NOT NULL)
);
ALTER TABLE "MediaPart" ADD CONSTRAINT "MediaPart_content" CHECK (
 "variant" IN ('original','preview','thumbnail') AND "bytes" BETWEEN 1 AND 62914560
 AND ("removedAt" IS NULL OR "removingAt" IS NOT NULL)
);
COMMIT;
