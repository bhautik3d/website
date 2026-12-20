const nodemailer = require("nodemailer");

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

function json(statusCode, body) {
  return { statusCode, headers: CORS, body: JSON.stringify(body) };
}

function isEmail(v) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v || "").trim());
}

function normalizePhone(v) {
  return String(v || "").replace(/[\s\-()]/g, "").trim();
}

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return { statusCode: 204, headers: CORS, body: "" };
  if (event.httpMethod !== "POST") return json(405, { ok: false, error: "Method not allowed" });

  try {
    const body = JSON.parse(event.body || "{}");
    const role = body.role === "partner" ? "partner" : "customer";
    const email = String(body.email || "").trim().toLowerCase();
    const phone = normalizePhone(body.phone);
    const resetLink = String(body.resetLink || "").trim();
    const name = String(body.name || "").trim();

    if (!isEmail(email)) return json(400, { ok: false, error: "Valid email is required." });
    if (!phone || phone.length < 8) return json(400, { ok: false, error: "Contact number is required." });
    if (!resetLink.startsWith("http")) return json(400, { ok: false, error: "Reset link is required." });

    const host = process.env.SMTP_HOST;
    const port = Number(process.env.SMTP_PORT || 465);
    const user = process.env.SMTP_USER;
    const pass = process.env.SMTP_PASS;
    const from = process.env.MAIL_FROM || user;
    const secure = String(process.env.SMTP_SECURE || "true") !== "false";

    if (!host || !user || !pass) {
      return json(500, { ok: false, error: "Mail service is not configured. Please set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, MAIL_FROM in Netlify." });
    }

    const transporter = nodemailer.createTransport({
      host,
      port,
      secure,
      auth: { user, pass },
    });

    const subject = "Reset your Bhautik 3D Innovations portal password";
    const text = `Hello ${name || ""},\n\nA password reset was requested for your ${role} portal account (${email}).\n\nReset your password using this link:\n${resetLink}\n\nIf you did not request this, please ignore this email.\n\nBhautik 3D Innovations\ninfo@Bhautik3d.in`;

    await transporter.sendMail({
      from,
      to: email,
      subject,
      text,
      html: `<div style="font-family:Arial,sans-serif;line-height:1.6;color:#1f2937">
        <h2 style="margin:0 0 12px">Password Reset Request</h2>
        <p>Hello ${name || "there"},</p>
        <p>A password reset was requested for your <strong>${role}</strong> portal account (<strong>${email}</strong>).</p>
        <p><a href="${resetLink}" style="display:inline-block;background:#0ea5b7;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none;font-weight:600">Reset Password</a></p>
        <p>If the button does not work, copy this link:<br><a href="${resetLink}">${resetLink}</a></p>
        <p style="color:#6b7280;font-size:13px">If you did not request this, you can ignore this email.</p>
        <p style="margin-top:18px">Bhautik 3D Innovations<br>info@Bhautik3d.in</p>
      </div>`,
    });

    return json(200, { ok: true });
  } catch (err) {
    console.error(err);
    return json(500, { ok: false, error: "Failed to send reset email." });
  }
};
