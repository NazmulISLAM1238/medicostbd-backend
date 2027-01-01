# MediCostBD Backend API

Standalone Express + TypeScript backend for the **MediCostBD** healthcare platform.

- **Port:** `8000`
- **Frontend:** [`medicostbd-A-F`](../medicostbd-A-F) on port `3000`
- **Database:** MySQL, MongoDB, hybrid, or development-only JSON fallback
- **AI:** DeepSeek `deepseek-chat` via the OpenAI-compatible API

---

## Quick Start

```bash
# 1. Install dependencies
npm install

# 2. Configure environment
cp .env.example .env
# Edit .env — add DB credentials and optional DeepSeek API key

# 3. Create separate admin accounts; passwords are entered without echo and only scrypt hashes are saved
npm run setup:admin

# 4. Start development server
npm run dev
```

The API starts at `http://localhost:8000`, matching the frontend development
proxy and admin client.

## Production

```bash
npm ci
npm run build
NODE_ENV=production npm start
```

The production start command runs the compiled server in `dist/`; it does not
depend on development-only TypeScript tooling. The `seed/` directory
(`seed-data.json`, `hospital-profiles.json`, `service-templates.json`) is read
at runtime — deploy it alongside `dist/`; it is only used to populate an empty
database on first start. Production requires a reachable MySQL and/or MongoDB
database; startup fails rather than falling back to local JSON storage. User
and admin sessions are signed, stateless cookies, verified across instances
sharing the same `SESSION_SECRET`.

---

## Environment Variables (`.env`)

| Variable | Required | Description |
|---|---|---|
| `PORT` | No | Server port (default: `8000`) |
| `DB_DRIVER` | No | `auto`, `mysql`, `mongodb`, or `hybrid` (default: `auto`) |
| `MYSQL_HOST` | For MySQL | e.g. `localhost` |
| `MYSQL_PORT` | For MySQL | e.g. `3306` |
| `MYSQL_USER` | For MySQL | e.g. `root` |
| `MYSQL_PASSWORD` | For MySQL | Your MySQL password |
| `MYSQL_DATABASE` | For MySQL | e.g. `medicostbd` |
| `MONGODB_URI` | For MongoDB | e.g. `mongodb://localhost:27017/medicostbd` |
| `DEEPSEEK_API_KEY` | For AI endpoints | DeepSeek API key |
| `DEEPSEEK_MODEL` | No | default: `deepseek-chat` |
| `AI_BASE_URL` | No | OpenAI-compatible API base; default: `https://api.deepseek.com` |
| `AI_MODEL` | No | Provider model override |
| `AI_MAX_TOKENS` | No | default: `1000` |
| `SESSION_SECRET` | Yes in production | Random string of at least 32 characters |
| `CORS_ORIGIN` | No | Comma-separated origins; `https://medicostbd-a-f.vercel.app` is always allowed |
| `ADMIN_USERS` | Yes, for RBAC admins | JSON array of accounts with `email`, `role`, and scrypt `passwordHash`; roles: `owner`, `catalog_manager`, `order_manager`, `report_viewer`; create local accounts with `npm run setup:admin` |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD_HASH` | Legacy fallback | One `owner` account; generate the scrypt hash with `npm run hash:admin -- <strong password>` |
| `ADMIN_PASSWORD`, `ADMIN_CATALOG_*`, `ADMIN_ORDERS_*`, `ADMIN_REPORTS_*` | Local development only | Separate plaintext role credentials; rejected in production. Prefer `ADMIN_USERS` scrypt hashes. |
| `ADMIN_HOST` | UI server | Production admin dashboard host, e.g. `admin.medicostbd.com` |
| `DEMO_CUSTOMER_PHONE` | No | Optional valid Bangladesh mobile number for a new demo profile |
| `DEMO_CUSTOMER_PASSWORD` | For demo login | Enables the single developer demo account |
| `DEMO_CUSTOMER_ID` | No | Demo login ID (default: `DEMO-CUSTOMER`) |
| `SSLCOMMERZ_STORE_ID` | For online payments | Merchant store ID; server only |
| `SSLCOMMERZ_STORE_PASSWORD` | For online payments | Merchant password; server only |
| `SSLCOMMERZ_SANDBOX` | No | `true` for sandbox; otherwise live gateway |
| `SONALI_GATEWAY_BASE_URL` | For Sonali payments | SPG API base origin issued at Sonali Bank onboarding |
| `SONALI_MERCHANT_ID` | For Sonali payments | SPG merchant ID; server only |
| `SONALI_MERCHANT_PASSWORD` | For Sonali payments | SPG merchant password; server only |
| `SONALI_INIT_PATH` | No | SPG session-init path from the integration manual (default `/api/payment/init`) |
| `SONALI_VERIFY_PATH` | No | SPG verification path from the integration manual (default `/api/payment/verify`) |
| `SONALI_CHECKOUT_ALLOWED_HOSTS` | No | Extra comma-separated hosts the customer may be redirected to after checkout |
| `PUBLIC_API_URL` | For online payments | Public API origin, without `/api` |
| `PUBLIC_APP_URL` | For online payments | Public frontend origin used for payment redirects |
| `TWILIO_ACCOUNT_SID` | For SMS | Twilio account SID; server only |
| `TWILIO_AUTH_TOKEN` | For SMS | Twilio auth token; server only |
| `TWILIO_MESSAGING_SERVICE_SID` | For SMS | Messaging Service SID; set this or `TWILIO_FROM_NUMBER` |
| `TWILIO_FROM_NUMBER` | For SMS | Twilio sender number in E.164 format; set this or `TWILIO_MESSAGING_SERVICE_SID` |

Demo login is optional. Set `DEMO_CUSTOMER_PASSWORD` to provision the single
developer demo account; it can be accessed by `DEMO_CUSTOMER_ID` (default:
`DEMO-CUSTOMER`). A phone number is not required; existing demo profile data
is preserved, and demo accounts can only sign in with the configured ID. All
other users sign in and register with their mobile number; arbitrary IDs do not
create or authenticate user accounts.

New account registration requires an SMS OTP. Configure the Twilio credentials
and exactly one sender option above before enabling registration or monthly
medicine bundle reminders. Customers choose a reminder day from 1 to 31; SMS
reminders are sent at 10:00 Bangladesh time, with dates beyond a month's last
day moved to that month's last day. A bundle already ordered that month is not
reminded. The code expires after five minutes, is limited to five attempts,
and resend requests are throttled. OTP challenges are held in backend memory,
so use one API instance unless a shared challenge store is configured.

---

## Database Setup

### MySQL (Recommended)

```sql
CREATE DATABASE medicostbd CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
```

Then set `MYSQL_*` variables in `.env`. Tables are **auto-created** on first run, and seed data is auto-inserted if the DB is empty.

A standalone [`schema.sql`](./schema.sql) is also included for manual setup:

```bash
mysql -u root -p < schema.sql
# or import it in phpMyAdmin
```

It creates the `medicostbd` database and every table with the full final
structure (including columns that are otherwise added by startup migrations).
It is optional — only run it when you want to prepare the database by hand.

**Adding the connection later:** copy `.env.example` to `.env`, set
`DB_DRIVER=mysql` and either `MYSQL_URL` (full connection string, e.g.
`mysql://user:pass@host:3306/medicostbd`) or the individual `MYSQL_HOST`,
`MYSQL_PORT`, `MYSQL_USER`, `MYSQL_PASSWORD`, `MYSQL_DATABASE` values. Restart
the server — it connects, creates missing tables, and seeds an empty database
automatically. Until then, development falls back to the local JSON store in
`.data/` (production refuses to start without a database). The frontend never
talks to the database directly; all reads/writes flow through this API.

### MongoDB

Set `MONGODB_URI` in `.env`. Collections are auto-created with seed data on first run.
For the Vercel frontend at `https://medicostbd-a-f.vercel.app`, the backend
allows that origin by default. Set any additional deployed frontend/custom
domain in `CORS_ORIGIN` as a comma-separated origin list.

### Vercel deployment

Import the backend repository as a separate Vercel project and keep its root
directory at the repository root. Vercel detects the Express app in
`src/server.ts`, which exports a default request handler for the function
runtime; the local HTTP listener only starts outside Vercel. Keep the default
Express build settings rather than setting a static output directory. The root
[`vercel.json`](./vercel.json) includes the runtime seed JSON files in the
function bundle.

Add these production environment variables to the Vercel project before
deploying:

| Variable | Value |
|---|---|
| `DB_DRIVER` | `mongodb` |
| `MONGODB_URI` | Atlas connection string (keep it secret) |
| `MONGODB_DB_NAME` | `medicostbd` |
| `SESSION_SECRET` | A random secret with at least 32 characters |

Vercel sets `NODE_ENV=production`. Atlas Network Access must allow connections
from the deployment. After deployment, verify `/api/health` and `/api/catalog`;
the latter should return seeded catalog data.

### No DB (development only)

If neither MySQL nor MongoDB is configured, development stores data in
`.data/medicost-db.json` (auto-created). Production refuses to start without a
configured database and does not persist local JSON copies.

---

## API Endpoints

### Core Data

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/health` | Liveness probe (status only) |
| `GET` | `/api/catalog` | Full data catalog |
| `GET` | `/api/hospitals` | Hospitals (`?district=&tier=&upazila=&thana=&area=`) |
| `GET` | `/api/hospitals/:id` | Single hospital |
| `GET` | `/api/doctors` | Doctors (`?hospId=&dept=&district=`) |
| `GET` | `/api/medicines` | Medicines (`?category=`) |
| `GET` | `/api/knowledge-base` | Health knowledge articles |
| `GET` | `/api/bundles` | Authenticated user's bundles |

### Admin Create, Update, CSV Import and Delete

The admin panel imports hospitals, doctors, and medicines as plain-text CSV. Use
the exact field names as the first row and one record per following row; quote
values containing commas. Each section requires these fields:

- Hospitals: `tier,name,dist,addr,cabin,phone`
- Doctors: `hospId,name,deg,dept,hosp,dist,time,fee,status`
- Medicines: `id,name,generic,company,category,unit,mrp,price,icon,rx`

Hospital, doctor, and medicine IDs are generated by the database when new
records are created. The hospital form has one type selection (`gov`, `mid`, or
`prem`) and derives the display label from it. Hospital services can be added as
separate name, category, unit, and price entries; the form accepts any number
of services. For older CSV files, optional `id` columns still update matching
records.

Hospital records also accept optional structured location fields: `location.city`,
`location.upazila`, `location.thana`, `location.area`, `location.road`,
`location.building`, `location.landmark`, `location.postalCode`,
`location.latitude`, `location.longitude`, and `location.mapUrl`. These fields
are stored with the hospital in the configured database and used for location
filters and map directions. Add them as CSV headers when importing, or enter
them in the hospital form in the admin panel.

```csv
tier,name,dist,addr,cabin,phone,location.city,location.upazila,location.thana,location.area,location.road,location.landmark,location.latitude,location.longitude
gov,"সিটি হাসপাতাল, ঢাকা",ঢাকা,মিরপুর,20,02-1234567,ঢাকা,,মিরপুর,মিরপুর-১০,সেনপাড়া রোড,মেট্রো স্টেশনের পাশে,23.8067,90.3686
```

Numeric fields (such as optional `id`, `hospId`, `fee`, `mrp`, and `price`) are parsed as
numbers. The medicine `rx` field accepts `true` or `false`. Hospital `departments`
and `services` fields may contain JSON values inside a quoted CSV cell.
Successful imports are persisted through the configured database adapter.
The row delete button calls the corresponding admin delete endpoint; failures
are reported and do not appear as successful deletions.

Admin records can also be updated from the panel's edit (pencil) button or via
the API. Hospitals, doctors and medicines accept full-record replacement:

| Method | Endpoint | Description |
|--------|----------|-------------|
| `PUT` | `/api/admin/hospitals/:id` | Replace a hospital record (validated; 404 if missing) |
| `PUT` | `/api/admin/doctors/:id` | Replace a doctor record (serial phones re-sanitized) |
| `PUT` | `/api/admin/medicines/:id` | Replace a medicine/generic-item record |

### Admin RBAC and host

The admin UI is a frontend entry, served at `/` on the configured admin
hostname (`ADMIN_HOST`, for example `admin.medicostbd.com`). Backend APIs own
authentication, role resolution, and capability checks; hiding controls in the
UI does not replace API authorization. `ADMIN_USERS` takes precedence over the
legacy single-owner `ADMIN_EMAIL` / `ADMIN_PASSWORD_HASH` settings:

```json
[
  {
    "email": "owner@example.com",
    "role": "owner",
    "passwordHash": "<salt>:scrypt$<64-byte-hex-hash>"
  },
  {
    "email": "catalog@example.com",
    "role": "catalog_manager",
    "passwordHash": "<salt>:scrypt$<64-byte-hex-hash>"
  }
]
```

Generate hashes with `npm run hash:admin -- '<strong-password>'`, then copy
the value after `ADMIN_PASSWORD_HASH=` into each JSON `passwordHash`, or run
`npm run setup:admin` to enter four unique passwords without terminal echo and
write their hashes to `.env`. The setup command replaces existing admin
credentials. Roles:

- `owner`: all dashboard, catalog, orders, and payment capabilities.
- `catalog_manager`, `order_manager`, `report_viewer`: dashboard, catalog, orders, and payments read-only.

The backend resolves each session's current role from `ADMIN_USERS`, so removing an
account or changing its role takes effect for subsequent requests. In both
development and production, the admin dashboard is served only on its dedicated
subdomain (`admin.localhost` in dev, `ADMIN_HOST` in production), and `/admin*`
paths on the customer host return `404`. Admin sessions use HttpOnly cookies
and are not exposed to browser JavaScript.

### Delivery Zones (districts & delivery charges)

The service district list and per-district delivery charge live in the
`delivery_zones` table — nothing is hardcoded in the UI or API.

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/delivery-zones` | Public list of `{ district, fee }` |
| `POST` | `/api/admin/delivery-zones` | Create or replace a zone |
| `PUT` | `/api/admin/delivery-zones/:district` | Update a zone's fee |
| `DELETE` | `/api/admin/delivery-zones/:district` | Delete a zone |
| `POST` | `/api/admin/delivery-zones/bulk` | CSV-import up to 500 zones |

The frontend caches this list from `/api/catalog` (`deliveryZones`); the admin
panel manages it under the “ডেলিভারি চার্জ” tab. Orders always recompute the
delivery charge server-side from the current zone list; unknown districts are
charged at the highest configured fee.

### Orders & Appointments

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/orders` | Authenticated user's orders; admin may filter by `userId` |
| `GET` | `/api/orders/:id` | Fetch an owned order, or a guest order by its opaque order ID |
| `POST` | `/api/orders` | Create an order with or without an account |
| `PATCH` | `/api/admin/orders/:id/delivery` | Admin marks an order's delivery complete |
| `POST` | `/api/payments/sslcommerz/init` | Start an owned or guest SSLCommerz payment |
| `POST` | `/api/payments/sslcommerz/success` | Validate the gateway callback before marking an order paid |
| `POST` | `/api/payments/sslcommerz/ipn` | Server-to-server payment notification (idempotent) |
| `POST` | `/api/payments/sonali/init` | Start an owned or guest Sonali Payment Gateway payment |
| `POST` | `/api/payments/sonali/success` | Validate the SPG callback before marking an order paid |
| `POST` | `/api/payments/sonali/ipn` | Server-to-server payment notification (idempotent) |
| `GET` | `/api/appointments` | Authenticated user's appointments; admin may filter by `userId` |
| `POST` | `/api/appointments` | Create an authenticated user's appointment |
| `PATCH` | `/api/appointments/:id/cancel` | Cancel an owned appointment |
| `POST` | `/api/bundles` | Save a validated bundle for the authenticated user |
| `PATCH` | `/api/bundles/:id/ordered` | Update the owner's bundle order timestamp |
| `PATCH` | `/api/bundles/:id/reminder` | Set a monthly SMS reminder day (`reminderDay: 1..31`) or disable it (`null`) |
| `DELETE` | `/api/bundles/:id` | Delete an owned bundle |
| `GET` | `/api/rx-verifications` | Authenticated user's legacy records |
| `POST` | `/api/rx-verifications` | Disabled until licensed professional review is integrated |

SSLCommerz accepts transactions from 10 BDT to 500,000 BDT. Its sandbox/live
merchant credentials must match `SSLCOMMERZ_SANDBOX`; callback origins must be
public HTTPS origins in production. The backend validates both the browser
return and IPN notification with SSLCommerz before setting an order to `paid`.
Set `CORS_ORIGIN` to the exact UI origin(s) used in deployment.

Sonali Payment Gateway (SPG, Sonali Bank PLC) follows the same hosted-checkout
pattern: the backend creates a session server-to-server, redirects the customer
to the SPG-hosted page, then verifies the payment server-to-server before
marking the order `paid`. SPG publishes no public API manual — merchant
credentials and the integration document are issued by Sonali Bank IT
(itd@sonalibank.com.bd) at onboarding, and the sandbox advertised on
https://spg.com.bd is https://spgapi.sblesheba.com:6314. Until those credentials
are configured, `/api/payments/sonali/init` returns 503 and the UI reflects
that the gateway is unavailable. Checkout buttons optionally preselect a
channel (VISA/Mastercard/bKash/…); for SSLCommerz this is mapped to the
documented `multi_card_name` selectors and otherwise ignored.

### Authentication

| Method | Endpoint | Description |
|--------|----------|-------------|
| `POST` | `/api/auth/register/request-otp` | Send a registration OTP to the supplied phone |
| `POST` | `/api/auth/register/resend-otp` | Resend an unexpired registration OTP |
| `POST` | `/api/auth/register/verify-otp` | Verify the OTP, create the account, and set an HttpOnly session cookie |
| `POST` | `/api/auth/login` | Login and set an HttpOnly session cookie |
| `GET` | `/api/auth/me` | Restore the authenticated profile |
| `PATCH` | `/api/auth/profile` | Update the authenticated profile |
| `POST` | `/api/auth/logout` | Invalidate the current session |

### AI (DeepSeek/OpenAI-compatible)

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/ai/status` | AI config status |
| `POST` | `/api/ai/analyze-symptom` | Symptom analysis in Bengali |
| `POST` | `/api/ai/medicine-info` | Medicine info in Bengali |
| `POST` | `/api/ai/chat` | Health Q&A chat |
| `POST` | `/api/ai/hospital-advice` | Hospital tier recommendation |

#### AI Request Examples

```bash
# Symptom Analysis
curl -X POST http://localhost:8000/api/ai/analyze-symptom \
  -H "Content-Type: application/json" \
  -d '{"symptom": "বুকে ব্যথা এবং শ্বাসকষ্ট"}'

# Medicine Info
curl -X POST http://localhost:8000/api/ai/medicine-info \
  -H "Content-Type: application/json" \
  -d '{"name": "Napa", "generic": "Paracetamol"}'

# Health Chat
curl -X POST http://localhost:8000/api/ai/chat \
  -H "Content-Type: application/json" \
  -d '{"message": "ডায়াবেটিস নিয়ন্ত্রণে কী কী খাবার এড়িয়ে চলব?"}'

# Hospital Advice
curl -X POST http://localhost:8000/api/ai/hospital-advice \
  -H "Content-Type: application/json" \
  -d '{"symptoms": "হৃদরোগের লক্ষণ", "district": "ঢাকা", "budget": "মাঝারি"}'
```

---

## Running Both Frontend & Backend

```bash
# Terminal 1 — Backend
cd backend
npm run dev

# Terminal 2 — Frontend
cd medicostbd-A-F
npm run dev
```

Frontend at `http://localhost:3000` → Vite proxy forwards `/api/*` → Backend at `http://localhost:8000`.
The separate admin frontend is served on its own subdomain (`http://admin.localhost:3000/` in
development); production should route `admin.<domain>` to the same UI server
and set `ADMIN_HOST` accordingly.

Set `ADMIN_USERS` (or legacy `ADMIN_EMAIL` and `ADMIN_PASSWORD_HASH`) in
`backend/.env` before using the admin panel.
The backend issues expiring HttpOnly, SameSite=Strict admin cookies after
successful login. User sessions use HttpOnly, SameSite cookies. Both rely on
the production `SESSION_SECRET` and can be verified across backend instances.

Online payments require SSLCommerz credentials (and/or Sonali Payment Gateway
`SONALI_*` values) and callback URLs in the backend environment. The UI never collects or fabricates OTP, card, or transaction data.
Rx medicine orders are blocked until licensed prescription review is available.
Guest orders are stored with the reserved `guest` user ID. Their randomly generated
order ID grants access to the order details and payment flow, so customers should
keep their order link private.

---

## Scripts

| Command | Description |
|---------|-------------|
| `npm run dev` | Start dev server with hot reload (`tsx watch`) |
| `npm start` | Start without hot reload |
| `npm run build` | TypeScript compile check |
| `npm run hash:admin -- <password>` | Generate an `ADMIN_PASSWORD_HASH` line (scrypt) for `.env` |
| `npm run lint` | TypeScript type check |
