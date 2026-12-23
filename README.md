# Bhautik 3D Innovations Website

Static site hosted on Netlify, with a Supabase backend for accounts, projects, bidding, messaging, documents, and file storage. Netlify Functions enforce all authorization and send portal password-reset emails.

## Architecture

- **Frontend:** static HTML/CSS/JS (`index.html`, portal pages, `script.js`, `styles.css`, `assets/`)
- **API:** `netlify/functions/api.js` (routes `/api/v1/*`) and `netlify/functions/forgot-password.js` (`/api/forgot-password`)
- **Database / Auth / Storage:** Supabase (Postgres + Supabase Auth + 3 private Storage buckets)
- **Mail:** existing Nodemailer SMTP integration (Zoho) for password resets

Schema: `supabase/migrations/001_initial.sql`. All tables have RLS enabled with no client policies, so browsers can only reach data through the API. The Supabase service-role key is used only inside Netlify Functions.

## Supabase setup

1. Create a Supabase project at https://supabase.com/dashboard.
2. Run `supabase/migrations/001_initial.sql` in the **SQL Editor** (creates tables, RLS, and private buckets `rfq-files`, `qc-docs`, `customer-evidence`).
3. Find the **Project URL** in the **Connect** dialog (top of the project dashboard) or at the top of **Settings -> API Keys**. In the same API Keys section, copy the **Publishable key** (`sb_publishable_...`) and **Secret key** (`sb_secret_...`). If no secret key exists yet, click **Create secret key** and save it immediately.
4. Create a local `.env` file at the repo root (gitignored) with:

```env
SUPABASE_URL=https://<project-ref>.supabase.co
SUPABASE_ANON_KEY=<publishable-key>
SUPABASE_SERVICE_ROLE_KEY=<secret-key>
ADMIN_EMAIL=admin@bhautik3d.in
ADMIN_PASSWORD=<choose-a-strong-password>
```

5. Run `python3 scripts/setup_supabase.py` (no extra packages needed). It creates/updates the admin auth user, ensures its `profiles` row has `role='admin'` and `status='approved'`, and verifies the migration, RLS, buckets, admin login, and signed URLs. Never prints secrets.

Alternatively, create the admin manually in **Authentication -> Users -> Add user** (auto-confirm email), then set `role='admin'`, `status='approved'` in **Table Editor -> profiles** for that user's UUID. There is no public admin registration; customer/partner signup always assigns those roles only.

## Netlify setup

1. Push this repo to GitHub and import it in Netlify.
2. Build settings (already configured by `netlify.toml`):
   - Build command: *(leave empty)*
   - Publish directory: `.`
   - Functions directory: `netlify/functions`
3. Set environment variables in **Site settings -> Environment variables**:

```env
SUPABASE_URL=https://<project-ref>.supabase.co
SUPABASE_ANON_KEY=<anon-public-key>
SUPABASE_SERVICE_ROLE_KEY=<service-role-key>
SITE_URL=https://<your-netlify-site>.netlify.app
SMTP_HOST=smtp.zoho.in
SMTP_PORT=465
SMTP_SECURE=true
SMTP_USER=info@Bhautik3d.in
SMTP_PASS=your_zoho_app_password
MAIL_FROM=info@Bhautik3d.in
```

`SUPABASE_SERVICE_ROLE_KEY` must never be exposed to the browser.

4. Deploy. For local API testing, run `netlify dev` with the same variables in a local `.env` (gitignored).

## Accounts & features

- **Admin:** logs in at `admin.html` (or the admin gate on `partner.html#admin-access`); manages projects, bids, quotes, document sanitization, revision freezes, customer/partner accounts, and reset links.
- **Customer:** registers/logs in at `customer.html`, submits RFQs with file uploads, tracks stages/quotes, reads approved sanitized evidence, and messages Bhautik 3D.
- **Partner:** registers/logs in at `partner.html`, updates profile, bids blindly on open RFQs, uploads QC/dispatch documents, posts progress updates, and acknowledges revisions.

All data is shared across devices/browsers via Supabase; the only browser-stored items are the theme preference (`b3d-theme`) and the session tokens (`b3d_access_token`, `b3d_refresh_token`).

## Password reset flow

- Customer/partner enters account type, registered email, and registered contact number on `forgot-password.html`.
- `/api/forgot-password` verifies the details against `profiles`, stores a hashed single-use token (30-minute expiry) in `reset_tokens`, and emails a link via SMTP. Responses do not reveal whether an account exists.
- `/api/v1/reset-password` validates the token and updates the Supabase Auth password.
- Admins can also trigger reset links (Email or WhatsApp) from the account cards in `admin.html`.

## Notes

- Demo/test accounts and sample projects are no longer seeded into the database; start with the real Admin account and register real customers/partners.
- Uploads go directly from the browser to Supabase Storage via short-lived signed upload URLs; downloads use short-lived signed URLs. Approved/re-branded QC documents are copied into the `customer-evidence` bucket so customers only see sanitized files.
- Supabase free tier includes ~1 GB of Storage and 50k monthly active users; upgrade if CAD uploads grow.
