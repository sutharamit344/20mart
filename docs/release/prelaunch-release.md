# Release plan — Pre-launch registration, rewards, analytics and consent

Status: **prepared, awaiting approval.** Nothing has been pushed, merged, migrated or deployed.
Audit date: 2026-12-02.

| | |
|---|---|
| Release branch | `feat/prelaunch-registration` @ `7a33ece` (fast-forward of `main` @ `eb65752`, 16 commits) |
| Production today | `eb65752` — storefront `dpl_4WPnsKdSMZ7ZJZt4qtkf85uKoHge`, admin `dpl_68KYgHSS9CneothLTrqQbzywWCEq` (both READY, 2026-11-28) |
| Migrations | **7 pending** (all on this branch): see §2 |
| New permissions | `prelaunch.view`, `prelaunch.manage`, `prelaunch.rewards.manage`, `prelaunch.rewards.configure`, `prelaunch.analytics.manage` (added by `sync-rbac` during the storefront build) |
| Feature switch | `StoreSettings.prelaunchMode` — created **OFF** by the migration; stays OFF until an admin enables it |

## 1. What changes in production

Goes live immediately (pre-launch mode OFF):
- Consent banner wording now covers campaign attribution, and the consent version is raised by one, so **every visitor is asked again**.
- `20m_attr` (first-touch campaign attribution, 30 days, localStorage) is stored only with confirmed analytics consent. Each storefront page load makes one `GET /api/analytics/consent` when the browser claims consent.
- `PRODUCT_IMPRESSION` events (consent only).
- Mobile input normalisation (sign-in, profile); `/auth` without header/footer.
- Admin: Settings module (Pre-launch, Launch rewards, Analytics & privacy, Campaign links, Change history); Pre-launch registrations/rewards screens; Analytics → Pre-launch demand; optimistic version checks (HTTP 409 on stale saves).
- Log redaction no longer corrupts generated event/request ids.

Dormant until pre-launch mode is switched ON: `/prelaunch` registration (OTP-verified), reserved ₹50 rewards, launch-reward coupons.

## 2. Migrations (apply in this order; Prisma applies by folder name)

| # | Migration | Kind | Notes |
|---|---|---|---|
| 1 | `20261129090000_prelaunch_registrations` | additive | 2 enums, 3 tables, `StoreSettings.prelaunchMode BOOLEAN NOT NULL DEFAULT false` |
| 2 | `20261129120000_prelaunch_history_privacy` | additive | new table + trigger; relaxes NOT NULL on the new (empty) tables; backfill `INSERT … SELECT` is a no-op on an empty table |
| 3 | `20261130090000_prelaunch_rewards` | additive | 2 tables, columns on `PrelaunchReward`, FK to `Coupon` (RESTRICT) |
| 4 | `20261201090000_prelaunch_analytics` | additive | enum value `PRELAUNCH_STARTED`, `MarketingSpend`, nullable columns |
| 5 | `20261202090000_product_impressions` | additive | enum value `PRODUCT_IMPRESSION` |
| 6 | `20261203090000_settings_versions` | additive | `version INT NOT NULL DEFAULT 0` on `PrelaunchRewardSettings`, `AnalyticsSettings` |
| 7 | `20261204090000_consent_version_attribution` | **data** | `UPDATE "AnalyticsSettings"` → `consentVersion + 1`, `version + 1` |

- Existing tables are only extended (one column on `StoreSettings`, one on `AnalyticsSettings`); no column is dropped, renamed or retyped; no existing business row is changed except the single `AnalyticsSettings` row (#7).
- `ALTER TYPE … ADD VALUE` (#4, #5) is safe inside Prisma's per-migration transaction because the new values are not used in the same migration.
- Prisma records each migration in `_prisma_migrations`; `migrate deploy` applies only pending ones, so a second run (e.g. the storefront build hook after a manual run) is a no-op. **#7 must not be re-run by hand** (it would bump the version twice).
- #7 bumps nothing if the `AnalyticsSettings` row does not exist (the app would then create it at version 1 and earlier consents would stay valid). Pre-flight query P3 confirms the row exists.
- Local rehearsal: all 7 applied on `twentymart_dev`; `migrate status` up to date; `migrate diff` DB ↔ `schema.prisma`: no difference.

**Old code on the new schema (rollback safety):** `eb65752` ignores the new columns/tables; it reads `AnalyticsEvent` via Prisma only as `select: { occurredAt }` (raw SQL elsewhere), so the new enum values cannot break it. `sync-rbac` never deletes the new permissions.

**New admin code on the old schema:** fails (it reads the new tables/columns). Therefore the database must be migrated **before** the admin deployment goes live.

## 3. Pre-requisites (operator, before release day)

1. ✅ `PRELAUNCH_PHONE_HASH_SECRET` added to **both** Vercel projects (Production, Sensitive) on 2026-12-02. It must be ≥ 32 characters (shorter values fail the server's environment check and break every request) and different from `AUTH_SECRET`; the detailed health report flags a missing or reused value. Never change it afterwards without moving the old value to `PRELAUNCH_PHONE_HASH_SECRET_PREVIOUS`.
2. Vercel Production env: `RUN_PRODUCTION_SEED`, `INITIAL_ADMIN_*`, `SKIP_BUILD_MIGRATIONS` absent (verified absent 2026-12-02).
3. Production **direct (unpooled)** Neon URL in a git-ignored file for the operator only (e.g. `packages/database/.env.release.local`). Never commit or print it.
4. Note: Git auto-deploy is **disabled** on both Vercel projects (`createDeployments: disabled`). Pushing `main` does not deploy; deployments are created manually (dashboard → Deployments → *Create Deployment* from `main`, or Vercel CLI).

## 4. Backup and verification (immediately before migrating)

1. **Neon branch snapshot:** Console → `20mart-prod` → Branches → *Create branch* from `main` at "now", name `pre-prelaunch-YYYYMMDD`, expiry ≥ 14 days. (The free plan keeps only **6 h** of point-in-time history; the old `pre-ui-modernization-20261126` branch expires 2026-12-03.)
2. **Logical dump:** `DATABASE_URL=<direct url> node scripts/db/backup.mjs --out ./backups` → `.dump` + `.json` manifest (SHA-256, per-table row counts, applied migrations). Local `pg_dump` must be v18 (Neon is PG 18).
3. **Verify the dump** (local only, never production): `node --env-file=packages/database/.env scripts/db/restore-verify.mjs --file backups/<file>.dump --target twentymart_restore_check` → checksum, row counts and migration list match; scratch DB dropped.
4. **Pre-flight queries** (Neon SQL editor, read-only); save the output:
   ```sql
   -- P1 fingerprint
   SELECT (SELECT count(*) FROM "Order") orders, (SELECT count(*) FROM "Payment") payments,
          (SELECT count(*) FROM "User") users, (SELECT count(*) FROM "Coupon") coupons,
          (SELECT count(*) FROM "Product") products, (SELECT coalesce(sum("totalPaise"),0) FROM "Order") order_total;
   -- P2 migration state: 0 failed; newest applied is from main
   SELECT count(*) FILTER (WHERE finished_at IS NULL AND rolled_back_at IS NULL) failed, max(migration_name) newest FROM "_prisma_migrations";
   -- P3 the consent-version row exists
   SELECT id, "consentVersion" FROM "AnalyticsSettings";
   ```

## 5. Release sequence

| # | Action | Expected |
|---|---|---|
| 1 | §4 backup + pre-flight | Branch + verified dump; P1–P3 saved; P3 returns one row |
| 2 | `prisma migrate status` with the direct URL (from a `7a33ece` checkout) | Exactly 7 pending, as in §2 |
| 3 | `prisma migrate deploy` with the direct URL | "All migrations have been successfully applied." |
| 4 | Post-migration queries: P1 identical; P2 newest = `20261204090000_consent_version_attribution`, failed 0; P3 `consentVersion` = previous + 1; `SELECT "prelaunchMode" FROM "StoreSettings"` = false | All as stated |
| 5 | `git checkout main && git merge --ff-only feat/prelaunch-registration && git push origin main` | `main` = `7a33ece` (no deployment starts) |
| 6 | Create the **storefront** production deployment from `main` | Build log: migrate deploy "No pending migrations", `sync-rbac` adds 5 permissions, "full seed skipped" |
| 7 | When storefront is Ready, create the **admin** production deployment | Ready |
| 8 | Smoke tests (§7) | All pass; pre-launch still OFF |

Steps 3 → 7 should run back-to-back: between #7's migration and the storefront going live, the old banner (old wording) collects consent under the new version.

Alternative without a production URL: skip 2–4; the storefront build (step 6) applies the migrations before its deployment goes live; deploy admin only after the storefront is Ready. Backups in §4 are still required.

## 6. Rollback

- **Application:** Vercel → each project → Deployments → the recorded deployment (`dpl_4WPnsKdSMZ7ZJZt4qtkf85uKoHge` storefront, `dpl_68KYgHSS9CneothLTrqQbzywWCEq` admin) → *Instant Rollback*. Roll back admin first if both are rolled back. Keep the schema (compatible, see §2).
- **Customer data is preserved:** registrations, rewards, submissions and consent choices stay in their tables; restoring code never touches them.
- **Behaviour while rolled back:** pre-launch pages disappear; old code ignores activated launch coupons' first-order / approved-PIN / pre-launch-OFF rules (ownership via `requiresGrant` is still enforced) — do not activate rewards before the release is confirmed. Consent stays at the new version with the old banner wording; before re-releasing after a long rollback, raise the consent version again in Settings.
- **Schema rollback:** only if the migration itself fails half-way or corrupts data. A failed migration is marked failed in `_prisma_migrations`; fix forward, or `prisma migrate resolve --rolled-back <name>` after manually undoing its partial objects. Restoring the §4 branch/dump is the last resort and **loses every write made after the snapshot** — needs explicit approval and a maintenance window.

## 7. Hosted smoke tests (after an approved deployment)

Storefront (desktop + 390 px phone):
- [ ] Home, category, product, search load; prices/stock as before; no layout overflow.
- [ ] New/incognito visitor: banner appears with campaign wording; "Essential only" → no `20m_attr`, no `20m_vid`.
- [ ] Old visitor (consent given before release): banner re-asks as a fresh question; any old `20m_attr` is gone.
- [ ] Open `/?utm_source=qa&utm_campaign=release-smoke`, Allow analytics → `20m_attr` holds `qa / release-smoke`; plain later visit keeps it; Privacy choices → Essential only → removed immediately.
- [ ] Browser with GPC (e.g. Brave/Firefox setting): no banner, no `20m_attr`.
- [ ] `/privacy` shows campaign-attribution paragraph and Dec 2026 date.
- [ ] `/prelaunch` with pre-launch OFF redirects to `/cart`; `POST /api/prelaunch/register` answers 409 `PRELAUNCH_CLOSED`.
- [ ] Phone sign-in: paste `+91 98765 43210` → `9876543210`; 11th digit ignored; real OTP on `20mart-xi.vercel.app` succeeds.
- [ ] Existing COD checkout of a test product still works (place & cancel).

Admin:
- [ ] Login/logout; Super Admin sees Settings; Admin read-only on Pre-launch/Analytics, editable Launch rewards; Marketing/Content get "no access" to Settings.
- [ ] Settings → Pre-launch shows OFF (same as Delivery page); Change history loads.
- [ ] Launch rewards / Analytics & privacy show "Version N"; open in two tabs, save in one, save in the other → conflict message; values not overwritten. Restore originals.
- [ ] Analytics → Pre-launch demand loads (empty); Source/Campaign filters list values once analytics sessions exist.

Security:
- [ ] Unauthenticated `GET /api/admin/settings/prelaunch_target` → 401; Marketing → 403; cross-origin `PUT` → 403.
- [ ] `POST /api/payments/razorpay/webhook` with a bad signature → 401 (Razorpay is not configured in production: every webhook is rejected).
- [ ] `GET /api/health` returns only status/time/database; detailed report only with the secret header; detailed `config` has no errors and no `PRELAUNCH_PHONE_HASH_SECRET` warning (storefront **and** admin).
- [ ] (When pre-launch is enabled in a later step) OTP: repeated requests are throttled by Firebase; register endpoint 429 after 5/min.

Data (Neon SQL editor):
- [ ] P1 identical to pre-release; `prelaunchMode` false; 0 `PrelaunchRegistration` rows; `consentVersion` raised once.

## 8. Decisions required before release (see the audit report)

1. ✅ `PRELAUNCH_PHONE_HASH_SECRET` set in both projects (2026-12-02).
2. Firebase abuse posture: ✅ `localhost` removed from the production Firebase project's authorised domains (2026-12-02; now `mart-9e79a.firebaseapp.com`, `mart-9e79a.web.app`, `20mart-xi.vercel.app`). Consequence: phone OTP (including the test number) no longer works on a local dev server — test it on the deployed domain or in a separate dev Firebase project. Still open: Fraud Defense (reCAPTCHA) enforcement is OFF; acceptable while pre-launch mode is OFF, revisit before announcing the campaign.
3. No staging environment (Preview builds have no database): accept production-with-feature-OFF as the first hosted test, or approve a Neon branch + Preview env.
4. Release window and operator for §4–§5 (backup branch creation and migration are production actions).
