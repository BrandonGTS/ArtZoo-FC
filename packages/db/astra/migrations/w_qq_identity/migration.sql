BEGIN;
-- CreateTable
CREATE TABLE "QqGroup" (
    "id" UUID NOT NULL,
    "scope" CHAR(64) NOT NULL,
    "appHash" CHAR(64) NOT NULL,
    "name" VARCHAR(40) NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "notify" BOOLEAN NOT NULL DEFAULT false,
    "generation" INTEGER NOT NULL DEFAULT 1,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "QqGroup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QqCode" (
    "id" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "sessionHash" CHAR(64) NOT NULL,
    "groupId" UUID NOT NULL,
    "generation" INTEGER NOT NULL,
    "digest" CHAR(64) NOT NULL,
    "requestId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "usedAt" TIMESTAMPTZ(3),
    "canceledAt" TIMESTAMPTZ(3),

    CONSTRAINT "QqCode_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QqBinding" (
    "id" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "groupId" UUID NOT NULL,
    "memberHash" CHAR(64) NOT NULL,
    "boundAt" TIMESTAMPTZ(3) NOT NULL,
    "revokedAt" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "QqBinding_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QqNonce" (
    "nonce" CHAR(32) NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "QqNonce_pkey" PRIMARY KEY ("nonce")
);

-- CreateTable
CREATE TABLE "QqEvent" (
    "id" UUID NOT NULL,
    "groupId" UUID NOT NULL,
    "eventHash" CHAR(64) NOT NULL,
    "memberHash" CHAR(64) NOT NULL,
    "signature" CHAR(64) NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL,
    "code" VARCHAR(40) NOT NULL,
    "reply" VARCHAR(250),

    CONSTRAINT "QqEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "QqGroup_scope_key" ON "QqGroup"("scope");

-- CreateIndex
CREATE UNIQUE INDEX "QqGroup_appHash_name_key" ON "QqGroup"("appHash", "name");

-- CreateIndex
CREATE UNIQUE INDEX "QqCode_digest_key" ON "QqCode"("digest");

-- CreateIndex
CREATE INDEX "QqCode_accountId_createdAt_idx" ON "QqCode"("accountId", "createdAt");

-- CreateIndex
CREATE INDEX "QqCode_groupId_generation_idx" ON "QqCode"("groupId", "generation");

-- CreateIndex
CREATE UNIQUE INDEX "QqCode_accountId_requestId_key" ON "QqCode"("accountId", "requestId");

-- CreateIndex
CREATE INDEX "QqBinding_accountId_revokedAt_idx" ON "QqBinding"("accountId", "revokedAt");

-- CreateIndex
CREATE INDEX "QqNonce_expiresAt_idx" ON "QqNonce"("expiresAt");

-- CreateIndex
CREATE INDEX "QqEvent_groupId_at_idx" ON "QqEvent"("groupId", "at");

-- CreateIndex
CREATE INDEX "QqEvent_groupId_memberHash_at_idx" ON "QqEvent"("groupId", "memberHash", "at");

-- CreateIndex
CREATE UNIQUE INDEX "QqEvent_groupId_eventHash_key" ON "QqEvent"("groupId", "eventHash");

-- AddForeignKey
ALTER TABLE "QqCode" ADD CONSTRAINT "QqCode_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QqCode" ADD CONSTRAINT "QqCode_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "QqGroup"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QqBinding" ADD CONSTRAINT "QqBinding_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QqBinding" ADD CONSTRAINT "QqBinding_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "QqGroup"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QqEvent" ADD CONSTRAINT "QqEvent_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "QqGroup"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "QqGroup" ADD CONSTRAINT "QqGroup_state" CHECK (
 "version">0 AND "generation">0 AND ("enabled" OR NOT "notify") AND length(trim("name"))>0
);
ALTER TABLE "QqCode" ADD CONSTRAINT "QqCode_window" CHECK (
 "generation">0 AND "expiresAt"="createdAt"+interval '5 minutes'
 AND ("usedAt" IS NULL OR ("usedAt">="createdAt" AND "usedAt"<"expiresAt" AND "canceledAt" IS NULL))
);
CREATE UNIQUE INDEX "QqCode_pending" ON "QqCode"("accountId") WHERE "usedAt" IS NULL AND "canceledAt" IS NULL;
CREATE UNIQUE INDEX "QqBinding_active_member" ON "QqBinding"("groupId","memberHash") WHERE "revokedAt" IS NULL;
CREATE UNIQUE INDEX "QqBinding_active_user" ON "QqBinding"("groupId","accountId") WHERE "revokedAt" IS NULL;
ALTER TABLE "QqBinding" ADD CONSTRAINT "QqBinding_state" CHECK (
 ("revokedAt" IS NULL AND "version"=1) OR ("revokedAt" IS NOT NULL AND "version"=2)
);
CREATE TRIGGER "QqEvent_append" BEFORE UPDATE OR DELETE ON "QqEvent"
FOR EACH ROW EXECUTE FUNCTION astra_history_immutable();
COMMIT;
