# Release plan — Pre-launch registration, rewards, analytics and consent

Status: **prepared, awaiting approval.** Nothing has been pushed, merged, migrated or deployed.
Audit date: 2026-12-02 · Read-only production pre-flight: 2026-12-02 23:04 IST.

| | |
|---|---|
| Release branch | `feat/prelaunch-registration` @ `bb743a2` (application code final at `6e6605f`; `bb743a2` and later commits are documentation only) — fast-forward of `origin/main` @ `eb65752`, 18 commits ahead (one more once this runbook update is committed) |
| Production today | `eb65752` — storefront `dpl_4WPnsKdSMZ7ZJZt4qtkf85uKoHge` (`20mart-xi.vercel.app`), admin `dpl_68KYgHSS9CneothLTrqQbzywWCEq` (`20mart-admin.vercel.app`), both READY, 2026-11-28 |
| Production data (pre-flight) | 6 orders, 6 payments (order total ₹1,200.00), 5 users, 2 coupons, 5 coupon grants, 77 products, 1 admin, 282 analytics events, 40 analytics sessions |
| Migrations | 9 applied in production (checksums match the committed files); **exactly 7 pending** (all on this branch): see §2 |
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
- Production pre-flight (read-only, 2026-12-02): 9 applied, 0 failed, 0 rolled back, latest `20261128150000_user_deleted_at`; the 7 above are exactly the pending set, in this order; no pre-launch tables, columns, enum values or permissions exist yet; the `AnalyticsSettings` row exists (`consentVersion` 1). Destructive-SQL scan of the 7: no DROP TABLE/COLUMN, DELETE, TRUNCATE, RENAME or type change.

**Windows checkout checksum mismatch.** In the operator's Windows working copy (`core.autocrlf=true`, no `.gitattributes`), the already-applied `20261121174444_analytics_product_daily/migration.sql` has CRLF line endings, so its SHA-256 differs from the checksum production recorded (production and the committed blob are LF and match). Running `prisma migrate deploy` / `migrate status` from that checkout would report the migration as modified after it was applied. The 7 pending files are LF in the working copy, but a Windows checkout cannot be relied on to stay that way. **Do not run production migrations from a Windows checkout** — use the build-hook path in §5 (a clean Linux clone on Vercel).

**Old code on the new schema (rollback safety):** `eb65752` ignores the new columns/tables; it reads `AnalyticsEvent` via Prisma only as `select: { occurredAt }` (raw SQL elsewhere), so the new enum values cannot break it. `sync-rbac` never deletes the new permissions.

**New admin code on the old schema:** fails (it reads the new tables/columns). Therefore the database must be migrated **before** the admin deployment goes live.

## 3. Pre-requisites (operator, before release day)

1. ✅ `PRELAUNCH_PHONE_HASH_SECRET` added to **both** Vercel projects (Production, Sensitive) on 2026-12-02. It must be ≥ 32 characters (shorter values fail the server's environment check and break every request) and different from `AUTH_SECRET`; the detailed health report flags a missing or reused value. Never change it afterwards without moving the old value to `PRELAUNCH_PHONE_HASH_SECRET_PREVIOUS`.
2. Vercel Production env: `RUN_PRODUCTION_SEED`, `INITIAL_ADMIN_*`, `SKIP_BUILD_MIGRATIONS` absent (verified absent 2026-12-02).
3. Production **direct (unpooled)** Neon URL in a git-ignored file for the operator only (e.g. `packages/database/.env.release.local`), used **only for read-only checks** (pre-/post-flight queries with `PGOPTIONS='-c default_transaction_read_only=on'`). Never commit or print it.
4. Note: Git auto-deploy is **disabled** on both Vercel projects (`createDeployments: disabled`). Pushing `main` does not deploy; deployments are created manually (dashboard → Deployments → *Create Deployment* from `main`, or Vercel CLI).
5. **The storefront production build migrates the production database.** `apps/20mart` builds with `scripts/vercel-migrate.mjs`, which on `VERCEL_ENV=production` runs `prisma migrate deploy` (unless `SKIP_BUILD_MIGRATIONS=1`) and `sync-rbac` against the production database **before** the new deployment goes live. Creating a storefront production deployment from `main` @ this branch is therefore a production migration: it must be **explicitly authorized as such** by the owner, not treated as a routine redeploy. (The admin build does not migrate.)

## 4. Backup and verification (immediately before migrating)

> **Owner decision (2026-12-02): the production backup in steps 1–3 is intentionally skipped** — the owner considers the current production data (6 orders, 6 payments, 5 users, 2 coupons, 5 coupon grants) disposable. Consequence: the only recovery point is Neon's point-in-time restore, which on the free plan covers **6 hours**; anything older cannot be restored, and the previous backup branch `pre-ui-modernization-20261126` expires 2026-12-03. Steps 1–3 stay documented so the decision can be revisited; step 4 (read-only pre-flight queries) is still required.

1. **Neon branch snapshot** *(skipped by owner decision)***:** Console → `20mart-prod` → Branches → *Create branch* from `main` at "now", name `pre-prelaunch-YYYYMMDD`, expiry ≥ 14 days. (The free plan keeps only **6 h** of point-in-time history; the old `pre-ui-modernization-20261126` branch expires 2026-12-03.)
2. **Logical dump** *(skipped by owner decision)***:** `DATABASE_URL=<direct url> node scripts/db/backup.mjs --out ./backups` → `.dump` + `.json` manifest (SHA-256, per-table row counts, applied migrations). Local `pg_dump` must be v18 (Neon is PG 18).
3. **Verify the dump** *(skipped by owner decision)* (local only, never production): `node --env-file=packages/database/.env scripts/db/restore-verify.mjs --file backups/<file>.dump --target twentymart_restore_check` → checksum, row counts and migration list match; scratch DB dropped.
4. **Pre-flight queries** (Neon SQL editor or read-only psql session); save the output. Baseline recorded 2026-12-02 23:04 IST: orders 6, payments 6, users 5, coupons 2, coupon grants 5, products 77, order total 120000 paise; P2 failed 0, newest `20261128150000_user_deleted_at`; P3 one row, `consentVersion` 1. Re-run immediately before the release; any difference must be explained before continuing.
   ```sql
   -- P1 fingerprint
   SELECT (SELECT count(*) FROM "Order") orders, (SELECT count(*) FROM "Payment") payments,
          (SELECT count(*) FROM "User") users, (SELECT count(*) FROM "Coupon") coupons,
          (SELECT count(*) FROM "CouponGrant") coupon_grants,
          (SELECT count(*) FROM "Product") products, (SELECT coalesce(sum("totalPaise"),0) FROM "Order") order_total;
   -- P2 migration state: 0 failed; newest applied is from main
   SELECT count(*) FILTER (WHERE finished_at IS NULL AND rolled_back_at IS NULL) failed, max(migration_name) newest FROM "_prisma_migrations";
   -- P3 the consent-version row exists
   SELECT id, "consentVersion" FROM "AnalyticsSettings";
   ```

## 5. Release sequence

**Recommended path: migrations run by the storefront production build** (clean Linux clone on Vercel, LF files, checksums identical to production — avoids the Windows checksum mismatch in §2). Each step needs the owner's explicit go-ahead; step 3 is the production migration.

| # | Action | Expected |
|---|---|---|
| 1 | Re-run §4 step 4 pre-flight (read-only) and compare with the recorded baseline | P1–P3 unchanged or explained; P3 returns one row |
| 2 | `git checkout main && git merge --ff-only feat/prelaunch-registration && git push origin main` | `main` = release branch HEAD (no deployment starts: git auto-deploy disabled) |
| 3 | **Production migration — authorized by the owner as such.** Create the **storefront** production deployment from `main` | Build log: `[vercel-migrate] pnpm --filter @20mart/database db:deploy` applying the 7 migrations of §2 → "All migrations have been successfully applied."; `sync-rbac` adds the 5 `prelaunch.*` permissions; "full seed skipped"; deployment Ready. If the build fails, see §6 before retrying |
| 4 | Post-migration checks (read-only): P1 identical to step 1; P2 failed 0, newest `20261204090000_consent_version_attribution`; P3 `consentVersion` = previous + 1; `SELECT "prelaunchMode" FROM "StoreSettings"` = false | All as stated |
| 5 | Only after the storefront is **Ready**: create the **admin** production deployment from `main` | Ready (the admin build does not migrate; it needs the migrated schema — never deploy admin first) |
| 6 | Smoke tests (§7) | All pass; pre-launch still OFF |

Between the start of the storefront build (migration applied) and the new storefront going live (a few minutes), the old storefront and the old admin keep serving on the migrated schema — compatible (see §2). During that window the old banner (old wording) can record consent under the raised version.

**Alternative (not recommended): operator-run migration** with the direct URL *before* step 2 — `prisma migrate status` (expect exactly the 7 pending) then `prisma migrate deploy` — only from a clean **LF** clone on Linux/macOS (or a clone made with `git -c core.autocrlf=false clone …`), never from the Windows working copy (§2). The storefront build then reports "No pending migrations". Run migration → storefront → admin back-to-back.

## 6. Rollback

- **Application:** Vercel → each project → Deployments → the recorded deployment (`dpl_4WPnsKdSMZ7ZJZt4qtkf85uKoHge` storefront, `dpl_68KYgHSS9CneothLTrqQbzywWCEq` admin) → *Instant Rollback*. Roll back admin first if both are rolled back. Keep the schema (compatible, see §2).
- **Customer data is preserved:** registrations, rewards, submissions and consent choices stay in their tables; restoring code never touches them.
- **Behaviour while rolled back:** pre-launch pages disappear; old code ignores activated launch coupons' first-order / approved-PIN / pre-launch-OFF rules (ownership via `requiresGrant` is still enforced) — do not activate rewards before the release is confirmed. Consent stays at the new version with the old banner wording; before re-releasing after a long rollback, raise the consent version again in Settings.
- **Failed storefront build during migration:** the previous deployments keep serving (a failed build never goes live). Check the build log and `_prisma_migrations` (read-only) before any retry: applied migrations stay applied, a failed one is marked failed and blocks further `migrate deploy` until resolved. Do not create another production deployment until the cause is understood.
- **Schema rollback:** only if the migration itself fails half-way or corrupts data. A failed migration is marked failed in `_prisma_migrations`; fix forward, or `prisma migrate resolve --rolled-back <name>` after manually undoing its partial objects (owner approval required). Because the §4 backup was skipped by owner decision, the only restore option is Neon point-in-time restore within **6 hours** of the migration; it **loses every write made after the restore point** and needs explicit approval and a maintenance window.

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
3. ✅ No staging environment — owner decision (2026-12-02): production with pre-launch mode OFF is the first hosted test.
4. ✅ Production backup skipped — owner decision (2026-12-02), see §4; recovery limited to Neon 6-hour point-in-time restore.
5. Open: release window, and explicit authorization of the storefront production deployment **as the production migration** (§3 item 5, §5 step 3), then of the admin deployment.
6. Open: `PRELAUNCH_PHONE_HASH_SECRET` value cannot be read back from Vercel (Sensitive). Same value in both projects and difference from `AUTH_SECRET` are verifiable only in the owner's local copy (passed); after deployment the detailed health report confirms "set and different from `AUTH_SECRET`" per app, not equality between the two projects.
