BEGIN;
-- CreateTable
CREATE TABLE "Greeting" (
    "id" UUID NOT NULL,
    "senderId" UUID NOT NULL,
    "recipientId" UUID NOT NULL,
    "day" CHAR(10) NOT NULL,
    "sent" VARCHAR(8) NOT NULL,
    "sentAt" TIMESTAMPTZ(3) NOT NULL,
    "reply" VARCHAR(8),
    "repliedAt" TIMESTAMPTZ(3),

    CONSTRAINT "Greeting_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Greeting_recipientId_sentAt_idx" ON "Greeting"("recipientId", "sentAt");

-- CreateIndex
CREATE UNIQUE INDEX "Greeting_senderId_recipientId_day_key" ON "Greeting"("senderId", "recipientId", "day");

-- AddForeignKey
ALTER TABLE "Greeting" ADD CONSTRAINT "Greeting_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Greeting" ADD CONSTRAINT "Greeting_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Greeting" ADD CONSTRAINT "Greeting_different_people"
    CHECK ("senderId" <> "recipientId"),
  ADD CONSTRAINT "Greeting_reply_pair"
    CHECK (("reply" IS NULL) = ("repliedAt" IS NULL));
COMMIT;
