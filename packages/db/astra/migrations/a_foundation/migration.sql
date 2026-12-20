BEGIN;
-- CreateTable
CREATE TABLE "AstraSystem" (
    "marker" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "AstraSystem_pkey" PRIMARY KEY ("marker")
);

-- CreateTable
CREATE TABLE "RequestReceipt" (
    "id" UUID NOT NULL,
    "scope" VARCHAR(200) NOT NULL,
    "requestId" UUID NOT NULL,
    "fingerprint" CHAR(64) NOT NULL,
    "result" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "RequestReceipt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RateSample" (
    "id" UUID NOT NULL,
    "bucket" CHAR(64) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RateSample_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RequestReceipt_expiresAt_id_idx" ON "RequestReceipt"("expiresAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "RequestReceipt_scope_requestId_key" ON "RequestReceipt"("scope", "requestId");

-- CreateIndex
CREATE INDEX "RateSample_bucket_createdAt_idx" ON "RateSample"("bucket", "createdAt");

-- CreateIndex
CREATE INDEX "RateSample_createdAt_id_idx" ON "RateSample"("createdAt", "id");
ALTER TABLE "AstraSystem" ADD CONSTRAINT "AstraSystem_one" CHECK ("marker" = 'astra' AND "version" > 0);
INSERT INTO "AstraSystem" ("marker","version") VALUES ('astra', 1);
COMMIT;
