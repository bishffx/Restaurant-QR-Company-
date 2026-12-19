# Restaurant QR Company — DineFlow

A standalone, multi-restaurant QR menu and ordering SaaS, powered by Odisha Socials. This repository contains the complete DineFlow V2 application source, original demo food assets, API, database migrations, tests, and independent hosting configuration. It does not require ChatGPT Sites.

## What works

- Public homepage, restaurant directory and responsive menus with categories, search, dietary filters, cart and table orders.
- Interactive owner demo that never changes real restaurant data.
- Verified Google sign-in for restaurant owners and a separately authorized platform administrator.
- Owners create and edit their own restaurants, menu items, prices, categories, branding and availability; download real QR codes for individual tables.
- New restaurants stay private until reviewed by the administrator. Management APIs check ownership server-side, including order updates.
- Orders, menu views and account sessions are stored in SQLite locally or Cloudflare D1 in production. Order totals are calculated on the server.

## Run from GitHub on your laptop

Install **Node.js 24 or later**, Git, and a terminal (VS Code works). Run from the cloned repository:

```bash
git clone https://github.com/bishffx/Restaurant-QR-Company-.git
cd Restaurant-QR-Company-
npm test
npm run dev
```

Open **http://localhost:3000**. No npm dependencies are needed to run the app itself. Local data persists in the ignored `.data/dineflow.sqlite` file. Public browsing and the owner demo work immediately. Actual account sign-in requires OAuth configuration.

## Three points of view

| Route | Purpose |
| --- | --- |
| `/` | Marketing homepage and experience chooser |
| `/explore` | Public active restaurant directory |
| `/menu/the-urban-cafe?table=1` | Customer menu and demo ordering |
| `/owner/demo` | Temporary sample restaurant dashboard |
| `/owner` | Real restaurant-owner login and dashboard |
| `/admin` | Platform admin login, reviews, restaurants and orders |

## Configure real owner and admin sign-in

Create a Google Cloud OAuth web application using your own Google Cloud project and configure its consent screen for the intended users. Register the exact authorized redirect URI:

- Local: `http://localhost:3000/auth/callback`
- Production: `https://YOUR_DEPLOYED_DOMAIN/auth/callback`

Copy `.env.example` to `.env` locally and provide the actual Web OAuth Client ID, Client Secret, and your verified Google account email as `DINEFLOW_ADMIN_EMAIL`. The administrator is assigned exclusively by the configured email. Other verified sign-ins become individual restaurant-owner accounts. Restart the local dev process after changing configuration.

Use the same origin everywhere; if you choose `127.0.0.1` instead of `localhost`, register and configure that exact URI. Never commit provider secrets, session cookies, or your local database.

Google Web OAuth documentation: https://developers.google.com/identity/protocols/oauth2/web-server

## Deploy to Vercel

The repository includes `vercel.json`, `api/index.js`, and build-time static assets (`public/`) for Vercel Node.js 24 deployment:

1. Connect the repository in Vercel and deploy (Build Command: `npm run build`, Output Directory: `public`, Node.js Version: `24.x`).
2. Public pages (`/`, `/explore`, `/menu/the-urban-cafe?table=1`), table QR generation (`/api/qr`), and the `/owner/demo` workspace work immediately.
3. For persistent data across serverless instances on Vercel, set `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` (Turso/libSQL) in Vercel Environment Variables; without them, Vercel falls back to an instance-local `/tmp/dineflow.sqlite` database.
4. For real owner and admin Google sign-in on Vercel, set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `DINEFLOW_ADMIN_EMAIL`, and `APP_ORIGIN` (e.g., `https://your-project.vercel.app`) and register `https://your-project.vercel.app/auth/callback` in Google Cloud OAuth.

## Deploy independently to Cloudflare Workers + D1

A Worker is the production target because the app contains a real backend with a D1 database. GitHub Pages alone cannot run this app. You need your own Cloudflare account; check applicable free-tier limits and costs before production launch.

1. From the project root, sign in to Cloudflare and provision a D1 database:
   ```bash
   npx wrangler@latest login
   npx wrangler@latest d1 create dineflow
   ```
2. Copy `wrangler.example.toml` to the ignored `wrangler.toml`. Set the returned D1 database ID, select a Worker name, and set `APP_ORIGIN` to the final HTTPS origin. Keep the binding name `DB` and the migrations directory `drizzle`.
3. Apply all database migrations and deploy:
   ```bash
   npx wrangler@latest d1 migrations apply DB --remote
   npm run build
   npx wrangler@latest deploy
   ```
4. Register the final HTTPS callback URL in Google Cloud. Configure the production secrets:
   ```bash
   npx wrangler@latest secret put GOOGLE_CLIENT_ID
   npx wrangler@latest secret put GOOGLE_CLIENT_SECRET
   npx wrangler@latest secret put DINEFLOW_ADMIN_EMAIL
   ```
   Enter each value at the CLI prompt. Confirm that the deployed URL is exactly the configured `APP_ORIGIN`; edit the local configuration and redeploy if necessary.
5. Visit the customer demo, create a restaurant as a regular account, sign in as the configured admin, approve its menu, and place a test order. Verify on mobile before your first client launch.

Cloudflare references:
- https://developers.cloudflare.com/workers/wrangler/configuration/
- https://developers.cloudflare.com/d1/reference/migrations/

## Project layout

```
src/
  index.html        Application shell
  app.js            Customer, owner & admin interface
  style.css         Responsive design
  server.js         Worker backend, menus, QR generation and order APIs
  auth.js           OAuth + session management
  images/           Original sample food and cafe images
drizzle/            Ordered schema migrations
vendor/qr/          Vendored MIT-licensed QR encoder
sqlite.mjs          Local persistent SQLite adapter
dev.mjs             Local HTTP development server
build.mjs           Dependency-free Worker build
test.mjs            Tenant isolation and order workflow tests
auth.test.mjs       Authentication flow tests with mocked Google responses
wrangler.example.toml  Cloudflare deployment configuration template
.env.example        Local environment variable template
```

## Security and launch status

The tests check tenant access boundaries, approval, QR generation, correct totals, rate limits, forged-identity rejection, OAuth state and PKCE, expired/replayed login state, logout and verified email requirements. The Google provider is mocked in automated tests; live OAuth must be validated after configuring real credentials.

This is a functional MVP, not an audited commercial production system. Stripe/Razorpay-style payments, subscription enforcement, file uploads, notification infrastructure, table-presence proof and robust production abuse monitoring are still future work. Managers should confirm real incoming orders before preparing food. The dashboard lists up to the latest 500 orders; order values are not collected revenue. Sample restaurants and images are illustrative.

Source was exported from the DineFlow Sites project; previously hosted database records and private deployment identifiers are intentionally not included. A new deployment starts with its own independent database.
