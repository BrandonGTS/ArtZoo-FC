BEGIN;
-- CreateTable
CREATE TABLE "Wish" (
    "id" UUID NOT NULL,
    "seq" BIGSERIAL NOT NULL,
    "authorId" UUID NOT NULL,
    "title" VARCHAR(100) NOT NULL,
    "category" VARCHAR(20) NOT NULL,
    "time" VARCHAR(120) NOT NULL,
    "body" VARCHAR(1000) NOT NULL,
    "coverUrl" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "deletedAt" TIMESTAMPTZ(3),

    CONSTRAINT "Wish_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WishInterest" (
    "accountId" UUID NOT NULL,
    "wishId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WishInterest_pkey" PRIMARY KEY ("accountId","wishId")
);

-- CreateTable
CREATE TABLE "WishReply" (
    "id" UUID NOT NULL,
    "seq" BIGSERIAL NOT NULL,
    "authorId" UUID NOT NULL,
    "wishId" UUID NOT NULL,
    "parentId" UUID,
    "body" VARCHAR(2000) NOT NULL,
    "images" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "mentionIds" UUID[] DEFAULT ARRAY[]::UUID[],
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "WishReply_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Wish_seq_key" ON "Wish"("seq");

-- CreateIndex
CREATE INDEX "Wish_deletedAt_seq_idx" ON "Wish"("deletedAt", "seq");

-- CreateIndex
CREATE INDEX "Wish_authorId_deletedAt_seq_idx" ON "Wish"("authorId", "deletedAt", "seq");

-- CreateIndex
CREATE INDEX "WishInterest_wishId_createdAt_accountId_idx" ON "WishInterest"("wishId", "createdAt", "accountId");

-- CreateIndex
CREATE UNIQUE INDEX "WishReply_seq_key" ON "WishReply"("seq");

-- CreateIndex
CREATE INDEX "WishReply_wishId_deletedAt_seq_idx" ON "WishReply"("wishId", "deletedAt", "seq");

-- CreateIndex
CREATE INDEX "WishReply_parentId_idx" ON "WishReply"("parentId");

-- CreateIndex
CREATE UNIQUE INDEX "WishReply_id_wishId_key" ON "WishReply"("id", "wishId");

-- AddForeignKey
ALTER TABLE "Wish" ADD CONSTRAINT "Wish_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WishInterest" ADD CONSTRAINT "WishInterest_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WishInterest" ADD CONSTRAINT "WishInterest_wishId_fkey" FOREIGN KEY ("wishId") REFERENCES "Wish"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WishReply" ADD CONSTRAINT "WishReply_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WishReply" ADD CONSTRAINT "WishReply_wishId_fkey" FOREIGN KEY ("wishId") REFERENCES "Wish"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WishReply" ADD CONSTRAINT "WishReply_parentId_wishId_fkey" FOREIGN KEY ("parentId", "wishId") REFERENCES "WishReply"("id", "wishId") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "Wish" ADD CONSTRAINT "Wish_fields"
 CHECK (char_length("title")>0 AND char_length("time")>0 AND char_length("body")>0 AND "version">0
   AND "category" IN ('坐骑收集','高难挑战','生产采集','探索冒险','成就收集','其他心愿'));
ALTER TABLE "WishReply" ADD CONSTRAINT "WishReply_input"
 CHECK (cardinality("images") BETWEEN 0 AND 10 AND cardinality("mentionIds") BETWEEN 0 AND 20
        AND ("body" <> '' OR cardinality("images")>0) AND "version">0);
COMMIT;
