BEGIN;
-- CreateTable
CREATE TABLE "Album" (
    "id" UUID NOT NULL,
    "seq" BIGSERIAL NOT NULL,
    "creatorId" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "description" VARCHAR(2000) NOT NULL DEFAULT '',
    "category" VARCHAR(10) NOT NULL,
    "visibility" VARCHAR(10) NOT NULL DEFAULT 'MEMBERS',
    "uploadMode" VARCHAR(10) NOT NULL DEFAULT 'creator',
    "uploadsClosed" BOOLEAN NOT NULL DEFAULT false,
    "coverPhotoId" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "deletedAt" TIMESTAMPTZ(3),

    CONSTRAINT "Album_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AlbumPhoto" (
    "id" UUID NOT NULL,
    "seq" BIGSERIAL NOT NULL,
    "albumId" UUID NOT NULL,
    "uploaderId" UUID NOT NULL,
    "mediaId" UUID NOT NULL,
    "name" VARCHAR(180) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMPTZ(3),

    CONSTRAINT "AlbumPhoto_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FeaturedPhoto" (
    "photoId" UUID NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "FeaturedPhoto_pkey" PRIMARY KEY ("photoId")
);

-- CreateTable
CREATE TABLE "FeaturedBoard" (
    "key" TEXT NOT NULL DEFAULT 'site',
    "version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "FeaturedBoard_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE UNIQUE INDEX "Album_seq_key" ON "Album"("seq");

-- CreateIndex
CREATE INDEX "Album_deletedAt_seq_idx" ON "Album"("deletedAt", "seq");

-- CreateIndex
CREATE INDEX "Album_creatorId_deletedAt_idx" ON "Album"("creatorId", "deletedAt");

-- CreateIndex
CREATE UNIQUE INDEX "Album_coverPhotoId_id_key" ON "Album"("coverPhotoId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "AlbumPhoto_seq_key" ON "AlbumPhoto"("seq");

-- CreateIndex
CREATE UNIQUE INDEX "AlbumPhoto_mediaId_key" ON "AlbumPhoto"("mediaId");

-- CreateIndex
CREATE INDEX "AlbumPhoto_albumId_deletedAt_seq_idx" ON "AlbumPhoto"("albumId", "deletedAt", "seq");

-- CreateIndex
CREATE INDEX "AlbumPhoto_uploaderId_deletedAt_seq_idx" ON "AlbumPhoto"("uploaderId", "deletedAt", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "AlbumPhoto_id_albumId_key" ON "AlbumPhoto"("id", "albumId");

-- CreateIndex
CREATE UNIQUE INDEX "FeaturedPhoto_position_key" ON "FeaturedPhoto"("position");

-- AddForeignKey
ALTER TABLE "Album" ADD CONSTRAINT "Album_creatorId_fkey" FOREIGN KEY ("creatorId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Album" ADD CONSTRAINT "Album_coverPhotoId_id_fkey" FOREIGN KEY ("coverPhotoId", "id") REFERENCES "AlbumPhoto"("id", "albumId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "AlbumPhoto" ADD CONSTRAINT "AlbumPhoto_albumId_fkey" FOREIGN KEY ("albumId") REFERENCES "Album"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AlbumPhoto" ADD CONSTRAINT "AlbumPhoto_uploaderId_fkey" FOREIGN KEY ("uploaderId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AlbumPhoto" ADD CONSTRAINT "AlbumPhoto_mediaId_fkey" FOREIGN KEY ("mediaId") REFERENCES "MediaAsset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeaturedPhoto" ADD CONSTRAINT "FeaturedPhoto_photoId_fkey" FOREIGN KEY ("photoId") REFERENCES "AlbumPhoto"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Album" ADD CONSTRAINT "Album_settings"
 CHECK (char_length("name")>0 AND "version">0 AND "category" IN ('活动','摄影','日常','线下')
  AND "visibility" IN ('PUBLIC','MEMBERS') AND "uploadMode" IN ('creator','community','activity'));
ALTER TABLE "FeaturedBoard" ADD CONSTRAINT "FeaturedBoard_singleton"
 CHECK ("key"='site' AND "version">=0);
COMMIT;
