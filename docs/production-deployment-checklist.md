# Production Deployment Checklist â€” RT METALCOATING / RT HOME DECOR

Status: **planning only â€” nothing in this document has been executed.**
No migration, environment change, bucket change or deployment has been applied to
production. Every step below requires explicit approval before it is run.

Last reviewed: 2026-12-03 (branch `perf/verified-optimization`, Next.js 16.4.6, React 19.2.9, Netlify plugin `@netlify/plugin-nextjs`).

---

## 0. Pre-flight

- [ ] Confirm the release branch and the exact commit being deployed.
- [ ] Confirm no uncommitted working-tree changes are needed at deploy time
      (`git status --porcelain` must be reviewed; do **not** use `git add .`).
- [ ] Take a full database backup (see Â§7) **before** running any migration.
- [ ] Confirm a rollback path: previous deployment identifier + previous schema
      snapshot are both recoverable.
- [ ] Confirm `npm run typecheck`, `npm run lint` and `npm run build` pass on the
      release commit in CI.

---

## 1. Production environment variables

Set these in the hosting provider's environment configuration (do **not** commit
`.env` files). Names below are the exact identifiers read by the code.

| Variable | Required | Notes |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Yes | Production Supabase project URL (`rbucefvtkiohmaugvkyz`). Read by `lib/supabase/server.ts`, `lib/supabase/client.ts`, `next.config.js`. |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Yes | Publishable/anon key for the production project. `createSupabaseServerClient()` throws on start-up if it is missing. |
| `NEXT_PUBLIC_SITE_URL` | Yes | Canonical production origin, e.g. `https://www.example.com`. Used by `lib/site-url.ts` for canonical URLs, sitemap and robots. |
| `SITE_URL` | Fallback | Used by `lib/site-url.ts` when `NEXT_PUBLIC_SITE_URL` is absent. |
| `VERCEL_URL` / `VERCEL_PROJECT_PRODUCTION_URL` | Fallback | Auto-provided on Vercel; used by `lib/site-url.ts` when the explicit site URL is not set. |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes | Server-only key for admin operations. Read by `lib/supabase/service.ts`. **Must be Netlify-only; never commit to repo.** |
| `REVIEW_RATE_LIMIT_SECRET` | Yes | HMAC-SHA256 secret for review rate limiting. Read by `lib/review/rate-limit.ts`. **Must be Netlify-only; never commit to repo.** |
| `REVIEW_SUBMISSIONS_ENABLED` | Conditional | When `"true"`: review submission API is active. When `"false"`: submissions return 503. |

Explicitly **not** required: none.

**Verification after the variables are set**

- [ ] `GET /` returns 200 and the canonical/OG URLs use the production origin.
- [ ] `GET /sitemap.xml` and `/robots.txt` use the production origin.
- [ ] `/_next/image?url=<absolute Supabase storage URL>` returns an image, not
      a 400/500 (see Â§5).

---

## 2. Database migrations

Migrations live in `supabase/migrations/` and must be applied in filename order.
Use `supabase db push` (linked project) or `psql -f <file>` in order.

Newer files (not yet recorded as applied in production â€” verify with
`supabase migration list` before running):

| Order | File | Purpose |
|---|---|---|
| 1 | `20261112000000_create_product_variants.sql` | Creates `product_options`, `product_option_values`, `product_variants`, `product_variant_options`, `product_variant_images`; enables RLS; creates public-select and admin-only policies. |
| 2 | `20261112000001_add_inquiry_variant_reference.sql` | Adds `inquiries.variant_id`, `variant_name_snapshot`, `variant_sku_snapshot`. |
| 3 | `20261113000000_add_product_pinning.sql` | Adds product pinning columns. |
| 4 | `20261113000001_add_product_archive.sql` | Adds product archive columns. |

Already-applied history that must exist before the above: the foundation,
profiles/`is_admin`, catalog RLS, storage, inquiries, wishlist, category
hierarchy, before/after, service categories and metal-finishes migrations
(`20260824â€¦` â†’ `20261110â€¦`).

**Order matters:** `20261112000001` adds inquiry columns that the API route
writes to. Applying it before `20261112000000` leaves the variant tables missing
and the enquiry route will fail with a 400 ("Referenced finish not found").

- [ ] `supabase migration list` shows the pending files.
- [ ] Apply migrations one at a time, checking the output of each.
- [ ] After applying, confirm the new tables exist and are RLS-enabled:
      `select relname, relrowsecurity from pg_class where relname like 'product_variant%' or relname like 'product_option%';`
- [ ] Confirm the inquiry columns exist:
      `select column_name from information_schema.columns where table_name='inquiries' and column_name like 'variant%';`

---

## 3. Storage bucket

- [ ] Bucket `catalog-images` exists, is **public** and has the same limits as
      staging: file size limit `5242880` (5 MB) and allowed MIME types
      `image/jpeg`, `image/png`, `image/webp`, `image/gif`
      (see `supabase/migrations/20260827000005_cms_fields_and_storage.sql`).
- [ ] The bucket is **not** shared between staging and production â€” a
      production bucket is required so staging uploads cannot leak into the
      live catalogue.
- [ ] Existing catalogue images are copied into the production bucket (see Â§7)
      and their `products.image`, `product_images.image_url` and
      `product_variant_images.image_url` rows are rewritten to the production
      storage URLs.
- [ ] Product variant images for the seeded finishes (for example the Ashok
      Stambh finishes) exist in the production bucket with the same three
      images per finish.

---

## 4. Row Level Security

The variant migration ships its own policies; verify each category explicitly.

- [ ] `public.is_admin()` exists and returns the expected result for the admin
      account used by the CMS.
- [ ] Public read policies exist on: `product_options`,
      `product_option_values`, `product_variants`, `product_variant_options`,
      `product_variant_images`.
- [ ] Admin insert/update/delete policies exist on the same five tables and
      are gated by `public.is_admin()`.
- [ ] Storage policies on `storage.objects` for `catalog-images`:
      - `Public Read Catalog Images` â€” `SELECT TO public`
      - `Admin Upload / Update / Delete Catalog Images` â€” `TO authenticated`
        with `public.is_admin()`
- [ ] Spot-check that an anonymous session **cannot** write to the variant
      tables, and that an admin session can.

---

## 5. Public image host configuration

`next.config.js` derives the allowed remote image host from
`NEXT_PUBLIC_SUPABASE_URL`:

```js
...(supabaseImageHost
  ? [{ protocol: 'https', hostname: supabaseImageHost, pathname: '/storage/v1/object/**' }]
  : []),
```

Consequences and checks:

- [ ] `NEXT_PUBLIC_SUPABASE_URL` **must** be set at build time, otherwise the
      production Supabase host is not added to `remotePatterns` and every
      catalogue image fails with
      `Invalid src prop ... hostname is not configured under images in next.config.js`.
- [ ] The image host is derived automatically, so no manual hostname edit is
      needed when the production project differs from staging.
- [ ] Existing allowances are preserved: `images.unsplash.com`,
      `images.pexels.com`, `thumb.wikimedia.org`, `upload.wikimedia.org`.
- [ ] After deploying, request one catalogue image through the optimiser and
      confirm HTTP 200 with an `image/webp` content type (the config uses
      `formats: ['image/webp']` and `minimumCacheTTL: 31536000`).
- [ ] Confirm `public/images/placeholder.png` is present in the deployed build
      (the fallback used when a product has no valid image).

---

## 6. Application-level release checks

Run against the deployed production URL.

- [ ] `/home-decor`, `/home-decor/category/sculptures-figurines` and a product
      detail page render with **zero console errors**.
- [ ] Every `<Image>` has an explicit size or `fill` (the missing-width error
      crashes the page in production exactly as it did in staging).
- [ ] Finish chips render as labelled chips and selecting a finish swaps the
      card image and the enquiry pre-fill (product id, variant id, finish, SKU).
- [ ] "Enquire Now" lands on the enquiry form with the message pre-filled.
- [ ] Submitting the enquiry form stores the row with `product_id` and
      `variant_id` populated, and the finish/SKU snapshots are set.
- [ ] Admin â†’ Products shows the finish editor and saves a finish successfully.
- [ ] Admin â†’ Inquiries shows the finish name/SKU for a new enquiry.

---

## 7. Backup and rollback

- [ ] **Pre-migration backup**: `supabase db dump` (or a managed point-in-time
      recovery snapshot) taken immediately before Â§2 is run, and stored
      off-site.
- [ ] **Storage backup**: copy the `catalog-images` bucket contents (for
      example with the Supabase CLI storage export) before any bulk copy or
      re-pointing of image URLs.
- [ ] **Catalog export**: `COPY (select * from products) TO ...` and the same
      for `product_images`, `product_variants`, `product_variant_images` and
      `inquiries`, so catalogue and enquiry data can be restored independently
      of the schema.
- [ ] Rollback plan for a failed migration: restore the dump, redeploy the
      previous build identifier, and confirm `/home-decor` renders again.
- [ ] Rollback plan for a failed image re-point: keep the previous
      `image_url` values in the export so rows can be restored without
      re-uploading files.
- [ ] Verify the backup can actually be restored (a backup that has never been
      restored is not a backup).
- [ ] **Backward-compatible deployment**: deploy the current application version
      before applying rating-normalization migrations. Confirm home-decor pages
      render without errors after deployment and before migration.

---

## 8. Post-migration validation

- [ ] Confirm `products.rating` and `products.review_count` reflect the expected
      state after review migrations execute.
- [ ] Verify Row Level Security policies are intact on all migrated tables:
      `product_variants`, `product_variant_images`, `product_options`,
      `product_option_values`, `inquiries`.
- [ ] Run `select count(*), avg(rating) from products` and compare against
      baseline pre-deployment values.
- [ ] Confirm no admin-only tables are unexpectedly public.

---

## 9. Review feature flags and Supabase project isolation

- [ ] **Production Supabase project**: `rbucefvtkiohmaugvkyz` â€” used by the live
      deployment. All production review data (submissions, photos, rate limits)
      is stored here.
- [ ] **Preview Supabase project**: `czasrgysksyztemsxdbu` â€” used by preview
      deployments only. Preview deployments must never write to the production
      project.
- [ ] `REVIEW_SUBMISSIONS_ENABLED` must be set to `"true"` only on the target
      project. Set `"false"` on preview projects to prevent accidental
      production data modification during preview builds.
- [ ] Preview deployments that auto-publish must not propagate review data to
      the production project.

---
## 9. Review feature flags and Supabase project isolation

- [ ] **Production Supabase project**: `rbucefvtkiohmaugvkyz` - used by the live deployment. All production review data (submissions, photos, rate limits) is stored here.
- [ ] **Preview Supabase project**: `czasrgysksyztemsxdbu` - used by Deploy Previews only. Preview deployments must never write to the production project.
- [ ] **Both review flags remain `"false"` in production** during pre-release preparation and until post-migration verification plus owner authorization.
- [ ] `NEXT_PUBLIC_ENABLE_REVIEW_UI` may be `"true"` only in controlled private QA/preview acceptance testing.
- [ ] `REVIEW_SUBMISSIONS_ENABLED` may be `"true"` only in controlled private QA/preview acceptance testing. Do not enable production submissions before deployment and migration verification.

---

## 10. Review feature-flag matrix

| Flag | Supported | Production (pre-release) | Deploy Preview / QA | Notes |
|---|---|---|---|---|
| `NEXT_PUBLIC_ENABLE_REVIEW_UI` | Yes | `"false"` | `"true"` only for controlled private acceptance | Read by `lib/review/ui-feature.ts`; controls UI visibility. |
| `REVIEW_SUBMISSIONS_ENABLED` | Yes | `"false"` | `"true"` only for controlled private acceptance | Read by `lib/review/handlers.ts`; controls submission API. |

No other review feature-flag environment variable is supported by application code. Rate limiting is controlled by server configuration and database functions/migrations; do not add unsupported review flag variables.

---

## 11. Migration inventory

- [ ] Total migration files in `supabase/migrations/`: **28** (verified by direct inventory).
- [ ] Review migrations (exact execution order):
  1. `20261124000000_create_product_reviews.sql` - creates `product_reviews` table, RLS, and review-related schema.
  2. `20261124000001_create_review_photos_bucket.sql` - creates private `review-photos` bucket and storage policies.
  3. `20261124000002_add_review_rate_limits.sql` - creates `review_rate_limits` table/functions for rate limiting.
  4. `20261124000003_add_review_submission_rpc.sql` - creates `review_submission_keys` and `submit_product_review` RPC.
  5. `20261127000000_add_admin_review_stats.sql` - adds admin review stats functions/columns.
  6. `20261127000001_harden_admin_reviews.sql` - hardens admin review RLS/policies.
- [ ] **Six review migrations must execute in the order listed above** after application deployment that is compatible with review flags disabled.
- [ ] Verify all 28 migrations against `supabase migration list` / migration history before any production release decision. Do not assume unapplied.

---

## 12. Private review-photos bucket

- [ ] Bucket `review-photos` exists and is **private** - not publicly accessible. Access via signed URLs generated through server-side Supabase service configuration.
- [ ] Bucket name is consistently `review-photos` in storage configuration, policies, and application code.
- [ ] Bucket has server-side storage policies/RLS aligned to admin access and review submission flow as defined by migrations.
- [ ] **Application upload limits**: 3 photos per review; max 3 MB per image after processing; allowed MIME types `image/jpeg`, `image/png`, `image/webp` (enforced by application).
- [ ] **Database/storage-bucket limits**: verify bucket file size limit and allowed MIME types in Supabase storage configuration match or are stricter than application limits. Do not assume identical values without verification.

---

## 13. Release sequence and preview retirement

- [ ] **Release sequence (when migrations are required):** keep both production review flags `"false"` -> deploy compatible application -> verify migration history read-only -> apply missing review migrations in exact order -> run post-migration DB/security validation -> obtain owner authorization -> enable review flags only as explicitly authorized.
- [ ] Before deploying a new preview, verify no older enabled preview deployments are writing to the production Supabase project (`rbucefvtkiohmaugvkyz`).
- [ ] Use `netlify deployments list` (or dashboard) to identify active preview deployments.
- [ ] For each older enabled preview deployment: confirm its Supabase project reference is set to the preview project (`czasrgysksyztemsxdbu`), not production.
- [ ] Retire older enabled preview deployments via the Netlify dashboard **only after** the new preview is verified and feature flags are correctly set.
- [ ] Never retire a preview deployment without first isolating its Supabase project reference.

---

## 14. Sign-off

- [ ] Approved by: ______________________  Date: ____________
- [ ] Migrations applied by: ___________  Date: ____________
- [ ] Deployment executed by: __________  Date: ____________
- [ ] Post-deploy smoke test completed by: __________  Date: ____________

**Nothing in this checklist has been executed. Do not run any step without
explicit approval.**
