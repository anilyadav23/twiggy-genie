CREATE TABLE "RequestWindow" (
  "key" CHAR(64) PRIMARY KEY,
  "hits" INTEGER NOT NULL CHECK ("hits" >= 0),
  "expiresAt" TIMESTAMPTZ(3) NOT NULL
);

CREATE INDEX "RequestWindow_expiresAt_idx" ON "RequestWindow" ("expiresAt");
