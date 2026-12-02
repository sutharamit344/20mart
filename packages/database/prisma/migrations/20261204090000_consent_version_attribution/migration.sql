-- The analytics consent wording now also covers campaign attribution (marketing measurement).
-- Raise the consent version once so every visitor who chose before this change is asked again;
-- choices made under the previous version are treated as "no choice" (nothing optional is kept).
-- Data-only; no schema change. Deploy together with the application change (run migrations first).
UPDATE "AnalyticsSettings"
SET "consentVersion" = "consentVersion" + 1,
    "version" = "version" + 1,
    "updatedAt" = CURRENT_TIMESTAMP;
