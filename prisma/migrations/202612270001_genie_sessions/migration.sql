ALTER TABLE "Session"
  ADD COLUMN "genieState" JSONB,
  ADD COLUMN "genieUntil" TIMESTAMP(3),
  ADD COLUMN "genieTurn" UUID,
  ADD COLUMN "genieBusyUntil" TIMESTAMP(3);
