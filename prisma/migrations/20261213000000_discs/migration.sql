-- A game that came on a disc is a file in the discs folder, not a blob in here.
-- This is that file's name, and `file` stays empty.
ALTER TABLE "games" ADD COLUMN "disc" TEXT;
ALTER TABLE "metadata_job" ADD COLUMN "disc" TEXT;
