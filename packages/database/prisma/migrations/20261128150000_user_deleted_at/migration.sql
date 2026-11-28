-- Customer self-service account deletion (anonymised, orders kept). Nullable; existing rows unaffected.
ALTER TABLE "User" ADD COLUMN "deletedAt" TIMESTAMP(3);
