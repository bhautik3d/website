const { ApiError, parseBody } = require("./http");
const { getAdmin } = require("./supabase");
const { hashToken, createResetToken, buildResetLink, sendResetEmail } = require("./mail");

function normalizePhone(v) {
  return String(v || "").replace(/[\s\-()]/g, "").trim();
}

async function handleForgot(event) {
  const body = parseBody(event);
  const role = body.role === "partner" ? "partner" : "customer";
  const email = String(body.email || "").trim().toLowerCase();
  const phone = normalizePhone(body.phone);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ApiError(400, "Enter a valid registered email.");
  if (phone.length < 8) throw new ApiError(400, "Enter the registered contact number.");

  const sb = getAdmin();
  const { data: profiles, error } = await sb
    .from("profiles")
    .select("*")
    .eq("email", email)
    .eq("role", role)
    .limit(1);
  if (error) throw new ApiError(500, "Could not verify account details.");

  const profile = profiles?.[0];
  const matches = profile
    && profile.status !== "suspended"
    && normalizePhone(profile.phone) === phone;

  // Do not disclose whether an account exists or which field mismatched.
  if (!matches) return { ok: true, message: "If these details match our records, a reset link has been sent to your registered email." };

  const token = await createResetToken(sb, profile);
  const resetLink = buildResetLink(event, token, profile);
  await sendResetEmail({
    email: profile.email,
    name: profile.contact || profile.company || "",
    role: profile.role,
    resetLink,
  });
  return { ok: true, message: "Reset link sent to your registered email address." };
}

async function handleReset(event) {
  const body = parseBody(event);
  const token = String(body.token || "").trim();
  const role = body.role === "partner" ? "partner" : "customer";
  const email = String(body.email || "").trim().toLowerCase();
  const password = String(body.password || "");
  if (!token || !email) throw new ApiError(400, "This reset link is invalid.");
  if (password.length < 6) throw new ApiError(400, "Password must be at least 6 characters.");

  const sb = getAdmin();
  const token_hash = hashToken(token);
  const { data: rows, error } = await sb
    .from("reset_tokens")
    .select("*")
    .eq("token_hash", token_hash)
    .eq("role", role)
    .eq("email", email)
    .is("used_at", null)
    .gt("expires_at", new Date().toISOString())
    .limit(1);
  if (error) throw new ApiError(500, "Could not validate the reset link.");
  const record = rows?.[0];
  if (!record) throw new ApiError(400, "This reset link is invalid or has expired. Please request a new one.");

  const { error: updateErr } = await sb.auth.admin.updateUserById(record.profile_id, { password });
  if (updateErr) throw new ApiError(500, "Could not update the password. Please try again.");

  await sb.from("reset_tokens")
    .update({ used_at: new Date().toISOString() })
    .eq("token_hash", token_hash);

  return { ok: true };
}

module.exports = { handleForgot, handleReset };
