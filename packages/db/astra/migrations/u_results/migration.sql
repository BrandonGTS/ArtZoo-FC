BEGIN;
-- AlterTable
ALTER TABLE "Account" ADD COLUMN     "eligibilityUpdates" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "AccountOrigin" (
    "accountId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL,
    "membership" "Membership" NOT NULL,
    "disabled" BOOLEAN NOT NULL,

    CONSTRAINT "AccountOrigin_pkey" PRIMARY KEY ("accountId")
);

-- CreateTable
CREATE TABLE "LotterySeal" (
    "lotteryId" UUID NOT NULL,

    CONSTRAINT "LotterySeal_pkey" PRIMARY KEY ("lotteryId")
);

-- CreateTable
CREATE TABLE "LotteryDraw" (
    "lotteryId" UUID NOT NULL,
    "drawnAt" TIMESTAMPTZ(3) NOT NULL,
    "processedAt" TIMESTAMPTZ(3) NOT NULL,
    "participants" INTEGER NOT NULL,
    "awarded" INTEGER NOT NULL,
    "unassigned" INTEGER NOT NULL,

    CONSTRAINT "LotteryDraw_pkey" PRIMARY KEY ("lotteryId")
);

-- CreateTable
CREATE TABLE "LotteryTicket" (
    "id" UUID NOT NULL,
    "lotteryId" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "membership" "Membership" NOT NULL,
    "joinedAt" TIMESTAMPTZ(3) NOT NULL,
    "count" INTEGER,
    "number" INTEGER NOT NULL,
    "prizeId" UUID,
    "unit" INTEGER,

    CONSTRAINT "LotteryTicket_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LotteryDelivery" (
    "lotteryId" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "sentAt" TIMESTAMPTZ(3),
    "skippedAt" TIMESTAMPTZ(3),

    CONSTRAINT "LotteryDelivery_pkey" PRIMARY KEY ("lotteryId","accountId")
);

-- CreateIndex
CREATE INDEX "LotteryTicket_accountId_lotteryId_idx" ON "LotteryTicket"("accountId", "lotteryId");

-- CreateIndex
CREATE UNIQUE INDEX "LotteryTicket_lotteryId_accountId_key" ON "LotteryTicket"("lotteryId", "accountId");

-- CreateIndex
CREATE UNIQUE INDEX "LotteryTicket_lotteryId_number_key" ON "LotteryTicket"("lotteryId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "LotteryTicket_prizeId_unit_key" ON "LotteryTicket"("prizeId", "unit");

-- CreateIndex
CREATE INDEX "LotteryDelivery_sentAt_skippedAt_lotteryId_idx" ON "LotteryDelivery"("sentAt", "skippedAt", "lotteryId");

-- CreateIndex
CREATE INDEX "Lottery_publicationId_idx" ON "Lottery"("publicationId");

-- AddForeignKey
ALTER TABLE "AccountOrigin" ADD CONSTRAINT "AccountOrigin_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LotterySeal" ADD CONSTRAINT "LotterySeal_lotteryId_fkey" FOREIGN KEY ("lotteryId") REFERENCES "Lottery"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LotteryDraw" ADD CONSTRAINT "LotteryDraw_lotteryId_fkey" FOREIGN KEY ("lotteryId") REFERENCES "Lottery"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LotteryTicket" ADD CONSTRAINT "LotteryTicket_lotteryId_fkey" FOREIGN KEY ("lotteryId") REFERENCES "LotteryDraw"("lotteryId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LotteryTicket" ADD CONSTRAINT "LotteryTicket_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LotteryTicket" ADD CONSTRAINT "LotteryTicket_prizeId_fkey" FOREIGN KEY ("prizeId") REFERENCES "LotteryPrize"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LotteryDelivery" ADD CONSTRAINT "LotteryDelivery_lotteryId_accountId_fkey" FOREIGN KEY ("lotteryId", "accountId") REFERENCES "LotteryTicket"("lotteryId", "accountId") ON DELETE RESTRICT ON UPDATE CASCADE;
-- Count only real eligibility changes, independently of the application's audit writer.
INSERT INTO "AccountOrigin" ("accountId","createdAt","membership","disabled")
SELECT a."id",a."createdAt",coalesce(t."beforeMembership",a."membership"),coalesce(t."wasDisabled",a."disabledAt" IS NOT NULL)
FROM "Account" a LEFT JOIN LATERAL (
  SELECT * FROM "AccountTransition" WHERE "accountId"=a."id" ORDER BY "seq" LIMIT 1
) t ON true;
UPDATE "Account" a SET "eligibilityUpdates"=(
 SELECT count(*) FROM "AccountTransition" WHERE "accountId"=a."id"
);
CREATE FUNCTION astra_account_origin() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO "AccountOrigin" ("accountId","createdAt","membership","disabled")
    VALUES (NEW."id",NEW."createdAt",NEW."membership",NEW."disabledAt" IS NOT NULL);
  RETURN NEW;
END;
$$;
CREATE TRIGGER "Account_origin" AFTER INSERT ON "Account"
FOR EACH ROW EXECUTE FUNCTION astra_account_origin();
CREATE TRIGGER "AccountOrigin_append" BEFORE UPDATE OR DELETE ON "AccountOrigin"
FOR EACH ROW EXECUTE FUNCTION astra_history_immutable();
CREATE FUNCTION astra_count_eligibility() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    NEW."eligibilityUpdates" := 0;
  ELSE
    NEW."eligibilityUpdates" := OLD."eligibilityUpdates" +
     (OLD."membership" <> NEW."membership" OR (OLD."disabledAt" IS NULL) <> (NEW."disabledAt" IS NULL))::int;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "Account_eligibility" BEFORE INSERT OR UPDATE ON "Account"
FOR EACH ROW EXECUTE FUNCTION astra_count_eligibility();

-- The creation transaction may fill the prize list. Later inserts are forbidden.
INSERT INTO "LotterySeal" ("lotteryId") SELECT "id" FROM "Lottery";
CREATE FUNCTION astra_seal_prizes() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE units int;
BEGIN
  SELECT sum("quantity") INTO units FROM "LotteryPrize" WHERE "lotteryId"=NEW."id";
  IF units IS NULL OR units > 1000 OR NEW."state" <> 'OPEN' THEN
    RAISE EXCEPTION 'Invalid published prize list' USING ERRCODE='23514';
  END IF;
  INSERT INTO "LotterySeal" ("lotteryId") VALUES (NEW."id");
  RETURN NEW;
END;
$$;
CREATE CONSTRAINT TRIGGER "Lottery_seal" AFTER INSERT ON "Lottery" DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION astra_seal_prizes();
CREATE TRIGGER "LotterySeal_append" BEFORE UPDATE OR DELETE ON "LotterySeal"
FOR EACH ROW EXECUTE FUNCTION astra_history_immutable();

CREATE FUNCTION astra_draw_open() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE parent uuid;
BEGIN
  IF TG_OP='DELETE' THEN parent:=OLD."lotteryId"; ELSE parent:=NEW."lotteryId"; END IF;
  IF TG_OP='UPDATE' AND OLD."lotteryId"<>parent THEN
    RAISE EXCEPTION 'Cannot move lottery records' USING ERRCODE='23514';
  END IF;
  PERFORM 1 FROM "Lottery" WHERE "id"=parent AND "state"='OPEN' AND "removedAt" IS NULL FOR UPDATE;
  IF NOT FOUND OR (TG_TABLE_NAME='LotteryPrize' AND EXISTS (SELECT 1 FROM "LotterySeal" WHERE "lotteryId"=parent)) THEN
    RAISE EXCEPTION 'The lottery record is closed' USING ERRCODE='23514';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "LotteryPrize_open" BEFORE INSERT ON "LotteryPrize"
FOR EACH ROW EXECUTE FUNCTION astra_draw_open();
CREATE TRIGGER "LotteryEntry_open" BEFORE INSERT OR UPDATE OR DELETE ON "LotteryEntry"
FOR EACH ROW EXECUTE FUNCTION astra_draw_open();
CREATE TRIGGER "LotteryDraw_open" BEFORE INSERT ON "LotteryDraw"
FOR EACH ROW EXECUTE FUNCTION astra_draw_open();
CREATE TRIGGER "LotteryTicket_open" BEFORE INSERT ON "LotteryTicket"
FOR EACH ROW EXECUTE FUNCTION astra_draw_open();
CREATE TRIGGER "LotteryDraw_append" BEFORE UPDATE OR DELETE ON "LotteryDraw"
FOR EACH ROW EXECUTE FUNCTION astra_history_immutable();
CREATE TRIGGER "LotteryTicket_append" BEFORE UPDATE OR DELETE ON "LotteryTicket"
FOR EACH ROW EXECUTE FUNCTION astra_history_immutable();

ALTER TABLE "LotteryDraw" ADD CONSTRAINT "LotteryDraw_numbers" CHECK (
 "processedAt">"drawnAt" AND "participants">="awarded" AND "awarded">=0 AND "unassigned">=0
);
ALTER TABLE "LotteryTicket" ADD CONSTRAINT "LotteryTicket_fields" CHECK (
 "number">0 AND ("count" IS NULL OR "count" BETWEEN 1 AND 31)
 AND (("prizeId" IS NULL AND "unit" IS NULL) OR ("prizeId" IS NOT NULL AND "unit" IS NOT NULL AND "unit">0))
);
ALTER TABLE "LotteryDelivery" ADD CONSTRAINT "LotteryDelivery_once" CHECK ("sentAt" IS NULL OR "skippedAt" IS NULL);

-- Never commit an unsealed draw, a duplicate/excess unit, a partial ticket set or a missing delivery.
CREATE FUNCTION astra_check_draw() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE summary "LotteryDraw"%ROWTYPE;
        units int;
BEGIN
  SELECT * INTO summary FROM "LotteryDraw" WHERE "lotteryId"=NEW."id";
  SELECT sum("quantity") INTO units FROM "LotteryPrize" WHERE "lotteryId"=NEW."id";
  IF summary."lotteryId" IS NULL OR summary."drawnAt"<>NEW."drawAt" OR units IS NULL
     OR summary."awarded"<>least(summary."participants",units)
     OR summary."unassigned"<>units-summary."awarded"
     OR summary."participants"<>(SELECT count(*) FROM "LotteryTicket" WHERE "lotteryId"=NEW."id")
     OR summary."participants"<>(SELECT count(*) FROM "LotteryDelivery" WHERE "lotteryId"=NEW."id")
     OR summary."awarded"<>(SELECT count("prizeId") FROM "LotteryTicket" WHERE "lotteryId"=NEW."id")
     OR EXISTS (
       SELECT 1 FROM "LotteryTicket" t LEFT JOIN "LotteryPrize" p ON t."prizeId"=p."id"
       WHERE t."lotteryId"=NEW."id" AND (
         t."number">summary."participants" OR t."joinedAt">=NEW."drawAt"
         OR (NEW."audience"='MEMBER' AND t."membership"<>'MEMBER')
         OR (NEW."mode"='MANUAL' AND t."count" IS NOT NULL)
         OR (NEW."mode"='AUTO' AND (t."count" IS NULL OR t."count"<NEW."minDays"))
         OR (t."prizeId" IS NOT NULL AND (p."lotteryId"<>NEW."id" OR t."unit">p."quantity"))
       )
     ) THEN RAISE EXCEPTION 'The sealed draw is inconsistent' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "Lottery_totals" BEFORE UPDATE ON "Lottery"
FOR EACH ROW WHEN (NEW."state"='DRAWN' AND OLD."state"='OPEN') EXECUTE FUNCTION astra_check_draw();
CREATE FUNCTION astra_draw_committed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "Lottery" WHERE "id"=NEW."lotteryId" AND "state"='DRAWN') THEN
    RAISE EXCEPTION 'Drawing was not sealed' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE CONSTRAINT TRIGGER "LotteryDraw_committed" AFTER INSERT ON "LotteryDraw" DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION astra_draw_committed();
COMMIT;
