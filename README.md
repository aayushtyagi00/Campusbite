# CampusBite

CampusBite lets students at Lovely Professional University schedule food pickup between classes. Browse campus stalls, choose a pickup window, and follow the order until the vendor marks it ready. Show the six-digit pickup code at the counter to collect it.

[Browse campus stalls](https://campusbite-lpu.vercel.app/order-online) · [My orders](https://campusbite-lpu.vercel.app/orders) · [Vendor portal](https://campusbite-lpu.vercel.app/vendor)

## How pickup works

| Who | Where | What they can do |
| --- | --- | --- |
| Students | `/order-online` and `/orders` | Browse approved stalls by food court. Checkout checks the selected stall’s hours, stock, and pickup capacity. Track preparation and find the pickup code in My Orders. |
| Vendors | `/vendor` and `/vendor/board` | Apply for a shop, then use the order board to accept, prepare, and hand off paid orders. Owners and managers can edit menus, stock, and schedules. |
| Administrator | `/admin` | Review vendor applications, grant shop access, publish stalls, and investigate orders and refunds. Admin access requires the configured owner’s verified Google account and an authenticator code. |

## Run locally

Use npm with Node.js 22.13 or later on the 22.x line, or Node.js 24 or later. From the repository root, run

```sh
npm ci
npm run dev
```

Open [the local app](http://127.0.0.1:3000). A fresh checkout starts in preview mode. Connect Supabase Auth to enable sign-in. To list a stall in the catalog, approve its vendor application and publish the storefront. Live checkout also needs payment and scheduler configuration. The [environment example](.env.example) lists the settings, and the [operations guide](docs/operations.md) covers setup and verification, including [trusted proxy settings](docs/operations.md#trusted-ingress-and-https).

## Verify a change

```sh
npm run lint
npm run typecheck
npm run test:policies
npm run build
```

The policy suite runs PostgreSQL in memory with PGlite. The Playwright suite exercises student, vendor, and admin flows with local provider fixtures. See [browser setup and commands](docs/operations.md#local-checks).

## Inside the repository

CampusBite uses Next.js and TypeScript for the web app, Supabase for authentication, storage, and PostgreSQL, and Razorpay for provider-backed checkout.

| Path | Contents |
| --- | --- |
| [src/app](src/app) | Student, vendor, and admin routes, authentication callbacks, and API handlers |
| [src/lib](src/lib) | Catalog, order, pickup, and access logic |
| [supabase](supabase) | Database migrations, Auth email templates, and scheduler setup |
| [tests](tests) | Database policy tests, browser scenarios, and their fixtures |
| [docs/operations.md](docs/operations.md) | Deployment settings, migration order, staging rehearsals, and incident procedures |

## Design preview

The vendor order board groups tickets by their pickup status. The [design gallery](design/README.md) also includes the student menu, checkout, and pickup ticket.

<a href="design/vendor.png"><img src="design/vendor.png" width="640" alt="Design preview of the CampusBite vendor order board"></a>
