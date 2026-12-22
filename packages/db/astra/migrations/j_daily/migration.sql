BEGIN;
-- CreateTable
CREATE TABLE "DailyPost" (
    "id" UUID NOT NULL,
    "seq" BIGSERIAL NOT NULL,
    "authorId" UUID NOT NULL,
    "body" TEXT NOT NULL,
    "images" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "mentionIds" UUID[] DEFAULT ARRAY[]::UUID[],
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "searchText" TEXT NOT NULL,

    CONSTRAINT "DailyPost_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DailyReply" (
    "id" UUID NOT NULL,
    "seq" BIGSERIAL NOT NULL,
    "authorId" UUID NOT NULL,
    "body" TEXT NOT NULL,
    "images" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "mentionIds" UUID[] DEFAULT ARRAY[]::UUID[],
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "postId" UUID NOT NULL,
    "depth" INTEGER NOT NULL DEFAULT 0,
    "parentId" UUID,

    CONSTRAINT "DailyReply_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DailyPostLike" (
    "accountId" UUID NOT NULL,
    "postId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DailyPostLike_pkey" PRIMARY KEY ("accountId","postId")
);

-- CreateTable
CREATE TABLE "DailyReplyLike" (
    "accountId" UUID NOT NULL,
    "replyId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DailyReplyLike_pkey" PRIMARY KEY ("accountId","replyId")
);

-- CreateIndex
CREATE UNIQUE INDEX "DailyPost_seq_key" ON "DailyPost"("seq");

-- CreateIndex
CREATE INDEX "DailyPost_deletedAt_seq_idx" ON "DailyPost"("deletedAt", "seq");

-- CreateIndex
CREATE INDEX "DailyPost_authorId_deletedAt_seq_idx" ON "DailyPost"("authorId", "deletedAt", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "DailyReply_seq_key" ON "DailyReply"("seq");

-- CreateIndex
CREATE INDEX "DailyReply_postId_deletedAt_seq_idx" ON "DailyReply"("postId", "deletedAt", "seq");

-- CreateIndex
CREATE INDEX "DailyReply_parentId_deletedAt_idx" ON "DailyReply"("parentId", "deletedAt");

-- CreateIndex
CREATE UNIQUE INDEX "DailyReply_id_postId_key" ON "DailyReply"("id", "postId");

-- CreateIndex
CREATE INDEX "DailyPostLike_postId_idx" ON "DailyPostLike"("postId");

-- CreateIndex
CREATE INDEX "DailyReplyLike_replyId_idx" ON "DailyReplyLike"("replyId");

-- AddForeignKey
ALTER TABLE "DailyPost" ADD CONSTRAINT "DailyPost_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DailyReply" ADD CONSTRAINT "DailyReply_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DailyReply" ADD CONSTRAINT "DailyReply_postId_fkey" FOREIGN KEY ("postId") REFERENCES "DailyPost"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DailyReply" ADD CONSTRAINT "DailyReply_parentId_postId_fkey" FOREIGN KEY ("parentId", "postId") REFERENCES "DailyReply"("id", "postId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "DailyPostLike" ADD CONSTRAINT "DailyPostLike_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DailyPostLike" ADD CONSTRAINT "DailyPostLike_postId_fkey" FOREIGN KEY ("postId") REFERENCES "DailyPost"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DailyReplyLike" ADD CONSTRAINT "DailyReplyLike_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DailyReplyLike" ADD CONSTRAINT "DailyReplyLike_replyId_fkey" FOREIGN KEY ("replyId") REFERENCES "DailyReply"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "DailyPost" ADD CONSTRAINT "DailyPost_input"
 CHECK (char_length("body") <= 5000 AND cardinality("images") BETWEEN 0 AND 10 AND cardinality("mentionIds") BETWEEN 0 AND 20
        AND ("body" <> '' OR cardinality("images")>0) AND "version">0);
ALTER TABLE "DailyReply" ADD CONSTRAINT "DailyReply_input"
 CHECK (char_length("body") <= 2000 AND cardinality("images") BETWEEN 0 AND 10 AND cardinality("mentionIds") BETWEEN 0 AND 20
        AND ("body" <> '' OR cardinality("images")>0) AND "version">0
        AND (("parentId" IS NULL AND "depth" = 0) OR ("parentId" IS NOT NULL AND "depth" > 0)));
COMMIT;
