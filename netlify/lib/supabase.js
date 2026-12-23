const { createClient } = require("@supabase/supabase-js");
const { ApiError } = require("./http");

let adminClient;
let anonClient;

function requireEnv(name) {
  const value = process.env[name];
  if (!value) throw new ApiError(500, `Missing ${name} in Netlify environment variables.`);
  return value;
}

function getAdmin() {
  if (!adminClient) {
    adminClient = createClient(requireEnv("SUPABASE_URL"), requireEnv("SUPABASE_SERVICE_ROLE_KEY"), {
      auth: { autoRefreshToken: false, persistSession: false },
    });
  }
  return adminClient;
}

function getAnon() {
  if (!anonClient) {
    anonClient = createClient(requireEnv("SUPABASE_URL"), requireEnv("SUPABASE_ANON_KEY"), {
      auth: { autoRefreshToken: false, persistSession: false },
    });
  }
  return anonClient;
}

function siteUrl(event) {
  if (process.env.SITE_URL) return process.env.SITE_URL.replace(/\/$/, "");
  const origin = event.headers?.origin;
  if (origin && /^https?:\/\//.test(origin)) return origin.replace(/\/$/, "");
  const referer = event.headers?.referer;
  if (referer) {
    try { return new URL(referer).origin; } catch (e) {}
  }
  const host = event.headers?.host;
  if (host) return `https://${host}`;
  return "http://localhost:8888";
}

module.exports = { getAdmin, getAnon, siteUrl, requireEnv };
