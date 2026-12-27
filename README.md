<div align="center">

# 🍱 CampusBite — Scheduled Campus Food Pickup

**Mobile-first scheduled food pickup platform for Lovely Professional University (LPU) — with student ordering, vendor fulfillment boards, owner admin controls, Razorpay payments, and Supabase RLS.**

[![Live Demo](https://img.shields.io/badge/Live%20App-campusbite--lpu.vercel.app-EA580C?style=for-the-badge&logo=vercel&logoColor=white)](https://campusbite-lpu.vercel.app)
[![Next.js](https://img.shields.io/badge/Next.js-16.2-000000?style=for-the-badge&logo=next.js&logoColor=white)](https://nextjs.org/)
[![React](https://img.shields.io/badge/React-19.2-20232A?style=for-the-badge&logo=react&logoColor=61DAFB)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Supabase](https://img.shields.io/badge/Supabase-Auth_%26_Postgres_RLS-3ECF8E?style=for-the-badge&logo=supabase&logoColor=white)](https://supabase.com/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4.2-38B2AC?style=for-the-badge&logo=tailwind-css&logoColor=white)](https://tailwindcss.com/)
[![Playwright](https://img.shields.io/badge/E2E-Playwright-2EAD33?style=for-the-badge&logo=playwright&logoColor=white)](https://playwright.dev/)

[Open Live App](https://campusbite-lpu.vercel.app) • [Workspaces](#-workspaces--routes) • [Architecture](#-architecture) • [Tech Stack](#-tech-stack) • [Operations Runbook](#-full-deployment--operations-runbook)

</div>

---

## ✨ Overview

**CampusBite** eliminates food-court queues at LPU by letting students browse campus stalls, reserve a time-boxed pickup window, pay online via Razorpay, receive real-time order alerts, and collect orders with a verified pickup code. It supports both a **local preview mode** and a **live commerce mode** backed by Supabase Auth (with Google + TOTP for admin), PostgreSQL Row-Level Security, Cloudflare Turnstile, Web Push notifications, and scheduled refund/expiry workers.

## 🧭 Workspaces & Routes

| Workspace | Route | Workflows |
| :--- | :--- | :--- |
| **Student Ordering** | / · /stalls/[id] · /account | Browse stalls, register/sign in, pick a pickup window, pay, track orders & refunds |
| **Vendor Portal** | /vendor | Apply as a vendor or sign in with an authorized email |
| **Vendor Workspace** | /vendor/board | Fulfill orders, verify pickup codes, manage menu/categories, inventory & weekly schedules |
| **Admin Workspace** | /admin | Review applications, manage shop access (Google + TOTP), publish storefronts, set capacity & review payment journal |

## 🏗️ Architecture

`mermaid
flowchart LR
    S[Student PWA] -->|Browse & Checkout| App[Next.js 16 App Router]
    V[Vendor Board] -->|Realtime / Polling| App
    A[Owner Admin + TOTP] -->|Protected Routes| App
    App -->|Auth, RLS & Storage| Supa[(Supabase Postgres)]
    App -->|Checkout & Webhooks| Rzp[Razorpay Payments]
    App -->|Device Alerts| Push[Web Push / VAPID]
    App -->|Bot Protection| CF[Cloudflare Turnstile]
`

## 🛠️ Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Framework** | Next.js 16.2 (App Router), React 19.2, TypeScript 5.9 |
| **Styling & UI** | Tailwind CSS v4.2, DM Sans (@fontsource-variable), Lucide React |
| **Database & Auth** | Supabase (@supabase/ssr, @supabase/supabase-js), PostgreSQL RLS, Google OAuth, TOTP MFA |
| **Payments & Security** | Razorpay Checkout & Webhooks, Cloudflare Turnstile, Web Push (web-push) |
| **Testing** | Node policy test runner + PGlite (
pm run test:policies), Playwright E2E, ESLint 10 |

## 💻 Quick Start

Requires **Node.js 22.13+**.

`sh
git clone https://github.com/aayushtyagi00/Campusbite.git
cd Campusbite
npm ci
npm run dev
`

Common checks:

`sh
npm run lint
npm run typecheck
npm run test:policies
npm run build
npm run test:e2e
`

---

## 📖 Full Deployment & Operations Runbook

<details>
<summary><strong>Click to expand complete setup, migrations, Razorpay, Turnstile, peak-time testing & incident runbook</strong></summary>

## Run locally

Requires Node.js 22.13 or newer.

```sh
npm ci
npm run dev
```

Run `npm run lint`, `npm run typecheck`, and `npm run test:policies` before opening a change. To verify a production build locally, set `CAMPUSBITE_ALLOW_LOCAL_HTTP=1` and configure the portal origins and Supabase redirect URLs for the loopback address used by `npm run start`.

| Interface | Local route | Workflows |
| --- | --- | --- |
| Public ordering website | `/` | Browse stalls, register or sign in, choose a pickup window, pay, and track orders and refunds |
| Vendor portal | `/vendor` | Apply as a vendor or sign in with an authorized email |
| Vendor workspace | `/vendor/board` | Fulfill orders and verify pickup. Owners and managers can also edit the menu and availability, review onboarding, and view earnings. |
| Admin workspace | `/admin` | Review applications, manage shop access, enable storefronts, set pickup capacity, and review orders and support |

Anyone can create a public ordering account at `/sign-in`. Vendors use Google or email and password at `/vendor/sign-in` and need an active role in their shop. The admin portal requires the owner's verified Google account and an authenticator code.

Student accounts, recovery, and order history use Supabase. Both modes list published storefronts linked to an approved application from an authenticated vendor with a verified email. Shops added directly in Access Management can save draft storefronts. To publish one, approve the vendor's application and select that existing shop when linking it. Preview mode disables checkout.

Home reviews use Supabase shared storage after applying `202611240001_public_reviews.sql`. Live and Vercel deployments require the commerce Supabase connection for reviews. Existing review files in `.data/reviews` (or `CAMPUSBITE_REVIEW_DIR`) remain visible on instances with access to that directory. A standalone preview without Supabase saves at most one review per minute to its local directory. Database-backed submissions allow six reviews per network per ten minutes and 180 site-wide per hour.

Enable email confirmation on each hosted Supabase Auth project before granting staff or vendor access. Local Auth settings are in `supabase/config.toml`. On an existing installation where automatic email confirmation was enabled, independently verify existing privileged account owners before retaining their grants. Enable TOTP enrollment and verification in the staff Auth project.

On Vercel, network rate limits use the platform’s `x-vercel-forwarded-for` header automatically. [Vercel request headers](https://vercel.com/docs/headers/request-headers)

For self-hosting, restrict origin access to your trusted ingress before setting `CAMPUSBITE_TRUSTED_PROXY_HEADER`. Leave it blank if clients can reach the app directly. Choose `cf-connecting-ip` or `x-real-ip` only if the ingress overwrites that header with the observed client address. For `x-forwarded-for`, the ingress must append its observed peer or rebuild the chain. Set `CAMPUSBITE_TRUSTED_PROXY_CIDRS` to the comma-separated ranges of additional trusted proxy hops. The app reads from the right and stops at the first address outside those ranges. An empty range list selects the rightmost address. Restart the app after changing these settings.

For an HTTPS-only site behind a TLS-terminating ingress, set `CAMPUSBITE_HTTPS_ONLY=1` so the app sends HSTS. Keep the origin listener private and have the ingress redirect HTTP to HTTPS. Direct HTTPS via `npm run start -- --tls-key /path/to/key.pem --tls-cert /path/to/cert.pem` sends HSTS on the TLS listener. Vercel serves HTTPS with HSTS on its managed ingress. Leave the flag blank for local HTTP.

Without a trusted client address, reviews still require Turnstile in live mode and use the site-wide quota. Account forms check the per-email limits before using the shared cap of 600 attempts per operation per 15 minutes. Student password sign-in can continue with a verified Turnstile challenge once that cap is reached, up to 600 additional attempts per 15 minutes. Recovery counts requests that are eligible for delivery toward its shared challenge threshold. Pickup availability allows 60 requests per minute per verified student when the address is unavailable and 1,800 per minute across unidentified guests. The directory estimates pickup times from cached opening hours and menu data. Checkout checks available windows every ten seconds and on reconnect or tab focus.

Before enabling live orders, apply the reviews migration in staging, publish a review there, and verify it from a second browser. Rehearse a Razorpay Test Mode capture and refund with the scheduled worker running, then check the payment journal. Razorpay disputes require merchant follow-up in the provider dashboard. Verify who receives dispute alerts and who handles account-deletion requests sent to the support address. Confirm the production backup can be restored to an isolated database.

Apply `202611240002_payment_retries.sql` with the matching app. Failed refund submissions back off to a maximum interval of six hours. After twelve scheduled verification attempts, an unresolved webhook stays in **Admin → Payment journal**. Check the order and payment in Razorpay, resolve the underlying problem, then choose **Retry after review**. The worker verifies the provider record again.

Apply `202611240003_payment_integrity.sql`, `202611240004_vendor_access.sql`, and `202611240005_owner_admin.sql` in filename order before deploying the matching application. Kitchen fulfillment and pickup codes require a recorded capture for the full order amount. A verified full merchant refund closes an open ticket. Staff must sign in again through their portal after the upgrade and re-enable push notifications on the devices they use. Vendors who use passwords must complete **Set or reset your password** once with the code sent to their approved email.

Live commerce and Vercel production deployments require both Turnstile keys for student signup, public reviews, vendor applicant email requests, and new recovery requests. Include the student hostname and, if it differs, the staff hostname where applicants open `/vendor` in the widget settings. These forms verify the hostname and action when a challenge is required. Preview can run with both keys blank.

Run `npm run preflight` with the target environment variables before deploying. Vercel builds run the check automatically. In live commerce or Vercel production, the check uses the commerce project's Data API to verify that `student_finish_recovery_delivery(uuid, boolean)` is callable in a read-only transaction. Apply earlier pending migrations using the project's migration history, then apply these in filename order **before** deploying the matching app:

1. `202612010001_recovery_delivery.sql` adds the `student_prepare_recovery` RPC used to stage recovery deliveries.
2. `202612010002_pickup_and_vendor_visibility.sql` updates pickup availability, stock holds, and manual shop publication.
3. `202612040001_recovery_retry_throttle.sql` updates recovery quotas and adds the `student_finish_recovery_delivery` RPC.
4. `202612040003_recovery_eligible_traffic.sql` keeps retries in mailbox cooldown from counting toward the shared recovery challenge threshold.
5. `202612040004_catalog_shop_grant.sql` grants the commerce service access to shop IDs used in the public catalog join.
6. `202612040005_eligible_push_jobs.sql` claims deliverable notifications before stale entries that still need processing.
7. `202612040006_legacy_owner_rotation.sql` removes the obsolete fixed-email constraint from legacy admin setups. The configured owner and authenticator checks continue to govern admin access.

## Production sign-in on Vercel

Set `CAMPUSBITE_MODE=live` and `CAMPUSBITE_STAFF_ORIGIN=https://campusbite-lpu.vercel.app` in the Production environment, then redeploy. Leave the student origin and student project overrides empty for this shared deployment. In Supabase Authentication → URL Configuration, set Site URL to `https://campusbite-lpu.vercel.app` and add these exact Redirect URLs:

- `https://campusbite-lpu.vercel.app/auth/student/callback`
- `https://campusbite-lpu.vercel.app`
- `https://campusbite-lpu.vercel.app/auth/staff/callback`
- `https://campusbite-lpu.vercel.app/recovery/*` (one recovery attempt ID)

In the student Auth project, install the [Confirm signup template](supabase/templates/confirm-signup.html) and the [Reset password template](supabase/templates/student-recovery.html) under **Authentication → Email Templates**. When the student app uses a different origin from Site URL, allow the exact student origin without a trailing slash for signup and its `/auth/student/callback` path for Google sign-in. The signup template builds its link from the allowed redirect origin and the token hash, so it works in another browser. Keep the numeric code in the Magic Link template for applications and staff password setup. Google Cloud's authorized redirect URI is the Supabase provider callback displayed in the Google provider settings.

### Roll out student accounts and recovery

1. Apply [student recovery](supabase/migrations/202611200004_student_recovery.sql) once in the **commerce database** used by `SUPABASE_URL`. Profile names and notification choices are saved on each student's own Supabase Auth account. Existing students can set their display name from **Account**.
2. Add the recovery redirect pattern above and install the recovery email template in the **student Auth project**. Set the email OTP expiration to one hour or less and retain the provider's rate limits. Application counters cover requests through CampusBite. Supabase also enforces its own limits for direct Auth requests.
3. Create a Cloudflare Turnstile widget for the student site hostname. Add its public key as `TURNSTILE_SITE_KEY` and its secret as `TURNSTILE_SECRET_KEY` in the deployment environment. Recovery requires a verified challenge from the twentieth delivery-eligible request in an hour for the same trusted address or across the shared quota when the address is unavailable.
4. With a test student, open **Account**, update the display name and notification choices, then reload. Order and refund alerts appear as changes arrive while **My Orders** is open. For recovery, request an email and use the link in a different browser. Repeat with a fresh email to check the code path. Both paths ask for the new password twice and return a sign-in link after success.

## Verify

### Roll out vendor onboarding to an existing deployment

1. Open the Supabase project matching the production app's `SUPABASE_URL`. Confirm a recent database backup and run this read-only check in SQL Editor.

   ```sql
   select
     to_regclass('public.vendor_applications') is not null as staff_schema,
     to_regclass('public.commerce_stalls') is not null as commerce_schema,
     exists (select 1 from pg_policies where schemaname = 'public'
       and tablename = 'vendor_access' and policyname = 'access_owner_read') as owner_team,
     to_regprocedure('public.save_vendor_storefront(uuid,integer,jsonb)') is not null as onboarding;
   ```

2. With the first three flags true and `onboarding` false, the only pending file for this feature is [the vendor onboarding migration](supabase/migrations/202611190002_vendor_onboarding.sql). If this project has been maintained through SQL Editor, run the entire file once in a new query. If the project uses CLI-managed migration history, use the linked project's normal migration workflow and check that `supabase db push --dry-run` lists just that file before running `supabase db push`. A missing prerequisite calls for checking which earlier migration was applied before continuing. Skip the onboarding SQL if the flag is already true and the earlier migration completed successfully. [Supabase migration guide](https://supabase.com/docs/guides/deployment/database-migrations)
3. Verify all four flags are true. In Storage, confirm the `vendor-onboarding` bucket is private. In the student Auth project, include `{{ .Token }}` in the Confirm signup and Magic Link email templates so both first-time and returning applicants receive a code. [Supabase email templates](https://supabase.com/docs/guides/auth/auth-email-templates)
4. Deploy the matching app commit immediately after the migration. The migration changes permissions used by the old vendor admin forms. With Vercel's Git integration, merge the feature branch into the project's configured production branch. Check that the production deployment is Ready and that `CAMPUSBITE_MODE=live`. Open `/admin/vendors` with the admin account and use `/vendor` to verify email delivery and that an applicant can save and reopen a draft. [Vercel Git deployments](https://vercel.com/docs/git)

### Roll out the vendor workspace

1. Run the read-only schema check above. On an existing project, apply any missing prerequisites in filename order. If only the owner-team and onboarding flags are false, apply [owner team access](supabase/migrations/202611190001_shop_owner_team.sql), then [vendor onboarding](supabase/migrations/202611190002_vendor_onboarding.sql).
2. Once all four flags are true, check `select to_regprocedure('public.vendor_order_feed(uuid,uuid)');`. A null result means the workspace function is missing. Apply [the vendor workspace migration](supabase/migrations/202611200001_vendor_workspace.sql) once using the project's existing migration workflow, then deploy the matching app. The migration adds shop availability and menu revisions, the public menu-photo bucket, and the order feed. Repeating the query should return the function signature.
3. Sign in at `/vendor/sign-in` with an assigned shop account. On **Order board**, enable order alerts and use **Test sound** on the stall device. **Live updates** appears after the subscription connects. **Connected · polling** means the board is fetching the current queue every ten seconds while visible. Check the `supabase_realtime` publication includes `public.vendor_orders` if the board stays in polling mode.
4. In staging, place a paid test order and check the deadline, preparation estimate, rejection reason, refund request, and student order details. Use a second test order to check acceptance through collection. Confirm staff can fulfill orders and only owners and managers can open the management pages.

### Roll out shop categories and weekly schedules

After the vendor workspace migration, apply [menu categories and weekly pickup](supabase/migrations/202611200002_menu_categories_weekly_pickup.sql) before deploying the matching app. Existing shops start with their four menu categories, regular hours and ten-minute windows. Existing orders keep their original pickup duration.

Owners and managers can create or rename a category under **Menu editor → Manage categories**. Under **Availability**, each weekday can use regular hours, custom hours or a recurring closure. Date-specific closures take precedence. Window length is measured in whole minutes from 1 to 60. Windows start at the day's opening time in IST and must finish by closing.

### Roll out pickup availability and inventory

Apply [pickup availability and inventory](supabase/migrations/202611200003_pickup_availability_inventory.sql) after the weekly schedules migration, then deploy the app. Existing menu items default to unlimited stock. In **Vendor → Menu editor**, enter the number of unsold units on hand to enable tracking. That total includes units held by unpaid checkouts.

Checkout refreshes availability every ten seconds while visible. A reservation holds overlapping window capacity and tracked units until its payment deadline. Capture deducts tracked units once. Cancellation, rejection or an expired acceptance deadline releases the paid allocation. For a payment arriving after its hold expires, the database checks the original pickup window, current inventory and preparation time. If it cannot fulfill that window, it requests a full refund through the existing refund worker.

### Local checks

```sh
npm run typecheck
npm run test:policies
npm run build
npx playwright install chromium
npm run test:e2e
```

Set `CAMPUSBITE_TEST_BROWSER` to an existing Chromium executable to use it for the browser tests.

## Configure vendor and administrator access

1. Apply all migrations in `supabase/migrations` in filename order to the staff/commerce Supabase project.
2. Copy `.env.example` to `.env.local` and set the project URL, publishable key, and server-only secret key. Set `CAMPUSBITE_STAFF_ORIGIN` to the local URL for local development or the HTTPS URL for deployment. Keep the secret key out of browser code, source control, and public environment variables.
3. In Supabase Auth, enable the Email provider and email confirmation. Configure the Magic Link template to include the password setup code via `{{ .Token }}`. Set a short code expiry and configure [custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp). For shared Auth, allow new users to sign up and disable `campusbite_before_user_created` under Authentication → Hooks so students and vendor applicants can register. Staff routes and database policies independently check active staff grants.
4. Enable TOTP enrollment and verification in Supabase Auth. The owner migration authorizes only `tyagiaayush3030@gmail.com`. Historical invitations and vendor roles cannot grant admin access.
5. Enable the [Google provider](https://supabase.com/docs/guides/auth/social-sign-in/auth-google) in Supabase. Use the Supabase Auth callback URL shown in that provider’s settings as the authorized redirect URI in Google Cloud. Add the app callback `<CAMPUSBITE_STAFF_ORIGIN>/auth/staff/callback` to Supabase Auth’s allowed redirect URLs for each environment.
6. Open `/admin/sign-in` and choose **Continue with Google** with the owner account. On first sign-in, add the setup key to an authenticator and enter its six-digit code. Subsequent sign-ins challenge the enrolled authenticator. In **Access Management**, create a shop, select it, and grant the vendor’s email **Owner**, **Manager**, or **Staff**. The vendor can use Google or **Set or reset your password** at `/vendor/sign-in`.

CampusBite has one administrator. `campusbite_private.owner_email()` defines their email and the matching `staff_admins` row enables that account. A verified Google identity and a TOTP-verified admin session are still required. To rotate the owner, have the database operator prepare a forward migration that updates `owner_email()` and inserts the replacement's lowercase email in `staff_admins` in the same transaction. Remove the outgoing owner's admin grant and registered admin sessions in that transaction. Rehearse the handoff in a disposable project and verify the incoming owner's Google and TOTP sign-in before the production change. The database operator should retain access for rollback during the handoff.

To use a dedicated public Auth project, set both `STUDENT_SUPABASE_URL` and `STUDENT_SUPABASE_PUBLISHABLE_KEY`. Student signup and vendor applicant email codes both use that project. Enable public signup there and install the public Auth templates and redirects. On the staff project, enable the `public.campusbite_before_user_created` hook to enforce invitations at staff account creation. Staff and commerce continue to use `SUPABASE_URL`.

Preflight validates the project configuration from the environment. Check hook activation in the Supabase dashboard for each project. If the staff-only hook rejects a public signup, the app records a configuration error in the server log. Before switching an existing deployment to a different Auth project, plan how to preserve public user IDs or migrate their order, application and device subscriptions. Switching the URL alone creates separate account identities.

Apply `supabase/migrations/202611190001_shop_owner_team.sql` once after the staff access migration to enable owner team management. From the workspace Onboarding page, an Owner can add, change, and revoke Staff and Manager memberships in their selected shop. The main administrator assigns Owner roles from Access Management. Creating a shop opens its grant form automatically. For an existing shop, click **Select shop** before granting access.

Owners and managers can view orders and sales for their assigned shops. Staff can view orders for their assigned shops. Both login methods require a verified email with an active grant for the requested portal. Access is evaluated on every protected request and by PostgreSQL row policies. Revoking access blocks future reads even when the person’s auth session still exists. Submitting an application creates no shop access. An explicit admin approval grants its verified applicant the Owner role. Grant changes are recorded in `vendor_access_audit`.

Before connecting live commerce, verify email delivery and role checks against your Supabase project using two different shops and two test accounts. Expired rows in the private `staff_rate_limits` table can be deleted by a scheduled database maintenance job.

## Configure live commerce in staging

### Try Razorpay on the published website

In Razorpay Dashboard, select **Test Mode** and generate a test key pair. In the Vercel project's **Settings → Environment Variables**, set `RAZORPAY_TEST_KEY_ID` and `RAZORPAY_TEST_KEY_SECRET` for the **Production** environment. Redeploy the app. Use a fresh test secret if the previous one was shared in chat.

Sign in as a CampusBite admin and open **Test payment** at `/admin/payment-test`. Select **Test ₹1 payment** and use a [Razorpay test payment method](https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/integration-steps/#test-integration). A successful check shows the payment ID after the server verifies the signature, captured status, order, full amount, currency and refund amount. Find that ID in the Test Mode dashboard. This isolated check works without a webhook or payment migration and creates no food order, stock reservation or vendor sale.

### Test the student-to-vendor flow

Use a separate HTTPS preview deployment and a dedicated Supabase test database for a complete rehearsal including webhooks, fulfillment and refunds. Apply all migrations, including `202611220001_razorpay_payments.sql`, before enabling student checkout. The migration defaults to real payments. Run the following **only in the dedicated test database**, as its owner:

```sql
update public.razorpay_environment set mode = 'test' where singleton;
```

Keep the production commerce database in `live` mode. Only the dedicated test deployment gets the ordinary `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` set to test credentials. Configure webhooks and the scheduler as described below. The environment check blocks a mismatched key before checkout and before the refund worker processes orders.

1. Copy `.env.example` to **`.env.local`** at the root of the project. Keep secrets in this file locally and in your deployment's server environment settings. Use Razorpay **Test Mode** credentials while testing. Set `CAMPUSBITE_MODE=live` and restart Next.js after setting the variables.

   | Variable | Where it comes from |
   | --- | --- |
   | `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` | Staff and commerce Supabase project. Use HTTPS for hosted projects. Local production builds can use a loopback HTTP project with `CAMPUSBITE_ALLOW_LOCAL_HTTP=1`. |
   | `STUDENT_SUPABASE_URL`, `STUDENT_SUPABASE_PUBLISHABLE_KEY` | Optional pair for an existing separate student project. Leave both empty for shared Auth |
   | `CAMPUSBITE_STAFF_ORIGIN` | App origin, such as `http://127.0.0.1:3000` locally or your staging HTTPS origin |
   | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | Razorpay Dashboard → Test Mode → API Keys |
   | `RAZORPAY_WEBHOOK_SECRET` | A random secret you set in Razorpay when creating the webhook |
   | `COMMERCE_JOB_SECRET` | A different random bearer token. Generate 32 random bytes in hex and share the token only with the scheduler |

2. Apply the migrations in `supabase/migrations` in filename order to the staff/commerce Supabase project with Storage enabled. For an existing installation through the owner-team migration, apply the onboarding and workspace migrations in the rollout order above. The onboarding migration preserves the three pilot storefront URLs, converts historical Reviewed applications to Under review, and creates the private vendor-onboarding PDF bucket. Previously enabled payments display a legacy status until an admin records verification. Load `supabase/seed.sql` for the optional staging menu. Seeded menu items become visible only when their storefront meets the same verified-vendor publication requirements.
3. In the Supabase project used for student Auth, enable Email with confirmation, configure SMTP, and include `{{ .Token }}` in both **Confirm signup** and **Reset password** email templates. Enable Google using its OAuth client ID and secret in **Supabase Authentication → Providers → Google**. Add that Supabase project's callback URL in Google Cloud. In each project, set Authentication → URL Configuration → Site URL to its public HTTPS app origin. In the student project, allow `<student-origin>` without a trailing slash and `<student-origin>/auth/student/callback` as exact Redirect URLs. Set `CAMPUSBITE_STUDENT_ORIGIN` if students use a different hostname from staff. Open the app on the configured hostname so the browser can return its sign-in cookie. Use a separate OAuth client or authorize both Supabase callback URLs if sharing a Google OAuth client. Enable the invite-only hook only on a dedicated staff Auth project. The shared project needs public registration with email confirmation. [Supabase Google OAuth](https://supabase.com/docs/guides/auth/social-sign-in/auth-google)
4. In Razorpay Test Mode, enable automatic capture and configure `https://YOUR-STAGING-HOST/api/payments/razorpay` for `payment.captured` and `refund.processed`. Match the webhook secret to the app setting. A local checkout callback verifies completed payments directly, and the webhook covers delayed payments and browser interruptions. Verify the webhook using the staging HTTPS URL. [Razorpay Checkout](https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/integration-steps) · [Webhook validation](https://razorpay.com/docs/webhooks/validate-test)
5. Configure a scheduler to **POST** `/api/jobs/commerce` every minute with `Authorization: Bearer <COMMERCE_JOB_SECRET>`. It expires held and unaccepted orders and processes the refund queue. Alert on failed job runs and check Razorpay and the admin order list when a refund keeps retrying.
6. At `/vendor`, verify the applicant email, save a draft, attach supporting PDFs, accept the displayed agreement and submit. In **Admin → Vendor applications**, start review, request corrections with a message, reject, or approve. Approval creates or explicitly links a shop and grants its applicant owner access. Applicants can track decisions and resubmit corrections at `/vendor/onboarding`. In **Admin → Current Vendors**, open the shop to publish its listing, add menu items, record the verified payment-provider reference, and enable paid orders. A published stall can be browse-only. Suspension hides its listing and disables new reservations. Test during storefront hours in IST with two student accounts and complete the payment, rejection/refund, acceptance, preparation, pickup and sale flows. Student order details are at `/orders`.

### Peak-time testing

The database takes a transaction lock per shop and pickup window to enforce capacity during a rush. Duplicate requests reuse the same reservation, abandoned holds expire, and a capture arriving after the hold deadline gets a feasibility check for its original window. Public catalog reads are cached and authenticated order reads use indexes. The active vendor board refreshes only while visible.

Run the reservation burst below against a **dedicated staging Supabase project** and an enabled test storefront. It reserves synthetic orders in a free pickup window, reports stored orders, successful reservations, full-window responses, unexpected error rate, throughput and median/p95 reservation latency, and fails if the database accepts more than the configured capacity. It creates no gateway payments. Test holds expire automatically.

```powershell
# Store STAGING_SUPABASE_URL and STAGING_SUPABASE_SECRET_KEY in an ignored .env.staging.local file.
$env:LOAD_TEST_STAGING = '1'
$env:LOAD_TEST_STALL = 'rolling-kitchen'
$env:LOAD_TEST_CONCURRENCY = '50'
node --env-file=.env.staging.local tests/checkout-load.mjs
```

Test expected normal traffic and meal-time bursts against the chosen deployment before switching to live payments. The staging script exercises database contention. It does not measure browser checkout, auth provider limits, gateway throughput, or production infrastructure. Push notifications, automated vendor payouts, shared public review storage, and tax/commission configuration are outside the current checkout flow.

## Stitch source

`design/` holds 10 HTML/PNG export pairs. The manifest records the exact screen IDs. Earlier Stitch iterations include eight requested originals and the earlier polished vendor board, for which there are no local exports.

Photo assets in `public/food/` come from the existing Stitch HTML exports. Additional sample menu items use a placeholder when there is no matching photo.


## Testing the pickup and payment operations release

1. Use a test deployment with its own Supabase database. Apply the existing migrations and the eight files from `202611230001_overnight_pickup.sql` through `202611230008_food_courts.sql` in order. They preserve previously issued active pickup codes. Deploy the matching app with these migrations together. An older application reads the retired plaintext pickup-code field.
2. For device alerts, generate a VAPID key pair privately using the installed `web-push generate-vapid-keys` CLI. Set `NEXT_PUBLIC_VAPID_KEY` before building, plus server-only `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT`. Use a support mailto address or HTTPS URL for the subject. Keep the same pair across deployments for that environment. Open the student account or vendor workspace on the device and select **Enable device alerts**. Check receipt with the browser in the background.
3. For scheduled work, enable Cron and pg_net on the test Supabase project. In Vault save the full HTTPS worker URL under `campusbite_worker_url` and the matching `COMMERCE_JOB_SECRET` under `campusbite_worker_secret`. Run [the scheduler setup](supabase/schedule-commerce.sql) as project owner. It schedules one job every 15 seconds to service short acceptance deadlines. Check hosting invocation limits before enabling it outside a rehearsal. Verify the most recent worker run under **Admin → Payment journal**. [Supabase scheduling](https://supabase.com/docs/guides/functions/schedule-functions)
4. In **Vendor → Availability**, set the weekday hours in IST. For a shift ending at half past midnight, enter **00:30**. Choose the advance booking period, acceptance deadline, buffer, cutoff before closing and optional holding time. Ready orders show a collect-by time when a holding period applies. A new payment hold lasts up to two minutes. Offer times are calculated using the basket, inventory and available capacity.
5. Sign in at `/admin/sign-in` with the owner’s Google account and complete authenticator enrollment. Verify a fresh login from a second browser. The database requires a completed authenticator challenge for every admin session. [Supabase authenticator setup](https://supabase.com/docs/guides/auth/auth-mfa/totp)
6. Sign in as a student, choose a pickup window and pay with a Razorpay test method. Close the browser, reopen **My Orders**, accept from a vendor device, mark ready, and verify one handoff. Repeat with a rejection. Match the customer order, payment ID, refund ID and amount to the Razorpay Test Mode dashboard and payment journal. Exercise a paused stall, full slot and overnight shift. Check failed delivery and worker retry counts. The admin-only test on the public site verifies the gateway separately from food-order fulfillment.
7. For production cutover, rehearse restoring a current backup to a separate database, including private tables and the pickup secret. Pause checkout and drain open handoffs before switching application versions. Verify signed-in history, a retained pickup code, worker heartbeat, and webhook processing before reopening. If validation fails, keep new orders paused and repair the matching version. Before restoring production, account for every capture and refund since the backup.

### Incident handling

| Report | Operator action |
| --- | --- |
| A student paid and cannot find an order | Obtain the CB reference or provider payment ID. Search Commerce operations and Payment journal. Compare provider order, amount and status. Check pending webhook retries and worker activity before asking the student to pay again. |
| Vendor cannot fulfill an accepted order or supplied the wrong food | Open the case by reference, review the timeline with the vendor, write a student-visible decision and request a full refund if appropriate. Confirm the provider refund reference. |
| Vendor loses connectivity | Pause new orders for that stall. Restore the connection and refresh its board before confirming a handoff. The ready order and matching code identify who can collect it. |
| Refund pending or duplicate capture | Review the provider references, journal and recovery errors. A second verified payment is recorded separately and produces a single food order. For an extra charge, verify the extra payment ID before refunding it in the provider dashboard. The verified refund webhook records the reversal. |
| Missing vendor settlement | Collect the customer payment and refund references. Vendor commission, Route transfers, payout schedules and bank settlement matching await the business agreement. Escalate with the payment provider using the correct account and reporting period. |
| Campus-wide incident | Use **Admin → Commerce operations → Pause new campus orders**. Continue processing confirmed orders and webhook deliveries. Check the last worker result, resolve the incident, perform a controlled test, then resume ordering. |

Measure counter wait on site from arrival to handoff. The journal dashboard reports on-time readiness for accepted orders whose promised windows have ended. Compare the pilot count, refunds, duplicate handoffs and vendor feedback with the plan before widening access.


</details>

---

<div align="center">
  <sub>Built by <a href="https://github.com/aayushtyagi00">Aayush Tyagi</a> · <a href="https://campusbite-lpu.vercel.app">campusbite-lpu.vercel.app</a></sub>
</div>