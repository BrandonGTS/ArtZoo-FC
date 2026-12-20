BEGIN;
-- CreateTable
CREATE TABLE "QqListing" (
    "id" UUID NOT NULL,
    "groupId" UUID NOT NULL,
    "activityId" UUID NOT NULL,
    "scheduleVersion" INTEGER NOT NULL,
    "generation" INTEGER NOT NULL,
    "code" CHAR(8) NOT NULL,

    CONSTRAINT "QqListing_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QqDelivery" (
    "id" UUID NOT NULL,
    "groupId" UUID NOT NULL,
    "activityId" UUID NOT NULL,
    "scheduleVersion" INTEGER NOT NULL,
    "generation" INTEGER NOT NULL,
    "kind" VARCHAR(16) NOT NULL,
    "dueAt" TIMESTAMPTZ(3) NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "state" VARCHAR(12) NOT NULL DEFAULT 'PENDING',
    "clientId" UUID,
    "fence" INTEGER NOT NULL DEFAULT 0,
    "leaseUntil" TIMESTAMPTZ(3),
    "startedAt" TIMESTAMPTZ(3),
    "finishedAt" TIMESTAMPTZ(3),
    "messageHash" CHAR(64),
    "ack" VARCHAR(8),
    "resolvedAt" TIMESTAMPTZ(3),

    CONSTRAINT "QqDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "QqListing_activityId_scheduleVersion_idx" ON "QqListing"("activityId", "scheduleVersion");

-- CreateIndex
CREATE UNIQUE INDEX "QqListing_groupId_code_key" ON "QqListing"("groupId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "QqListing_schedule" ON "QqListing"("groupId", "activityId", "scheduleVersion", "generation");

-- CreateIndex
CREATE INDEX "QqDelivery_groupId_state_dueAt_id_idx" ON "QqDelivery"("groupId", "state", "dueAt", "id");

-- CreateIndex
CREATE INDEX "QqDelivery_groupId_startedAt_idx" ON "QqDelivery"("groupId", "startedAt");

-- CreateIndex
CREATE INDEX "QqDelivery_activityId_state_idx" ON "QqDelivery"("activityId", "state");

-- CreateIndex
CREATE INDEX "QqDelivery_state_leaseUntil_idx" ON "QqDelivery"("state", "leaseUntil");

-- CreateIndex
CREATE INDEX "QqDelivery_state_expiresAt_idx" ON "QqDelivery"("state", "expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "QqDelivery_kind" ON "QqDelivery"("groupId", "activityId", "scheduleVersion", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "QqDelivery_groupId_messageHash_key" ON "QqDelivery"("groupId", "messageHash");

-- AddForeignKey
ALTER TABLE "QqListing" ADD CONSTRAINT "QqListing_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "QqGroup"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QqListing" ADD CONSTRAINT "QqListing_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "Activity"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QqDelivery" ADD CONSTRAINT "QqDelivery_schedule_fk" FOREIGN KEY ("groupId", "activityId", "scheduleVersion", "generation") REFERENCES "QqListing"("groupId", "activityId", "scheduleVersion", "generation") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "QqListing" ADD CONSTRAINT "QqListing_scope"
    CHECK ("code" ~ '^[0-9]{8}$' AND "scheduleVersion" > 0 AND "generation" > 0);
ALTER TABLE "QqDelivery" ADD CONSTRAINT "QqDelivery_window"
    CHECK ("kind" IN ('PUBLISHED','CHANGED','CANCELED','REMIND_120','REMIND_60')
    AND "expiresAt" > "dueAt" AND "fence" BETWEEN 0 AND 3);
ALTER TABLE "QqDelivery" ADD CONSTRAINT "QqDelivery_progress" CHECK (
    ("leaseUntil" IS NOT NULL) = ("state" IN ('CLAIMED','DISPATCHING'))
    AND ("startedAt" IS NOT NULL) = ("state" IN ('DISPATCHING','UNKNOWN','SENT','FAILED','CLOSED'))
    AND ("finishedAt" IS NOT NULL) = ("state" IN ('UNKNOWN','SENT','FAILED','CLOSED','VOID'))
    AND ("clientId" IS NOT NULL) = ("state" NOT IN ('PENDING','VOID'))
    AND ("clientId" IS NULL OR "fence" > 0)
    AND ("startedAt" IS NULL OR ("startedAt" >= "dueAt" AND "startedAt" < "expiresAt"))
    AND ("state" <> 'PENDING' OR "fence" < 3)
    AND ("ack" IS NULL OR "ack" IN ('SENT','FAILED','UNKNOWN'))
    AND ("messageHash" IS NOT NULL) = ("ack" IS NOT DISTINCT FROM 'SENT')
    AND (
      ("state" IN ('PENDING','CLAIMED','DISPATCHING','VOID') AND "resolvedAt" IS NULL AND "ack" IS NULL)
      OR ("state" = 'UNKNOWN' AND "resolvedAt" IS NULL AND ("ack" IS NULL OR "ack" = 'UNKNOWN'))
      OR ("state" IN ('SENT','FAILED') AND "resolvedAt" IS NULL AND "ack" IS NOT DISTINCT FROM "state")
      OR ("state" IN ('SENT','CLOSED') AND "resolvedAt" IS NOT NULL AND ("ack" IS NULL OR "ack" = 'UNKNOWN'))
    )
);
CREATE FUNCTION "enforce_qq_transition"() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR
    (OLD."id", OLD."groupId", OLD."activityId", OLD."scheduleVersion", OLD."generation", OLD."kind", OLD."dueAt", OLD."expiresAt")
    IS DISTINCT FROM
    (NEW."id", NEW."groupId", NEW."activityId", NEW."scheduleVersion", NEW."generation", NEW."kind", NEW."dueAt", NEW."expiresAt")
    OR NEW."fence" <> OLD."fence" + (CASE WHEN NEW."state" = 'CLAIMED' THEN 1 ELSE 0 END)
    OR (OLD."state" IN ('CLAIMED','DISPATCHING','UNKNOWN') AND NEW."clientId" IS NOT NULL AND OLD."clientId" IS DISTINCT FROM NEW."clientId")
    OR (OLD."startedAt" IS NOT NULL AND OLD."startedAt" IS DISTINCT FROM NEW."startedAt")
    OR NOT (
       (OLD."state" = 'PENDING' AND NEW."state" IN ('CLAIMED','VOID'))
       OR (OLD."state" = 'CLAIMED' AND NEW."state" IN ('PENDING','VOID','DISPATCHING'))
       OR (OLD."state" = 'DISPATCHING' AND NEW."state" IN ('UNKNOWN','SENT','FAILED'))
       OR (OLD."state" = 'UNKNOWN' AND (
          (OLD."ack" IS NULL AND NEW."ack" IS NOT NULL AND NEW."state" IN ('UNKNOWN','SENT','FAILED'))
          OR (NEW."resolvedAt" IS NOT NULL AND NEW."state" IN ('SENT','CLOSED') AND NEW."ack" IS NOT DISTINCT FROM OLD."ack")
       ))
    ) THEN
      RAISE EXCEPTION 'invalid QQ delivery transition' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "QqDelivery_transition" BEFORE UPDATE OR DELETE ON "QqDelivery"
  FOR EACH ROW EXECUTE FUNCTION "enforce_qq_transition"();

COMMIT;
