BEGIN;
-- CreateTable
CREATE TABLE "LotteryReveal" (
    "ticketId" UUID NOT NULL,
    "seenAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "LotteryReveal_pkey" PRIMARY KEY ("ticketId")
);

-- CreateTable
CREATE TABLE "LotteryGallery" (
    "accountId" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "LotteryGallery_pkey" PRIMARY KEY ("accountId")
);

-- CreateTable
CREATE TABLE "LotterySlot" (
    "accountId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "ticketId" UUID NOT NULL,

    CONSTRAINT "LotterySlot_pkey" PRIMARY KEY ("accountId","position")
);

-- CreateIndex
CREATE INDEX "LotteryReveal_seenAt_ticketId_idx" ON "LotteryReveal"("seenAt" DESC, "ticketId");

-- CreateIndex
CREATE UNIQUE INDEX "LotterySlot_ticketId_key" ON "LotterySlot"("ticketId");

-- AddForeignKey
ALTER TABLE "LotteryReveal" ADD CONSTRAINT "LotteryReveal_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "LotteryTicket"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LotteryGallery" ADD CONSTRAINT "LotteryGallery_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LotterySlot" ADD CONSTRAINT "LotterySlot_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "LotteryGallery"("accountId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LotterySlot" ADD CONSTRAINT "LotterySlot_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "LotteryReveal"("ticketId") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE FUNCTION astra_reveal_ticket() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "LotteryTicket" t
    JOIN "LotteryDraw" d ON d."lotteryId"=t."lotteryId"
    JOIN "Lottery" l ON l."id"=d."lotteryId"
    WHERE t."id"=NEW."ticketId" AND l."removedAt" IS NULL
      AND l."state"='DRAWN' AND NEW."seenAt">=d."processedAt"
  ) THEN
    RAISE EXCEPTION 'Ticket cannot be revealed' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "LotteryReveal_valid" BEFORE INSERT ON "LotteryReveal"
FOR EACH ROW EXECUTE FUNCTION astra_reveal_ticket();
CREATE TRIGGER "LotteryReveal_append" BEFORE UPDATE OR DELETE ON "LotteryReveal"
FOR EACH ROW EXECUTE FUNCTION astra_history_immutable();
ALTER TABLE "LotteryGallery" ADD CONSTRAINT "LotteryGallery_version" CHECK ("version">0);
ALTER TABLE "LotterySlot" ADD CONSTRAINT "LotterySlot_position" CHECK ("position" BETWEEN 1 AND 3);
CREATE FUNCTION astra_display_ticket() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "LotteryTicket" t JOIN "Lottery" l ON t."lotteryId"=l."id"
    WHERE t."id"=NEW."ticketId" AND t."accountId"=NEW."accountId"
      AND t."prizeId" IS NOT NULL AND l."state"='DRAWN' AND l."removedAt" IS NULL
  ) THEN
    RAISE EXCEPTION 'Ticket cannot be displayed' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "LotterySlot_owned" BEFORE INSERT OR UPDATE ON "LotterySlot"
FOR EACH ROW EXECUTE FUNCTION astra_display_ticket();
COMMIT;
