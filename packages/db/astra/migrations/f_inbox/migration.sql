BEGIN;
-- CreateTable
CREATE TABLE "Notification" (
    "id" UUID NOT NULL,
    "seq" BIGSERIAL NOT NULL,
    "recipientId" UUID NOT NULL,
    "eventKey" VARCHAR(240) NOT NULL,
    "type" VARCHAR(16) NOT NULL,
    "source" VARCHAR(48) NOT NULL,
    "actorId" UUID,
    "subjectId" UUID,
    "replyId" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "readAt" TIMESTAMPTZ(3),
    "deletedAt" TIMESTAMPTZ(3),
    "batchId" UUID,

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReadBatch" (
    "id" UUID NOT NULL,
    "recipientId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "undoneAt" TIMESTAMPTZ(3),
    "changed" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ReadBatch_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Notification_seq_key" ON "Notification"("seq");

-- CreateIndex
CREATE INDEX "Notification_recipientId_deletedAt_seq_idx" ON "Notification"("recipientId", "deletedAt", "seq");

-- CreateIndex
CREATE INDEX "Notification_recipientId_deletedAt_readAt_type_seq_idx" ON "Notification"("recipientId", "deletedAt", "readAt", "type", "seq");

-- CreateIndex
CREATE INDEX "Notification_batchId_idx" ON "Notification"("batchId");

-- CreateIndex
CREATE UNIQUE INDEX "Notification_recipientId_eventKey_key" ON "Notification"("recipientId", "eventKey");

-- CreateIndex
CREATE INDEX "ReadBatch_recipientId_createdAt_idx" ON "ReadBatch"("recipientId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ReadBatch_id_recipientId_key" ON "ReadBatch"("id", "recipientId");

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_batchId_recipientId_fkey" FOREIGN KEY ("batchId", "recipientId") REFERENCES "ReadBatch"("id", "recipientId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReadBatch" ADD CONSTRAINT "ReadBatch_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_read_batch"
  CHECK ("batchId" IS NULL OR ("readAt" IS NOT NULL AND "deletedAt" IS NULL));
COMMIT;
