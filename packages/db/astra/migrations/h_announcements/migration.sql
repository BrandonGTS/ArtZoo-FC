BEGIN;
-- CreateTable
CREATE TABLE "Announcement" (
    "id" UUID NOT NULL,
    "authorId" UUID NOT NULL,
    "text" VARCHAR(2000) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Announcement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AnnouncementBoard" (
    "key" TEXT NOT NULL DEFAULT 'site',
    "currentId" UUID,
    "version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "AnnouncementBoard_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE INDEX "Announcement_createdAt_id_idx" ON "Announcement"("createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "AnnouncementBoard_currentId_key" ON "AnnouncementBoard"("currentId");

-- AddForeignKey
ALTER TABLE "Announcement" ADD CONSTRAINT "Announcement_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnnouncementBoard" ADD CONSTRAINT "AnnouncementBoard_currentId_fkey" FOREIGN KEY ("currentId") REFERENCES "Announcement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AnnouncementBoard" ADD CONSTRAINT "AnnouncementBoard_singleton"
  CHECK ("key" = 'site' AND "version" >= 0);
INSERT INTO "AnnouncementBoard" ("key") VALUES ('site');
COMMIT;
