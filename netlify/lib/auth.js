const { ApiError } = require("./http");
const { getAdmin } = require("./supabase");

async function getContext(event, options = {}) {
  const header = event.headers?.authorization || event.headers?.Authorization || "";
  const token = header.replace(/^Bearer\s+/i, "").trim();
  if (!token) throw new ApiError(401, "Please log in to continue.");

  const sb = getAdmin();
  const { data: authData, error: authErr } = await sb.auth.getUser(token);
  if (authErr || !authData?.user) throw new ApiError(401, "Your session has expired. Please log in again.");

  const { data: profile, error: profErr } = await sb
    .from("profiles")
    .select("*")
    .eq("id", authData.user.id)
    .maybeSingle();
  if (profErr) throw new ApiError(500, "Could not load your account profile.");
  if (!profile) throw new ApiError(403, "Account profile not found.");
  if (profile.status === "suspended") {
    throw new ApiError(403, "This account is suspended. Please contact Bhautik 3D.");
  }
  if (options.adminOnly && profile.role !== "admin") {
    throw new ApiError(403, "Admin access is required for this action.");
  }
  if (options.roles && !options.roles.includes(profile.role)) {
    throw new ApiError(403, "This account type cannot perform this action.");
  }
  return { user: authData.user, profile, sb };
}

module.exports = { getContext };
