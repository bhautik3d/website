const crypto = require("crypto");
const { ApiError, json, parseBody, getRoute, withHandler } = require("../lib/http");
const { getAdmin, getAnon, siteUrl } = require("../lib/supabase");
const { getContext } = require("../lib/auth");
const { getBootstrap, publicProfile } = require("../lib/data");
const { buildResetLink, createResetToken, sendResetEmail, buildWhatsAppLink } = require("../lib/mail");
const { handleForgot, handleReset } = require("../lib/reset");

const STAGES = ["RFQ Submitted", "DFM Review", "Quote Ready", "PO Confirmed", "In Production", "QC/Inspection", "Dispatched", "Delivered"];
const PARTNER_STATUSES = ["Material Procured", "In Machining", "Finishing/Anodizing", "QC Complete", "Ready for Dispatch", "Dispatched"];
const ALL_STATUSES = Array.from(new Set([...STAGES, ...PARTNER_STATUSES, "Accepted", "Needs Info", "Closed"]));
const STAGE_MAP = { "Material Procured": 4, "In Machining": 4, "Finishing/Anodizing": 4, "QC Complete": 5, "Ready for Dispatch": 5, "Dispatched": 6 };

function assert(cond, status, message) {
  if (!cond) throw new ApiError(status, message);
}
function clean(v) {
  return String(v == null ? "" : v).trim();
}
function safeFilename(name) {
  return clean(name).replace(/[\\/\r\n"<>|*?]/g, "_").slice(0, 180);
}
function emailOk(v) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean(v));
}
function stageFor(status) {
  return Math.max(0, STAGES.indexOf(status));
}
function bucketForUpload(bucket, role) {
  if (bucket === "rfq-files") return role === "customer";
  if (bucket === "qc-docs") return role === "partner";
  return false;
}

async function findProject(sb, id) {
  const { data, error } = await sb.from("projects").select("*").eq("id", id).maybeSingle();
  if (error) throw new ApiError(500, "Could not load project.");
  assert(data, 404, "Project not found.");
  return data;
}

async function findProfileByEmail(sb, email, role) {
  const { data, error } = await sb.from("profiles").select("*")
    .eq("email", clean(email).toLowerCase())
    .eq("role", role)
    .maybeSingle();
  if (error) throw new ApiError(500, "Could not load account.");
  return data;
}

async function insertMessage(sb, projectId, audience, ctx, text) {
  const { error } = await sb.from("project_messages").insert({
    project_id: projectId,
    audience,
    author_id: ctx.profile.id,
    author_role: ctx.profile.role,
    text: clean(text),
  });
  if (error) throw new ApiError(500, "Could not post message.");
}

async function insertProgress(sb, projectId, ctx, note) {
  const { error } = await sb.from("project_progress").insert({
    project_id: projectId,
    author_id: ctx.profile.id,
    by_name: ctx.profile.company || ctx.profile.contact || ctx.profile.email,
    note: clean(note),
  });
  if (error) throw new ApiError(500, "Could not post progress update.");
}

function validateProfileFields(body, restrictTo = null) {
  const allowed = restrictTo || ["company", "contact", "phone", "city", "address", "cin", "gst", "machines", "materials", "certs", "bank"];
  const out = {};
  allowed.forEach((k) => {
    if (body[k] !== undefined) out[k] = clean(body[k]).slice(0, 2000);
  });
  return out;
}

async function handleAuth(route, method, event, body) {
  const seg = route.split("/").filter(Boolean); // ['v1','auth','...']
  const action = seg[2];

  if (action === "register" && method === "POST") {
    const role = body.role === "partner" ? "partner" : "customer";
    const company = clean(body.company);
    const contact = clean(body.contact);
    const phone = clean(body.phone);
    const city = clean(body.city);
    const email = clean(body.email).toLowerCase();
    const password = String(body.password || "");
    assert(company && contact && phone && city && email && password, 400, "Please fill in all required fields.");
    assert(emailOk(email), 400, "Please enter a valid email address.");
    assert(password.length >= 6, 400, "Password must be at least 6 characters.");
    assert(body.termsAccepted, 400, `Please read and accept the ${role} Terms & Conditions to register.`);

    const sb = getAdmin();
    const { data: created, error: createErr } = await sb.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { role, company },
    });
    if (createErr) {
      if (/already|registered|exists/i.test(createErr.message)) {
        throw new ApiError(409, "An account with this email already exists. Please log in.");
      }
      throw new ApiError(400, createErr.message || "Could not create account.");
    }

    const { data: profile, error: profErr } = await sb.from("profiles").insert({
      id: created.user.id,
      role,
      email,
      company,
      contact,
      phone,
      city,
      status: "approved",
      terms_accepted_at: new Date().toISOString(),
      terms_version: clean(body.termsVersion) || `${role}-v1`,
    }).select("*").single();
    if (profErr) {
      await sb.auth.admin.deleteUser(created.user.id);
      throw new ApiError(500, "Could not save account profile.");
    }

    const { data: session, error: signErr } = await getAnon().auth.signInWithPassword({ email, password });
    if (signErr || !session?.session) throw new ApiError(500, "Account created. Please log in.");
    return json(200, {
      ok: true,
      token: session.session.access_token,
      refreshToken: session.session.refresh_token,
      profile: publicProfile(profile),
    });
  }

  if (action === "login" && method === "POST") {
    const email = clean(body.email).toLowerCase();
    const password = String(body.password || "");
    assert(emailOk(email) && password, 400, "Enter a valid email and password.");
    const { data: session, error } = await getAnon().auth.signInWithPassword({ email, password });
    if (error || !session?.session) throw new ApiError(401, "Invalid email or password.");
    const sb = getAdmin();
    const { data: profile } = await sb.from("profiles").select("*").eq("id", session.user.id).maybeSingle();
    assert(profile, 403, "Account profile not found.");
    if (profile.status === "suspended") throw new ApiError(403, "This account is suspended. Please contact Bhautik 3D.");
    if (body.role === "admin" && profile.role !== "admin") throw new ApiError(403, "Invalid admin credentials.");
    return json(200, {
      ok: true,
      token: session.session.access_token,
      refreshToken: session.session.refresh_token,
      profile: publicProfile(profile),
    });
  }

  if (action === "session" && method === "GET") {
    const ctx = await getContext(event);
    return json(200, { ok: true, profile: publicProfile(ctx.profile) });
  }

  if (action === "refresh" && method === "POST") {
    const refreshToken = String(body.refreshToken || "").trim();
    assert(refreshToken, 400, "Missing refresh token.");
    const { data: session, error } = await getAnon().auth.refreshSession({ refresh_token: refreshToken });
    if (error || !session?.session) throw new ApiError(401, "Session expired. Please log in again.");
    const sb = getAdmin();
    const { data: profile } = await sb.from("profiles").select("*").eq("id", session.user.id).maybeSingle();
    assert(profile, 403, "Account profile not found.");
    if (profile.status === "suspended") throw new ApiError(403, "This account is suspended. Please contact Bhautik 3D.");
    return json(200, {
      ok: true,
      token: session.session.access_token,
      refreshToken: session.session.refresh_token,
      profile: publicProfile(profile),
    });
  }

  if (action === "logout" && method === "POST") {
    const header = event.headers?.authorization || "";
    const token = header.replace(/^Bearer\s+/i, "").trim();
    if (token) {
      try { await getAdmin().auth.admin.signOut(token); } catch (e) { /* ignore */ }
    }
    return json(200, { ok: true });
  }

  throw new ApiError(404, "Unknown auth endpoint.");
}

async function handleUploads(method, event, body, ctx) {
  assert(method === "POST", 405, "Method not allowed.");
  const bucket = clean(body.bucket);
  assert(bucketForUpload(bucket, ctx.profile.role), 403, "Upload not allowed for this account type.");
  const files = Array.isArray(body.files) ? body.files.slice(0, 20) : [];
  assert(files.length, 400, "No files to upload.");

  const sb = getAdmin();
  const results = [];
  for (const f of files) {
    const name = safeFilename(f.name || "file");
    assert(name, 400, "Invalid file name.");
    assert(!clean(body.projectId) || /^[0-9a-f-]{36}$/i.test(clean(body.projectId)), 400, "Invalid project reference.");
    const prefix = bucket === "qc-docs" ? `${clean(body.projectId)}/${ctx.profile.id}` : ctx.profile.id;
    const path = `${prefix}/${crypto.randomUUID()}-${name}`;
    const { data, error } = await sb.storage.from(bucket).createSignedUploadUrl(path);
    if (error || !data) throw new ApiError(500, "Could not prepare file upload.");
    results.push({ name, tag: clean(f.tag), bucket, path, uploadUrl: data.signedUrl, token: data.token });
  }
  return json(200, { ok: true, uploads: results });
}

async function handleProjects(route, method, event, body, ctx) {
  const seg = route.split("/").filter(Boolean); // ['v1','projects', id?, action?]
  const id = seg[2];
  const action = seg[3];
  const sb = getAdmin();
  const role = ctx.profile.role;

  if (!id && method === "GET") {
    const data = await getBootstrap(ctx);
    return json(200, { ok: true, projects: data.projects });
  }

  if (!id && method === "POST") {
    if (role === "customer") {
      const title = clean(body.title);
      const domain = clean(body.domain);
      const process = clean(body.process);
      const qty = clean(body.qty);
      const scope = clean(body.scope);
      assert(title && domain && process && qty && scope, 400, "Please complete required fields in Step 1.");
      assert(body.nda, 400, "Please agree to NDA/confidentiality terms.");

      const files = (Array.isArray(body.files) ? body.files : []).map((f) => ({
        name: safeFilename(f.name),
        tag: clean(f.tag),
        bucket: "rfq-files",
        path: clean(f.path),
      })).filter((f) => f.name && f.path.startsWith(ctx.profile.id + "/"));

      const { data: project, error } = await sb.from("projects").insert({
        customer_id: ctx.profile.id,
        customer_email: ctx.profile.email,
        customer_ref: "CUST-" + ctx.profile.id.slice(0, 6).toUpperCase(),
        title, domain, process, qty, scope,
        material: clean(body.material),
        finish: clean(body.finish),
        tolerance: clean(body.tolerance),
        target_date: clean(body.targetDate),
        address: clean(body.address),
        dfm: !!body.dfm,
        nda: true,
        files,
        status: "RFQ Submitted",
        stage_index: 0,
        quote: null,
      }).select("*").single();
      if (error) throw new ApiError(500, "Could not submit RFQ.");
      await insertMessage(sb, project.id, "customer", ctx,
        "RFQ received. We will review and respond with next steps.");
      return json(200, { ok: true, id: project.id });
    }

    if (role === "admin") {
      const title = clean(body.title);
      const process = clean(body.process);
      assert(title && process, 400, "Title and process are required.");
      const { data: project, error } = await sb.from("projects").insert({
        customer_id: null,
        customer_email: "",
        customer_ref: clean(body.customerRef) || "INTERNAL",
        title,
        domain: "Industrial",
        process,
        material: clean(body.material),
        qty: clean(body.qty),
        target_date: clean(body.targetDate),
        scope: clean(body.scope),
        status: "RFQ Submitted",
        stage_index: 0,
        nda: true,
      }).select("*").single();
      if (error) throw new ApiError(500, "Could not create project.");
      return json(200, { ok: true, id: project.id });
    }
    throw new ApiError(403, "This account type cannot create projects.");
  }

  assert(id && /^[0-9a-f-]{36}$/i.test(id), 400, "Invalid project ID.");
  const project = await findProject(sb, id);
  const isOwner = project.customer_id === ctx.profile.id;
  const isGranted = project.granted_to === ctx.profile.id;

  if (!action && method === "PATCH") {
    assert(role === "admin", 403, "Admin access is required.");
    const update = {};
    ["title", "customerEmail", "customerRef", "domain", "process", "material", "qty", "finish", "tolerance", "targetDate", "scope"].forEach((k) => {
      if (body[k] !== undefined) update[k === "targetDate" ? "target_date" : k] = clean(body[k]);
    });
    if (body.status !== undefined) {
      assert(ALL_STATUSES.includes(body.status), 400, "Invalid status.");
      update.status = body.status;
      update.stage_index = stageFor(body.status);
    }
    if (Object.keys(update).length) {
      const { error } = await sb.from("projects").update(update).eq("id", id);
      if (error) throw new ApiError(500, "Could not save project details.");
    }
    const note = clean(body.adminNote);
    if (note) {
      await insertMessage(sb, id, "customer", ctx, `Admin query: ${note}`);
      await sb.from("projects").update({ status: "Needs Info", stage_index: stageFor("Needs Info") }).eq("id", id);
    }
    return json(200, { ok: true });
  }

  if (!action && method === "DELETE") {
    assert(role === "admin", 403, "Admin access is required.");
    const docRows = await sb.from("project_docs").select("storage_path, published_path").eq("project_id", id);
    const paths = [
      ...(Array.isArray(project.files) ? project.files.map((f) => ({ bucket: f.bucket || "rfq-files", path: f.path })) : []),
      ...(docRows.data || []).map((d) => ({ bucket: "qc-docs", path: d.storage_path })),
      ...(docRows.data || []).filter((d) => d.published_path).map((d) => ({ bucket: "customer-evidence", path: d.published_path })),
    ];
    for (const bucket of ["rfq-files", "qc-docs", "customer-evidence"]) {
      const list = paths.filter((x) => x.bucket === bucket && x.path).map((x) => x.path);
      if (list.length) {
        try { await sb.storage.from(bucket).remove(list); } catch (e) { /* best effort */ }
      }
    }
    const { error } = await sb.from("projects").delete().eq("id", id);
    if (error) throw new ApiError(500, "Could not delete project.");
    return json(200, { ok: true });
  }

  if (action === "bids" && method === "POST") {
    assert(role === "partner", 403, "Only partners can submit bids.");
    assert(!["Delivered", "Closed"].includes(project.status), 400, "This RFQ is closed.");
    const price = Number(body.price || 0);
    assert(Number.isFinite(price) && price >= 0, 400, "Enter a valid price.");
    const { error } = await sb.from("bids").insert({
      project_id: id,
      partner_id: ctx.profile.id,
      price,
      tooling: Number(body.tooling || 0) || 0,
      lead_time: clean(body.lead),
      notes: clean(body.notes),
    });
    if (error) throw new ApiError(409, "You have already submitted a bid for this RFQ.");
    return json(200, { ok: true });
  }

  if (action === "messages" && method === "POST") {
    const audience = body.audience === "partner" ? "partner" : "customer";
    const text = clean(body.text);
    assert(text, 400, "Enter a message.");
    if (role === "customer") assert(isOwner && audience === "customer", 403, "Not allowed.");
    else if (role === "partner") assert(isGranted && audience === "partner", 403, "Not allowed.");
    await insertMessage(sb, id, audience, ctx, text);
    return json(200, { ok: true });
  }

  if (action === "progress" && method === "POST") {
    assert(role === "partner" && isGranted, 403, "Not allowed.");
    const status = clean(body.status);
    assert(PARTNER_STATUSES.includes(status), 400, "Invalid status.");
    const note = clean(body.note);
    const update = { status };
    if (STAGE_MAP[status] != null) update.stage_index = STAGE_MAP[status];
    const { error } = await sb.from("projects").update(update).eq("id", id);
    if (error) throw new ApiError(500, "Could not update status.");
    await insertProgress(sb, id, ctx, note || `Status updated to ${status}`);
    return json(200, { ok: true });
  }

  if (action === "docs" && method === "POST") {
    assert(role === "partner" && isGranted, 403, "Not allowed.");
    const path = clean(body.path);
    assert(path.startsWith(`${id}/${ctx.profile.id}/`), 403, "Invalid document path.");
    const label = clean(body.label) || "Document";
    const name = safeFilename(body.name) || label;
    const { error } = await sb.from("project_docs").insert({
      project_id: id,
      partner_id: ctx.profile.id,
      name,
      label,
      storage_path: path,
      status: "pending",
      note: "Awaiting admin review before customer visibility.",
    });
    if (error) throw new ApiError(500, "Could not upload document.");
    return json(200, { ok: true });
  }

  if (action === "docs" && seg[4] && method === "PATCH") {
    assert(role === "admin", 403, "Admin access is required.");
    const docId = seg[4];
    const { data: doc, error: docErr } = await sb.from("project_docs").select("*").eq("id", docId).eq("project_id", id).maybeSingle();
    if (docErr || !doc) throw new ApiError(404, "Document not found.");
    const act = body.action;
    assert(["approve", "replace", "reject"].includes(act), 400, "Invalid document action.");

    if (act === "reject") {
      await sb.from("project_docs").update({
        status: "rejected",
        note: "Rejected. Resubmission requested (sanitize letterhead/signage).",
      }).eq("id", docId);
      return json(200, { ok: true });
    }

    const base = safeFilename(doc.name);
    const publishedName = act === "replace" ? `Bhautik3D-${base}` : base;
    const publishedPath = `${id}/${docId}-${publishedName}`;
    const { data: blob, error: dlErr } = await sb.storage.from("qc-docs").download(doc.storage_path);
    if (dlErr || !blob) throw new ApiError(500, "Could not read the uploaded document.");
    const { error: ulErr } = await sb.storage.from("customer-evidence").upload(publishedPath, blob, {
      contentType: blob.type || "application/octet-stream",
      upsert: true,
    });
    if (ulErr) throw new ApiError(500, "Could not publish the sanitized document.");
    const { error: upErr } = await sb.from("project_docs").update({
      status: "approved",
      published_path: publishedPath,
      note: act === "replace" ? "Replaced by Bhautik 3D branded document." : "Approved for customer view.",
    }).eq("id", docId);
    if (upErr) throw new ApiError(500, "Could not update document status.");
    return json(200, { ok: true });
  }

  if (action === "award" && method === "POST") {
    assert(role === "admin", 403, "Admin access is required.");
    const partner = await findProfileByEmail(sb, body.email, "partner");
    assert(partner, 404, "Partner account not found.");
    const { error } = await sb.from("projects").update({
      granted_to: partner.id,
      status: "PO Confirmed",
      stage_index: stageFor("PO Confirmed"),
    }).eq("id", id);
    if (error) throw new ApiError(500, "Could not award project.");
    const { data: bid } = await sb.from("bids").select("price").eq("project_id", id).eq("partner_id", partner.id).maybeSingle();
    await insertProgress(sb, id, ctx, `Job awarded to partner (${partner.email}).`);
    return json(200, { ok: true, basePrice: Number(bid?.price || 0) });
  }

  if (action === "publish-quote" && method === "POST") {
    assert(role === "admin", 403, "Admin access is required.");
    const amount = Number(body.amount || 0);
    assert(Number.isFinite(amount) && amount > 0, 400, "Enter a valid quote amount.");
    const quote = { amount, currency: "INR", note: "Quote from Bhautik 3D Innovations." };
    const { error } = await sb.from("projects").update({
      quote,
      status: "Quote Ready",
      stage_index: stageFor("Quote Ready"),
    }).eq("id", id);
    if (error) throw new ApiError(500, "Could not publish quote.");
    await insertMessage(sb, id, "customer", ctx, `Quote published: INR ${amount.toFixed(2)}. Please review and confirm PO.`);
    return json(200, { ok: true });
  }

  if (action === "publish-status" && method === "POST") {
    assert(role === "admin", 403, "Admin access is required.");
    const { data: prog } = await sb.from("project_progress").select("note").eq("project_id", id).order("created_at").limit(1);
    const last = prog?.[0]?.note || "";
    await insertMessage(sb, id, "customer", ctx, `Status update: ${project.status}. ${last}`.trim());
    return json(200, { ok: true });
  }

  if (action === "freeze" && method === "POST") {
    assert(role === "admin", 403, "Admin access is required.");
    const nextRev = project.revision === "Rev A" ? "Rev B" : (project.revision === "Rev B" ? "Rev C" : "Rev+");
    const { error } = await sb.from("projects").update({
      revision: nextRev,
      frozen: true,
      status: "DFM Review",
      stage_index: stageFor("DFM Review"),
    }).eq("id", id);
    if (error) throw new ApiError(500, "Could not freeze production.");
    await insertMessage(sb, id, "partner", ctx, `Revision updated to ${nextRev}. Production frozen. Acknowledge ${nextRev} before resuming.`);
    await insertMessage(sb, id, "customer", ctx, `Drawing revision ${nextRev} received. Engineering review in progress.`);
    return json(200, { ok: true, revision: nextRev });
  }

  if (action === "unfreeze" && method === "POST") {
    assert(role === "admin", 403, "Admin access is required.");
    const { error } = await sb.from("projects").update({
      frozen: false,
      status: "In Production",
      stage_index: stageFor("In Production"),
    }).eq("id", id);
    if (error) throw new ApiError(500, "Could not resume production.");
    await insertMessage(sb, id, "partner", ctx, `${project.revision || "Revision"} acknowledged. Resume production.`);
    return json(200, { ok: true });
  }

  if (action === "ack-revision" && method === "POST") {
    assert(role === "partner" && isGranted, 403, "Not allowed.");
    const { error } = await sb.from("projects").update({ frozen: false }).eq("id", id);
    if (error) throw new ApiError(500, "Could not acknowledge revision.");
    await insertProgress(sb, id, ctx, `Partner acknowledged ${project.revision || "revision"} and resumed.`);
    return json(200, { ok: true });
  }

  throw new ApiError(404, "Unknown project endpoint.");
}

async function handleAccounts(route, method, event, body, ctx) {
  assert(ctx.profile.role === "admin", 403, "Admin access is required.");
  const seg = route.split("/").filter(Boolean); // ['v1','accounts', id?, action?]
  const id = seg[2];
  const action = seg[3];
  const sb = getAdmin();

  if (!id && method === "GET") {
    const { data, error } = await sb.from("profiles").select("*").order("created_at");
    if (error) throw new ApiError(500, "Could not load accounts.");
    return json(200, {
      ok: true,
      customers: (data || []).filter((p) => p.role === "customer").map(publicProfile),
      partners: (data || []).filter((p) => p.role === "partner").map(publicProfile),
    });
  }

  assert(id && /^[0-9a-f-]{36}$/i.test(id), 400, "Invalid account ID.");
  const { data: target, error } = await sb.from("profiles").select("*").eq("id", id).maybeSingle();
  if (error || !target) throw new ApiError(404, "Account not found.");
  assert(target.role !== "admin", 403, "Admin accounts cannot be edited here.");

  if (!action && method === "PATCH") {
    const update = {};
    ["company", "contact", "phone", "city", "address", "cin", "gst", "machines", "materials", "certs", "bank", "status"].forEach((k) => {
      if (body[k] !== undefined) update[k] = clean(body[k]);
    });
    if (update.status) assert(["approved", "pending", "suspended"].includes(update.status), 400, "Invalid status.");
    const newEmail = body.email !== undefined ? clean(body.email).toLowerCase() : null;
    if (newEmail) {
      assert(emailOk(newEmail), 400, "Enter a valid email address.");
      const existing = await findProfileByEmail(sb, newEmail, target.role);
      assert(!existing || existing.id === id, 409, "Another account already uses this email.");
      const { error: authErr } = await sb.auth.admin.updateUserById(id, { email: newEmail });
      if (authErr) throw new ApiError(500, "Could not update the login email.");
      update.email = newEmail;
    }
    const { error: upErr } = await sb.from("profiles").update(update).eq("id", id);
    if (upErr) throw new ApiError(500, "Could not save account details.");
    if (update.email && update.email !== target.email) {
      await sb.from("projects").update({ customer_email: update.email }).eq("customer_id", id);
    }
    return json(200, { ok: true });
  }

  if (!action && method === "DELETE") {
    if (!body.confirm) throw new ApiError(400, "Confirmation is required.");
    const { error: delErr } = await sb.auth.admin.deleteUser(id);
    if (delErr) throw new ApiError(500, "Could not delete account.");
    return json(200, { ok: true });
  }

  if (action === "reset-link" && method === "POST") {
    const channel = body.channel === "whatsapp" ? "whatsapp" : "email";
    const token = await createResetToken(sb, target);
    const link = buildResetLink(event, token, target);
    if (channel === "email") {
      await sendResetEmail({
        email: target.email,
        name: target.contact || target.company || "",
        role: target.role,
        resetLink: link,
      });
      return json(200, { ok: true });
    }
    return json(200, { ok: true, whatsappUrl: buildWhatsAppLink(target, link, target.role) });
  }

  throw new ApiError(404, "Unknown account endpoint.");
}

exports.handler = withHandler(async (event) => {
  const method = event.httpMethod;
  let route = getRoute(event);
  if (!route.startsWith("/v1/")) route = "/v1" + (route.startsWith("/") ? route : "/" + route);
  const seg = route.split("/").filter(Boolean);
  const body = ["GET", "DELETE"].includes(method) && !event.body ? {} : parseBody(event);

  // Public auth & password-reset endpoints
  if (seg[0] === "v1" && seg[1] === "auth") return handleAuth(route, method, event, body);
  if (route === "/v1/forgot-password" && method === "POST") return json(200, await handleForgot(event));
  if (route === "/v1/reset-password" && method === "POST") return json(200, await handleReset(event));

  // Authenticated endpoints
  const ctx = await getContext(event);
  if (route === "/v1/profile" && method === "PATCH") {
    assert(ctx.profile.role === "partner", 403, "Only partners can edit this profile.");
    const update = validateProfileFields(body);
    const { error } = await ctx.sb.from("profiles").update(update).eq("id", ctx.profile.id);
    if (error) throw new ApiError(500, "Could not save profile.");
    return json(200, { ok: true });
  }
  if (route === "/v1/bootstrap" && method === "GET") return json(200, { ok: true, ...(await getBootstrap(ctx)) });
  if (seg[0] === "v1" && seg[1] === "uploads") return handleUploads(method, event, body, ctx);
  if (seg[0] === "v1" && seg[1] === "projects") return handleProjects(route, method, event, body, ctx);
  if (seg[0] === "v1" && seg[1] === "accounts") return handleAccounts(route, method, event, body, ctx);

  throw new ApiError(404, "Unknown endpoint.");
});
