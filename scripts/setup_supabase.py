#!/usr/bin/env python3
"""One-time Supabase admin provisioning + verification for Bhautik 3D.

Reads credentials from .env at the repo root (gitignored). Never prints secrets.
Usage: python3 scripts/setup_supabase.py
"""

import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ENV_PATH = os.path.join(ROOT, ".env")


def load_env(path):
    env = {}
    if not os.path.exists(path):
        fail(f"No .env file found at {ENV_PATH}. See README.md for the required variables.")
    with open(path, encoding="utf-8") as fh:
        for raw in fh:
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            value = value.strip().strip('"').strip("'")
            env[key.strip()] = value
    return env


def fail(msg):
    print(f"FAIL: {msg}", file=sys.stderr)
    sys.exit(1)


def request(method, url, headers, body=None, extra_headers=None):
    data = json.dumps(body).encode("utf-8") if body is not None else None
    hdrs = dict(headers)
    if extra_headers:
        hdrs.update(extra_headers)
    if body is not None:
        hdrs["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=hdrs, method=method)
    try:
        with urllib.request.urlopen(req, timeout=25) as resp:
            text = resp.read().decode("utf-8")
            return resp.status, (json.loads(text) if text.strip() else {})
    except urllib.error.HTTPError as err:
        text = err.read().decode("utf-8")
        try:
            parsed = json.loads(text)
        except ValueError:
            parsed = {"raw": text[:300]}
        return err.code, parsed
    except urllib.error.URLError as err:
        fail(f"Network error contacting {urllib.parse.urlparse(url).netloc}: {err.reason}")


def main():
    env = load_env(ENV_PATH)
    url = env.get("SUPABASE_URL", "").rstrip("/")
    anon = env.get("SUPABASE_ANON_KEY", "")
    service = env.get("SUPABASE_SERVICE_ROLE_KEY", "")
    email = env.get("ADMIN_EMAIL", "admin@bhautik3d.in").strip().lower()
    password = env.get("ADMIN_PASSWORD", "")

    for name, val in [("SUPABASE_URL", url), ("SUPABASE_ANON_KEY", anon), ("SUPABASE_SERVICE_ROLE_KEY", service)]:
        if not val:
            fail(f"Missing {name} in {ENV_PATH}")
    if not url.startswith("https://"):
        fail("SUPABASE_URL must be an https:// URL.")
    if len(password) < 8:
        fail("Set ADMIN_PASSWORD (at least 8 characters; use a strong unique password) in .env")

    svc_headers = {"apikey": service, "Authorization": f"Bearer {service}"}
    anon_headers = {"apikey": anon, "Authorization": f"Bearer {anon}"}

    # 1. Schema check
    status, _ = request("GET", f"{url}/rest/v1/projects?select=id&limit=1", svc_headers)
    if status != 200:
        fail("Migration not applied. Run supabase/migrations/001_initial.sql in the Supabase SQL Editor first.")
    print("PASS: migration applied (projects table readable)")

    # 2. Private buckets check
    status, buckets = request("GET", f"{url}/storage/v1/bucket", svc_headers)
    if status != 200 or not isinstance(buckets, list):
        fail(f"Could not list storage buckets (HTTP {status}).")
    found = {b.get("id"): b for b in buckets}
    for name in ("rfq-files", "qc-docs", "customer-evidence"):
        bucket = found.get(name)
        if not bucket:
            fail(f"Missing storage bucket '{name}'.")
        if bucket.get("public"):
            fail(f"Storage bucket '{name}' must be private.")
    print("PASS: 3 private storage buckets exist")

    # 3. RLS denies anonymous reads
    status, rows = request("GET", f"{url}/rest/v1/profiles?select=id&limit=1", anon_headers)
    if not (status in (401, 403) or (status == 200 and rows == [])):
        fail(f"Anon key can read profiles (HTTP {status}) — check RLS policies.")
    print("PASS: RLS blocks anonymous table reads")

    # 4. Find or create admin auth user
    admin_id = None
    page = 1
    while True:
        status, data = request("GET", f"{url}/auth/v1/admin/users?page={page}&perPage=200", svc_headers)
        if status != 200:
            fail(f"Could not list auth users (HTTP {status}).")
        users = data.get("users", [])
        for u in users:
            if (u.get("email") or "").lower() == email:
                admin_id = u.get("id")
                break
        if admin_id or len(users) < 200:
            break
        page += 1

    if admin_id:
        status, data = request("PUT", f"{url}/auth/v1/admin/users/{admin_id}", svc_headers,
                               {"password": password, "email_confirm": True})
        if status != 200:
            fail(f"Could not update admin password (HTTP {status}): {data}")
        print(f"PASS: updated admin auth user {email}")
    else:
        status, data = request("POST", f"{url}/auth/v1/admin/users", svc_headers,
                               {"email": email, "password": password, "email_confirm": True,
                                "user_metadata": {"role": "admin"}})
        if status not in (200, 201) or not data.get("id"):
            fail(f"Could not create admin auth user (HTTP {status}): {data}")
        admin_id = data["id"]
        print(f"PASS: created admin auth user {email}")

    # 5. Ensure admin profile row
    status, _ = request("POST", f"{url}/rest/v1/profiles?on_conflict=id", svc_headers,
                        {"id": admin_id, "role": "admin", "status": "approved", "email": email,
                         "company": "Bhautik 3D Innovations", "contact": "Admin"},
                        extra_headers={"Prefer": "resolution=merge-duplicates,return=representation"})
    if status not in (200, 201):
        fail(f"Could not upsert admin profile (HTTP {status}).")
    print("PASS: admin profile has role='admin', status='approved'")

    # 6. Verify real login with anon key
    status, data = request("POST", f"{url}/auth/v1/token?grant_type=password", anon_headers,
                           {"email": email, "password": password})
    if status != 200 or not data.get("access_token"):
        fail(f"Admin login check failed (HTTP {status}).")
    print(f"PASS: admin login works for {email}")

    # 7. Upload + signed download URL check (with cleanup)
    probe = "_setup_healthcheck.txt"
    upload_req = urllib.request.Request(
        f"{url}/storage/v1/object/rfq-files/{probe}",
        data=b"ok",
        headers={**svc_headers, "Content-Type": "text/plain", "x-upsert": "true"},
        method="PUT",
    )
    try:
        with urllib.request.urlopen(upload_req, timeout=25) as resp:
            upload_status = resp.status
        if upload_status not in (200, 201):
            fail(f"Could not upload to storage (HTTP {upload_status}).")
        status, data = request("POST", f"{url}/storage/v1/object/sign/rfq-files/{probe}",
                               svc_headers, {"expiresIn": 60})
        if status != 200 or not data.get("signedURL"):
            fail(f"Could not create signed storage URL (HTTP {status}).")
        print("PASS: storage upload and signed URLs work")
    finally:
        try:
            request("DELETE", f"{url}/storage/v1/object/rfq-files", svc_headers, {"prefixes": [probe]})
        except SystemExit:
            pass

    print("\nSupabase setup is complete. Copy SUPABASE_URL, SUPABASE_ANON_KEY and")
    print("SUPABASE_SERVICE_ROLE_KEY (plus SMTP_* / MAIL_FROM / SITE_URL) into Netlify env vars.")


if __name__ == "__main__":
    main()
