-- Pre-launch Phase 1.1: immutable submission history, optional promotional consent, anonymisation.
-- Additive only; no existing data is deleted. Personal columns become nullable so a registration can
-- be anonymised (account deletion / customer request / retention purge) while demand data is kept.

-- AlterTable
ALTER TABLE "PrelaunchRegistration" ADD COLUMN     "anonymisedAt" TIMESTAMP(3),
ADD COLUMN     "anonymisedReason" TEXT,
ADD COLUMN     "marketingConsent" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "marketingConsentAt" TIMESTAMP(3),
ADD COLUMN     "marketingConsentWithdrawnAt" TIMESTAMP(3),
ADD COLUMN     "phoneHash" TEXT,
ALTER COLUMN "phoneNumber" DROP NOT NULL,
ALTER COLUMN "fullName" DROP NOT NULL,
ALTER COLUMN "locality" DROP NOT NULL;

-- AlterTable
ALTER TABLE "PrelaunchReward" ALTER COLUMN "phoneNumber" DROP NOT NULL;

-- CreateTable
CREATE TABLE "PrelaunchSubmission" (
    "id" TEXT NOT NULL,
    "registrationId" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "itemCount" INTEGER NOT NULL,
    "totalQuantity" INTEGER NOT NULL,
    "cartValuePaise" INTEGER NOT NULL,
    "items" JSONB NOT NULL,
    "changes" JSONB,

    CONSTRAINT "PrelaunchSubmission_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PrelaunchSubmission_submittedAt_idx" ON "PrelaunchSubmission"("submittedAt");

-- CreateIndex
CREATE UNIQUE INDEX "PrelaunchSubmission_registrationId_sequence_key" ON "PrelaunchSubmission"("registrationId", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "PrelaunchRegistration_phoneHash_key" ON "PrelaunchRegistration"("phoneHash");

-- AddForeignKey
ALTER TABLE "PrelaunchSubmission" ADD CONSTRAINT "PrelaunchSubmission_registrationId_fkey" FOREIGN KEY ("registrationId") REFERENCES "PrelaunchRegistration"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Integrity: identifiable rows have a number; anonymised rows have none.
ALTER TABLE "PrelaunchRegistration" ADD CONSTRAINT "PrelaunchRegistration_identity_check"
  CHECK (("anonymisedAt" IS NULL AND "phoneNumber" IS NOT NULL AND "fullName" IS NOT NULL AND "locality" IS NOT NULL)
      OR ("anonymisedAt" IS NOT NULL AND "phoneNumber" IS NULL AND "fullName" IS NULL AND "locality" IS NULL));
ALTER TABLE "PrelaunchSubmission" ADD CONSTRAINT "PrelaunchSubmission_values_check"
  CHECK ("sequence" > 0 AND "itemCount" > 0 AND "totalQuantity" > 0 AND "cartValuePaise" >= 0);

-- History rows are immutable (deleting a whole registration still cascades).
CREATE FUNCTION "prelaunch_submission_immutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'PrelaunchSubmission rows are immutable';
END;
$$;
CREATE TRIGGER "PrelaunchSubmission_no_update" BEFORE UPDATE ON "PrelaunchSubmission"
  FOR EACH ROW EXECUTE FUNCTION "prelaunch_submission_immutable"();

-- Backfill: the current list of each existing registration becomes its latest known submission.
-- Lists replaced before this migration cannot be recovered. phoneHash is filled by the application
-- (it needs the server secret) the next time each registration is submitted or managed.
INSERT INTO "PrelaunchSubmission" ("id", "registrationId", "sequence", "submittedAt", "itemCount", "totalQuantity", "cartValuePaise", "items", "changes")
SELECT gen_random_uuid()::text, r."id", r."submitCount", r."lastSubmittedAt", r."itemCount", r."totalQuantity", r."cartValuePaise",
       COALESCE((SELECT jsonb_agg(jsonb_build_object(
                   'productId', i."productId", 'variantId', i."variantId", 'productName', i."productName",
                   'productSku', i."productSku", 'variantName', i."variantName", 'quantity', i."quantity",
                   'unitPricePaise', i."unitPricePaise", 'mrpPaise', i."mrpPaise", 'lineTotalPaise', i."lineTotalPaise")
                 ORDER BY i."createdAt")
                 FROM "PrelaunchRegistrationItem" i WHERE i."registrationId" = r."id"), '[]'::jsonb),
       NULL
  FROM "PrelaunchRegistration" r;
