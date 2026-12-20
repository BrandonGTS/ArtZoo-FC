BEGIN;
-- CreateTable
CREATE TABLE "Invitation" (
    "id" UUID NOT NULL,
    "requestId" UUID NOT NULL,
    "authorId" UUID NOT NULL,
    "tokenHash" CHAR(64) NOT NULL,
    "tokenCipher" TEXT NOT NULL,
    "membership" "Membership" NOT NULL,
    "single" BOOLEAN NOT NULL,
    "uses" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "usedAt" TIMESTAMPTZ(3),
    "revokedAt" TIMESTAMPTZ(3),

    CONSTRAINT "Invitation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InvitationUse" (
    "id" UUID NOT NULL,
    "invitationId" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InvitationUse_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SmsCode" (
    "id" UUID NOT NULL,
    "phoneHash" CHAR(64) NOT NULL,
    "purpose" VARCHAR(12) NOT NULL,
    "codeHash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "invitationId" UUID,
    "consumedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "SmsCode_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Invitation_requestId_key" ON "Invitation"("requestId");

-- CreateIndex
CREATE UNIQUE INDEX "Invitation_tokenHash_key" ON "Invitation"("tokenHash");

-- CreateIndex
CREATE INDEX "Invitation_createdAt_id_idx" ON "Invitation"("createdAt", "id");

-- CreateIndex
CREATE INDEX "Invitation_authorId_idx" ON "Invitation"("authorId");

-- CreateIndex
CREATE UNIQUE INDEX "InvitationUse_accountId_key" ON "InvitationUse"("accountId");

-- CreateIndex
CREATE INDEX "InvitationUse_invitationId_createdAt_idx" ON "InvitationUse"("invitationId", "createdAt");

-- CreateIndex
CREATE INDEX "SmsCode_phoneHash_consumedAt_createdAt_idx" ON "SmsCode"("phoneHash", "consumedAt", "createdAt");

-- CreateIndex
CREATE INDEX "SmsCode_invitationId_idx" ON "SmsCode"("invitationId");

-- CreateIndex
CREATE INDEX "SmsCode_createdAt_idx" ON "SmsCode"("createdAt");

-- AddForeignKey
ALTER TABLE "Invitation" ADD CONSTRAINT "Invitation_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvitationUse" ADD CONSTRAINT "InvitationUse_invitationId_fkey" FOREIGN KEY ("invitationId") REFERENCES "Invitation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvitationUse" ADD CONSTRAINT "InvitationUse_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmsCode" ADD CONSTRAINT "SmsCode_invitationId_fkey" FOREIGN KEY ("invitationId") REFERENCES "Invitation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Invitation" ADD CONSTRAINT "Invitation_policy" CHECK (
 "version" >= 1 AND "uses" >= 0 AND "expiresAt" > "createdAt"
 AND (NOT "single" OR "uses" <= 1)
 AND ("usedAt" IS NOT NULL) = ("single" AND "uses" = 1)
);
ALTER TABLE "SmsCode" ADD CONSTRAINT "SmsCode_policy" CHECK (
 "expiresAt" > "createdAt" AND "attempts" BETWEEN 0 AND 5
 AND "purpose" IN ('register', 'reset', 'change')
 AND ("invitationId" IS NOT NULL) = ("purpose" = 'register')
);
COMMIT;
