BEGIN;
-- CreateTable
CREATE TABLE "AccountTransition" (
    "id" UUID NOT NULL,
    "seq" BIGSERIAL NOT NULL,
    "accountId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL,
    "beforeMembership" "Membership" NOT NULL,
    "membership" "Membership" NOT NULL,
    "wasDisabled" BOOLEAN NOT NULL,
    "disabled" BOOLEAN NOT NULL,

    CONSTRAINT "AccountTransition_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AccountTransition_seq_key" ON "AccountTransition"("seq");

-- CreateIndex
CREATE INDEX "AccountTransition_accountId_at_seq_idx" ON "AccountTransition"("accountId", "at", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "AccountTransition_accountId_version_key" ON "AccountTransition"("accountId", "version");

-- AddForeignKey
ALTER TABLE "AccountTransition" ADD CONSTRAINT "AccountTransition_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AccountTransition" ADD CONSTRAINT "AccountTransition_facts" CHECK (
  "version" > 0 AND ("beforeMembership" <> "membership" OR "wasDisabled" <> "disabled")
);

CREATE FUNCTION astra_history_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Recorded Astra history is append-only' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER "Audit_append" BEFORE UPDATE OR DELETE ON "Audit"
FOR EACH ROW EXECUTE FUNCTION astra_history_immutable();
CREATE TRIGGER "AccountTransition_append" BEFORE UPDATE OR DELETE ON "AccountTransition"
FOR EACH ROW EXECUTE FUNCTION astra_history_immutable();
COMMIT;
