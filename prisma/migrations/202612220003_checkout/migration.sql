-- Pre-migration previews lack a snapshot and are rejected by checkout.
ALTER TABLE "Confirmation"
  ADD COLUMN "quoteDigest" CHAR(64),
  ADD COLUMN "challengeId" UUID,
  ADD CONSTRAINT "approval_for_large_orders" CHECK (
    "consumedAt" IS NULL OR "total" <= 2000 OR
    ("challengeId" IS NOT NULL AND "extraApprovedAt" IS NOT NULL)
  );
