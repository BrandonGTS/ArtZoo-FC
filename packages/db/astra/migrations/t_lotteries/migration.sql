BEGIN;
-- CreateTable
CREATE TABLE "Checkin" (
    "accountId" UUID NOT NULL,
    "day" CHAR(10) NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL,
    "requestId" UUID NOT NULL,

    CONSTRAINT "Checkin_pkey" PRIMARY KEY ("accountId","day")
);

-- CreateTable
CREATE TABLE "Lottery" (
    "id" UUID NOT NULL,
    "creatorId" UUID NOT NULL,
    "publicationId" UUID NOT NULL,
    "signature" CHAR(64) NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "title" VARCHAR(80) NOT NULL,
    "kind" VARCHAR(10) NOT NULL,
    "mode" VARCHAR(8) NOT NULL,
    "audience" VARCHAR(16) NOT NULL,
    "month" CHAR(7),
    "minDays" INTEGER,
    "claim" VARCHAR(500) NOT NULL DEFAULT '',
    "drawAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL,
    "state" VARCHAR(10) NOT NULL DEFAULT 'OPEN',
    "canceledAt" TIMESTAMPTZ(3),
    "removedAt" TIMESTAMPTZ(3),

    CONSTRAINT "Lottery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LotteryPrize" (
    "id" UUID NOT NULL,
    "lotteryId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "quantity" INTEGER NOT NULL,
    "imageUrl" TEXT,

    CONSTRAINT "LotteryPrize_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LotteryEntry" (
    "lotteryId" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "joinedAt" TIMESTAMPTZ(3) NOT NULL,
    "leftAt" TIMESTAMPTZ(3),

    CONSTRAINT "LotteryEntry_pkey" PRIMARY KEY ("lotteryId","accountId")
);

-- CreateIndex
CREATE INDEX "Checkin_day_accountId_idx" ON "Checkin"("day", "accountId");

-- CreateIndex
CREATE UNIQUE INDEX "Checkin_accountId_requestId_key" ON "Checkin"("accountId", "requestId");

-- CreateIndex
CREATE INDEX "Lottery_removedAt_state_drawAt_id_idx" ON "Lottery"("removedAt", "state", "drawAt", "id");

-- CreateIndex
CREATE INDEX "Lottery_month_drawAt_idx" ON "Lottery"("month", "drawAt");

-- CreateIndex
CREATE UNIQUE INDEX "Lottery_creatorId_publicationId_key" ON "Lottery"("creatorId", "publicationId");

-- CreateIndex
CREATE UNIQUE INDEX "LotteryPrize_lotteryId_position_key" ON "LotteryPrize"("lotteryId", "position");

-- CreateIndex
CREATE INDEX "LotteryEntry_accountId_lotteryId_idx" ON "LotteryEntry"("accountId", "lotteryId");

-- AddForeignKey
ALTER TABLE "Checkin" ADD CONSTRAINT "Checkin_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Lottery" ADD CONSTRAINT "Lottery_creatorId_fkey" FOREIGN KEY ("creatorId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LotteryPrize" ADD CONSTRAINT "LotteryPrize_lotteryId_fkey" FOREIGN KEY ("lotteryId") REFERENCES "Lottery"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LotteryEntry" ADD CONSTRAINT "LotteryEntry_lotteryId_fkey" FOREIGN KEY ("lotteryId") REFERENCES "Lottery"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LotteryEntry" ADD CONSTRAINT "LotteryEntry_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Checkin" ADD CONSTRAINT "Checkin_day" CHECK (
  "day" = to_char("at" AT TIME ZONE 'Asia/Shanghai', 'YYYY-MM-DD')
);
CREATE TRIGGER "Checkin_append" BEFORE UPDATE OR DELETE ON "Checkin"
FOR EACH ROW EXECUTE FUNCTION astra_history_immutable();
ALTER TABLE "Lottery" ADD CONSTRAINT "Lottery_rules" CHECK (
  "revision" > 0 AND length(trim("title")) > 0 AND "drawAt" > "createdAt"
  AND "audience" IN ('MEMBER','MEMBER_FRIEND')
  AND (("kind" = 'ORDINARY' AND "mode" = 'MANUAL' AND "month" IS NULL AND "minDays" IS NULL)
    OR ("kind" = 'MONTHLY' AND "mode" = 'AUTO' AND "month" IS NOT NULL AND "month" ~ '^[0-9]{4}-(0[1-9]|1[012])$'
        AND "minDays" IS NOT NULL AND "minDays" BETWEEN 1 AND 31))
  AND (("state" IN ('OPEN','DRAWN') AND "canceledAt" IS NULL)
    OR ("state" = 'CANCELLED' AND "canceledAt" IS NOT NULL AND "canceledAt" < "drawAt"))
);
ALTER TABLE "LotteryPrize" ADD CONSTRAINT "LotteryPrize_fields" CHECK (
  "position" BETWEEN 1 AND 20 AND "quantity" BETWEEN 1 AND 1000 AND length(trim("name")) > 0
);
CREATE TRIGGER "LotteryPrize_append" BEFORE UPDATE OR DELETE ON "LotteryPrize"
FOR EACH ROW EXECUTE FUNCTION astra_history_immutable();
ALTER TABLE "LotteryEntry" ADD CONSTRAINT "LotteryEntry_state" CHECK (
  "version" > 0 AND ("leftAt" IS NULL OR "leftAt" >= "joinedAt")
);
CREATE FUNCTION astra_lottery_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD."removedAt" IS NULL AND NEW."revision" = OLD."revision" + 1 AND
     (to_jsonb(OLD) - ARRAY['revision','state','canceledAt','removedAt']) =
     (to_jsonb(NEW) - ARRAY['revision','state','canceledAt','removedAt']) AND
     ((NEW."removedAt" IS NOT NULL AND NEW."state" = OLD."state" AND NEW."canceledAt" IS NOT DISTINCT FROM OLD."canceledAt") OR
      (NEW."removedAt" IS NULL AND OLD."state" = 'OPEN' AND NEW."state" IN ('DRAWN','CANCELLED'))) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Published lottery is immutable' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER "Lottery_published" BEFORE UPDATE OR DELETE ON "Lottery"
FOR EACH ROW EXECUTE FUNCTION astra_lottery_guard();
COMMIT;
