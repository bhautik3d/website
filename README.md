# Bhautik 3D Innovations Website

Static site with Netlify Functions for portal password reset emails.

## Local
Open `index.html` in a browser. Portal data is stored in browser `localStorage` (demo).

## Netlify setup
1. Push this repo to GitHub.
2. In Netlify: **Add new site** -> **Import from Git** -> select repo.
3. Build settings:
   - Build command: *(leave empty)*
   - Publish directory: `.`
   - Functions directory: `netlify/functions` (also set by `netlify.toml`)
4. Add environment variables (Site settings -> Environment variables):

```env
SMTP_HOST=smtp.zoho.in
SMTP_PORT=465
SMTP_SECURE=true
SMTP_USER=info@Bhautik3d.in
SMTP_PASS=your_zoho_app_password
MAIL_FROM=info@Bhautik3d.in
```

5. Deploy.

## Forgot password flow
- User enters account type, registered email, and registered contact number.
- Frontend verifies against local demo account data and calls `/.netlify/functions/forgot-password`.
- Function sends reset email via SMTP (Zoho).
- If mail function/env is unavailable, frontend falls back to opening a `mailto:` draft.

## Important production note
Current portal accounts/projects are demo data in browser `localStorage`. For real multi-user production, move users/projects/reset tokens to a database and verify/reset on the backend.
