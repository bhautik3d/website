const crypto = require("crypto");
const nodemailer = require("nodemailer");
const { ApiError } = require("./http");
const { siteUrl } = require("./supabase");

const TOKEN_TTL_MS = 30 * 60 * 1000;

function hashToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function makeToken() {
  return "RT-" + crypto.randomBytes(18).toString("hex").toUpperCase();
}

function buildResetLink(event, token, profile) {
  const url = new URL("reset-password.html", siteUrl(event) + "/");
  url.searchParams.set("token", token);
  url.searchParams.set("role", profile.role);
  url.searchParams.set("email", profile.email);
  return url.toString();
}

async function createResetToken(sb, profile) {
  const token = makeToken();
  const token_hash = hashToken(token);
  // Invalidate previous unused tokens for this account
  await sb.from("reset_tokens")
    .update({ used_at: new Date().toISOString() })
    .eq("profile_id", profile.id)
    .is("used_at", null);

  const { error } = await sb.from("reset_tokens").insert({
    token_hash,
    profile_id: profile.id,
    role: profile.role,
    email: profile.email,
    expires_at: new Date(Date.now() + TOKEN_TTL_MS).toISOString(),
  });
  if (error) throw new ApiError(500, "Could not create a reset token.");
  return token;
}

function getTransport() {
  const host = process.env.SMTP_HOST;
  const port = Number(process.env.SMTP_PORT || 465);
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  const from = process.env.MAIL_FROM || user;
  const secure = String(process.env.SMTP_SECURE || "true") !== "false";
  if (!host || !user || !pass) {
    throw new ApiError(500, "Mail service is not configured. Set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, MAIL_FROM in Netlify.");
  }
  return {
    from,
    transporter: nodemailer.createTransport({ host, port, secure, auth: { user, pass } }),
  };
}

async function sendResetEmail({ email, name, role, resetLink }) {
  const { from, transporter } = getTransport();
  const subject = "Reset your Bhautik 3D Innovations portal password";
  const text = `Hello ${name || ""},\n\nA password reset was requested for your ${role} portal account (${email}).\n\nReset your password using this link:\n${resetLink}\n\nThis link expires in 30 minutes.\nIf you did not request this, please ignore this email.\n\nBhautik 3D Innovations\ninfo@Bhautik3d.in`;
  await transporter.sendMail({
    from,
    to: email,
    subject,
    text,
    html: `<div style="font-family:Arial,sans-serif;line-height:1.6;color:#1f2937">
      <h2 style="margin:0 0 12px">Password Reset Request</h2>
      <p>Hello ${escapeHtml(name || "there")},</p>
      <p>A password reset was requested for your <strong>${escapeHtml(role)}</strong> portal account (<strong>${escapeHtml(email)}</strong>).</p>
      <p><a href="${escapeHtml(resetLink)}" style="display:inline-block;background:#0ea5b7;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none;font-weight:600">Reset Password</a></p>
      <p>If the button does not work, copy this link:<br><a href="${escapeHtml(resetLink)}">${escapeHtml(resetLink)}</a></p>
      <p style="color:#6b7280;font-size:13px">This link expires in 30 minutes. If you did not request this, you can ignore this email.</p>
      <p style="margin-top:18px">Bhautik 3D Innovations<br>info@Bhautik3d.in</p>
    </div>`,
  });
}

function escapeHtml(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function buildWhatsAppLink(profile, resetLink, role) {
  const phone = String(profile.phone || "").replace(/[^\d]/g, "");
  const text = `Hello ${profile.contact || profile.company || ""}, reset your Bhautik 3D ${role || profile.role} portal password using this link: ${resetLink}`;
  return phone
    ? `https://wa.me/${phone}?text=${encodeURIComponent(text)}`
    : `https://wa.me/?text=${encodeURIComponent(text)}`;
}

module.exports = {
  hashToken,
  makeToken,
  buildResetLink,
  createResetToken,
  sendResetEmail,
  buildWhatsAppLink,
  TOKEN_TTL_MS,
};
