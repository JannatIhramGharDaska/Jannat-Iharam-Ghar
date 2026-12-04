# JIG storefront production release

Release scope is admin Web Push, GA4 ecommerce, Meta browser Pixel, consent preferences, and the Google and Meta PageView fixes. Conversions API stays disabled. Production changes need separate approval. This plan targets one approved production publication.

## Candidate and scope

The candidate starts from `807e4d1af8d672dbbd144617f8763627da1b2261`. Overlay only the reviewed feature and workflow files. The audit candidate separates tracking changes from earlier visual edits in `app/cart/page.tsx` and `components/ShopClient.tsx`. Keep the unrelated homepage changes, shop loading and reveal components, social studio, screenshots, and local operations artifacts out of this release. Keep the GA4 and Meta test verification records in the workspace.

The approved commit should be made from a clean checkout with the reviewed file manifest. Review the staged diff and use explicit file paths. Check the release SHA again against the Netlify build and the GitHub workflow checkout.

## Production rollback reference

- Netlify deploy ID `6b110c2038918a77d2859f22`
- Full Git commit `807e4d1af8d672dbbd144617f8763627da1b2261`
- Netlify status **Published & Locked**, as reported by the operator.
- [Netlify deployment details](https://app.netlify.com/projects/courageous-cuchufli-0ede60/deploys/6b110c2038918a77d2859f22)

## Audit results

- The feature-only candidate passed 24 automated tests, the production build, and the standalone TypeScript check.
- Local Netlify function packaging included the Linux Prisma runtime. Both GitHub workflows passed YAML parsing, the release runner and embedded Python passed syntax parsing, and the four pinned file digests matched.
- An isolated PostgreSQL run replayed the historical migrations, applied only the new Web Push migration, verified the ledger and zero Prisma schema drift, and preserved a pre-existing order. The PostgreSQL integration test also passed checkout stock and retry behavior, admin device authorization, durable jobs, and recovery using a mocked push destination.
- A production-mode Chrome session tested the storefront at 320, 390, and 1366 pixels. It covered consent and vendor gating, attribution, cart and checkout, synthetic COD purchase, retry and reload deduplication, admin access, and exclusion of admin pages from tracking. The test intercepted requests to the analytics vendors.
- Known test IDs, the Meta test code and temporary tunnel URLs were absent from the candidate application source and compiled client and server artifacts. The prior GA4 Realtime test confirmed ingestion. Order-level DebugView verification remains open. A physical iPhone already received an isolated admin test push. Confirm automatic delivery to the locked device and the order link after release on an authorized real order.
- Purchase measures successful order placement, including COD, while payment stays separately recorded on the order. Analytics Purchase totals should not be used to reconcile collected revenue.
- Production schema and runtime grants, hosted GitHub backup and restore, Netlify runtime and plan headroom, and production tracking destinations remain release gates.

## Production configuration

| Variable | Production value or scope |
| --- | --- |
| `NEXT_PUBLIC_GA4_MEASUREMENT_ID` | `G-SF4VKKHSBM` in Production / Builds. Confirm PKR, Pakistan reporting time, and overlapping Enhanced Measurement features disabled. Set before the production build. |
| `NEXT_PUBLIC_META_PIXEL_ID` | `999562866105394` in Production / Builds. Use the existing browser loader. Set before the production build. |
| `NEXT_PUBLIC_JIG_TRACKING_ORIGIN` | `https://jannatihramghar.com` in Production / Builds. |
| `NEXT_PUBLIC_META_CATALOG_ID_MODE` | `product` in Production for standard browser Pixel tracking. Commerce Manager has two WhatsApp Product Catalogs and no dedicated website catalog. Catalog matching is deferred until a website catalog is created. Before enabling matching, compare its item IDs with the storefront product IDs emitted by the Pixel. |
| `WEB_PUSH_VAPID_PUBLIC_KEY` | Public half of the stable production pair in Production / Functions. |
| `WEB_PUSH_VAPID_PRIVATE_KEY` | Private half of the same pair in Production / Functions. Mark Contains secret values. |
| `WEB_PUSH_VAPID_SUBJECT` | `mailto:jannatihramghar@gmail.com` in Production / Functions. This matches the storefront footer contact. |
| `META_CAPI_ACCESS_TOKEN`, `META_CAPI_GRAPH_VERSION`, `META_CAPI_TEST_EVENT_CODE` | Unset in Production, including any inherited team or all-context values. |

Keep the current production database and admin credentials. Confirm a supported Netlify Node runtime of at least 20 before building. The production VAPID pair is sealed under the Windows account in `%LOCALAPPDATA%\JIG\ReleaseSecrets\production-web-push-v1.dpapi`. Its public key SHA-256 fingerprint is `fc0e6f520a9ba8c6d4aa3999aef1b4239289452b2dddf3687398ac041a7c45ec`. Local DPAPI verification recovered the existing pair, confirmed that the P-256 private key derives the stored public key, and matched the recorded fingerprint. After approval, transfer the pair to the approved secret vault and Netlify without printing the private key. Keep a recoverable vault copy. Existing device subscriptions require the same pair across releases.

## Neon preflight targets

- Project **Jannat ihram ghar** (`hidden-voice-19564414`). The operator confirmed the `production` branch and `neondb` in Neon Console.
- Local `DIRECT_URL` matches the recorded direct production host `ep-summer-heart-az297ryl.c-3.ap-southeast-1.aws.neon.tech` and database `neondb`. Local `DATABASE_URL` matches the corresponding pooled endpoint and database. This comparison did not connect to production or verify the hosted GitHub secret.
- The operator confirmed the existing recovery branch `production-backup-before-commerce` with expiry **Never**. Preserve the branch and its backup. The recorded database name `commerce_restore_verify` is pending confirmation in current Neon configuration. The hosted restore target must be separate from production and pass the read-only empty-schema check before any restore rehearsal. If the recorded database contains the existing backup, preserve it and use a separately approved empty target.

## Backup and migration sequence

The current [read-only preflight](../.github/workflows/production-commerce-preflight.yml) and [guarded database release](../.github/workflows/production-commerce.yml) target `20261204000000_admin_web_push`. The earlier commerce runbooks describe the prior release. The updated workflow preserves its exact-SHA receipt, encrypted dump, separate restore rehearsal, and independent migration approval. It verifies the existing variant guard.

1. After approval, document the current Netlify deployment and known-good SHA, the exact release SHA, and the verified direct production Neon endpoint and database. Confirm the recovery target is separate and empty. Lock Netlify publishing before putting the approved commit on the build branch. Configure the approved production values and prepare one unpublished Ready build of that SHA. Its build log must contain no migration or seed step.
2. Schedule the write pause. Stop checkout, admin writes and other writers, including old deploy URLs that can still reach production. Run the read-only preflight from the exact SHA. Require the pre-Web Push schema, all historical migration checksums, and only the new migration pending. Record the recent-order and stock verification scope, available Neon restore window, and rollback owner. If approved, create a restricted pre-change Neon recovery branch.
3. Require the protected GitHub backup step to produce an encrypted dump and verify a restore to the separate recovery database. Record the run ID, archive digest and restore result. Keep writes paused through the migration gate. The workflow rejects changes since backup, active writers, incompatible history, and unexpected locks.
4. Separately approve migration in the same verified run. Apply only `20261204000000_admin_web_push`. Verify the migration ledger, schema diff, existing variant guard, and runtime-role privileges on the new tables. A failed or partial apply is a hold. Check the actual catalog and Prisma ledger before any retry or resolution.
5. Publish the exact verified Ready deployment once. Verify storefront and admin routes, a non-mutating checkout quote, consent defaults, production tracking destinations, and the scheduled recovery function. Sign in again if the old admin session lacks the new account identifier. Enable push on the intended production admin device and send the admin test notification. Reopen writes after verification. Use the first authorized real order to observe automatic delivery.

## Rollback

For an application problem, pause writes and publish the recorded known-good Netlify deployment if it was verified compatible with current commerce data. Leave the additive push tables and existing variant guard in place. Confirm that the new scheduled function is inactive on the rollback deploy. For a database problem, preserve the current branch and restore to a separate recovery branch. Verify schema, grants, orders, stock, and any writes since backup. Authorize any endpoint cutover separately.

If disabling push while keeping the new deployment, remove its production VAPID configuration only after approval. Then verify admin settings, checkout, and the hourly recovery function. Preserve the stable keypair for reactivation.

## Resource estimate

At 720 hourly sweeps and 300 orders in 30 days, 0.5 to 2 seconds per dispatch or sweep at the default 1 GB gives an estimated 1.4 to 5.7 incremental Netlify credits. A single production publication adds 15 credits on a credit-based plan. The Free plan allowance is 300 total credits. Browser analytics sends events directly to Google and Meta. This estimate excludes existing storefront traffic, admin requests, bandwidth, retries and other team workloads. [Netlify credit rates](https://docs.netlify.com/manage/accounts-and-billing/billing/billing-for-credit-based-plans/how-credits-work/) · [Function memory and compute](https://docs.netlify.com/build/functions/usage-and-billing/)

At 0.25 CU and five minutes of activity per otherwise idle hourly wake, recovery would use about 15 CU-hours per 30 days. Normal push dispatch can reuse the checkout wake. Existing site activity and the applicable plan determine the actual headroom. Current Neon Free includes 100 CU-hours per project monthly. [Neon Free allowance](https://neon.com/blog/neon-free-plan-1-gb-per-project) · [Neon scale to zero](https://neon.com/blog/how-to-make-the-most-of-neons-free-plan)
