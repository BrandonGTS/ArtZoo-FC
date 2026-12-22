BEGIN;
-- CreateEnum
CREATE TYPE "Membership" AS ENUM ('MEMBER', 'FRIEND');

-- CreateEnum
CREATE TYPE "AdminRole" AS ENUM ('NONE', 'ADMIN', 'SUPER_ADMIN');

-- CreateTable
CREATE TABLE "Account" (
    "id" UUID NOT NULL,
    "phoneHash" CHAR(64) NOT NULL,
    "phoneCipher" TEXT NOT NULL,
    "phoneTail" CHAR(4) NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "authVersion" INTEGER NOT NULL DEFAULT 1,
    "role" "AdminRole" NOT NULL DEFAULT 'NONE',
    "membership" "Membership" NOT NULL,
    "name" VARCHAR(30) NOT NULL,
    "region" TEXT NOT NULL,
    "world" TEXT NOT NULL,
    "avatar" TEXT NOT NULL DEFAULT '/artzoo/icons/user-round.svg',
    "cover" TEXT NOT NULL DEFAULT '/artzoo/preview/profile/bay.webp',
    "bio" TEXT NOT NULL DEFAULT '',
    "jobs" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "version" INTEGER NOT NULL DEFAULT 1,
    "disabledAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Account_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Session" (
    "tokenHash" CHAR(64) NOT NULL,
    "accountId" UUID NOT NULL,
    "authVersion" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "revokedAt" TIMESTAMPTZ(3),

    CONSTRAINT "Session_pkey" PRIMARY KEY ("tokenHash")
);

-- CreateTable
CREATE TABLE "Audit" (
    "id" UUID NOT NULL,
    "actorId" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "targetId" UUID NOT NULL,
    "reason" VARCHAR(1000) NOT NULL,
    "before" JSONB,
    "after" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Audit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Account_phoneHash_key" ON "Account"("phoneHash");

-- CreateIndex
CREATE INDEX "Account_disabledAt_createdAt_id_idx" ON "Account"("disabledAt", "createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Account_world_name_key" ON "Account"("world", "name");

-- CreateIndex
CREATE INDEX "Session_accountId_revokedAt_idx" ON "Session"("accountId", "revokedAt");

-- CreateIndex
CREATE INDEX "Session_expiresAt_idx" ON "Session"("expiresAt");

-- CreateIndex
CREATE INDEX "Audit_targetId_createdAt_id_idx" ON "Audit"("targetId", "createdAt", "id");

-- CreateIndex
CREATE INDEX "Audit_actorId_createdAt_idx" ON "Audit"("actorId", "createdAt");

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Audit" ADD CONSTRAINT "Audit_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Account" ADD CONSTRAINT "Account_versions" CHECK ("version" > 0 AND "authVersion" > 0);
ALTER TABLE "Session" ADD CONSTRAINT "Session_lifetime" CHECK ("expiresAt" > "createdAt");
COMMIT;
