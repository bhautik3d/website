const { ApiError } = require("./http");

function makeSigner(sb) {
  const cache = new Map();
  return async (bucket, path) => {
    if (!bucket || !path) return null;
    const key = `${bucket}:${path}`;
    if (cache.has(key)) return cache.get(key);
    const { data, error } = await sb.storage.from(bucket).createSignedUrl(path, 3600);
    const url = error || !data ? null : data.signedUrl;
    cache.set(key, url);
    return url;
  };
}

async function fetchAll(sb, table, filterFn) {
  const { data, error } = await sb.from(table).select("*").limit(1000);
  if (error) throw new ApiError(500, `Could not load ${table}.`);
  return filterFn ? (data || []).filter(filterFn) : (data || []);
}

function publicProfile(p) {
  return {
    id: p.id,
    role: p.role,
    status: p.status,
    email: p.email,
    company: p.company,
    contact: p.contact,
    phone: p.phone,
    city: p.city,
    address: p.address,
    cin: p.cin,
    gst: p.gst,
    machines: p.machines,
    materials: p.materials,
    certs: p.certs,
    bank: p.bank,
    termsAccepted: !!p.terms_accepted_at,
    termsAcceptedAt: p.terms_accepted_at,
    termsVersion: p.terms_version,
    createdAt: p.created_at,
  };
}

async function shapeProjects(sb, ctx, rows, profiles) {
  const ids = rows.map((r) => r.id);
  const sign = makeSigner(sb);
  const byId = new Map(profiles.map((p) => [p.id, p]));
  const emailById = (id) => byId.get(id)?.email || "";
  const companyById = (id) => byId.get(id)?.company || "";

  const empty = { bids: [], docs: [], messages: [], progress: [] };
  if (!ids.length) return { projects: [], sign };

  const [bidsRes, docsRes, msgsRes, progRes] = await Promise.all([
    sb.from("bids").select("*").in("project_id", ids).order("created_at"),
    sb.from("project_docs").select("*").in("project_id", ids).order("created_at"),
    sb.from("project_messages").select("*").in("project_id", ids).order("created_at"),
    sb.from("project_progress").select("*").in("project_id", ids).order("created_at"),
  ]);
  if (bidsRes.error || docsRes.error || msgsRes.error || progRes.error) {
    throw new ApiError(500, "Could not load project details.");
  }
  const grouped = { ...empty, bids: bidsRes.data || [], docs: docsRes.data || [], messages: msgsRes.data || [], progress: progRes.data || [] };

  const byProject = (list, id) => list.filter((item) => item.project_id === id);
  const role = ctx.profile.role;
  const me = ctx.profile.id;

  const projects = await Promise.all(rows.map(async (row) => {
    const isOwner = row.customer_id === me;
    const isGranted = row.granted_to === me;
    const isAdmin = role === "admin";

    const files = await Promise.all((Array.isArray(row.files) ? row.files : []).map(async (f) => ({
      name: f.name || "",
      tag: f.tag || "",
      path: f.path || "",
      bucket: f.bucket || "rfq-files",
      url: (isAdmin || isOwner || (role === "partner" && !["Delivered", "Closed"].includes(row.status)))
        ? await sign(f.bucket || "rfq-files", f.path)
        : null,
    })));

    let docs = [];
    if (isAdmin) {
      docs = byProject(grouped.docs, row.id);
    } else if (isOwner) {
      docs = byProject(grouped.docs, row.id).filter((d) => d.status === "approved" && d.published_path);
    } else if (isGranted) {
      docs = byProject(grouped.docs, row.id).filter((d) => d.partner_id === me);
    }
    docs = await Promise.all(docs.map(async (d) => {
      const published = (isOwner || isAdmin) && d.status === "approved" && d.published_path;
      const bucket = published ? "customer-evidence" : "qc-docs";
      const path = published ? d.published_path : d.storage_path;
      return {
        id: d.id,
        name: d.name,
        label: d.label,
        from: "partner",
        partnerEmail: emailById(d.partner_id),
        status: d.status,
        note: d.note,
        at: d.created_at,
        bucket,
        path,
        url: await sign(bucket, path),
      };
    }));

    const messages = { customer: [], partner: [] };
    if (isAdmin || isOwner) {
      messages.customer = byProject(grouped.messages, row.id)
        .filter((m) => m.audience === "customer")
        .map((m) => ({ by: m.author_role, text: m.text, at: m.created_at }));
    }
    if (isAdmin || isGranted) {
      messages.partner = byProject(grouped.messages, row.id)
        .filter((m) => m.audience === "partner")
        .map((m) => ({ by: m.author_role, text: m.text, at: m.created_at }));
    }

    let bids = [];
    if (isAdmin) {
      bids = byProject(grouped.bids, row.id);
    } else if (role === "partner") {
      bids = byProject(grouped.bids, row.id).filter((b) => b.partner_id === me);
    }
    bids = bids.map((b) => ({
      email: emailById(b.partner_id),
      company: companyById(b.partner_id),
      price: Number(b.price),
      tooling: Number(b.tooling),
      leadTime: b.lead_time,
      notes: b.notes,
      at: b.created_at,
    }));

    const progress = byProject(grouped.progress, row.id).map((u) => ({
      at: u.created_at,
      by: u.by_name,
      note: u.note,
    }));

    return {
      id: row.id,
      title: row.title,
      customerId: row.customer_id,
      customerEmail: row.customer_email,
      customerRef: row.customer_ref,
      domain: row.domain,
      process: row.process,
      material: row.material,
      qty: row.qty,
      finish: row.finish,
      tolerance: row.tolerance,
      targetDate: row.target_date,
      scope: row.scope,
      status: row.status,
      stageIndex: row.stage_index,
      dfm: row.dfm,
      nda: row.nda,
      address: row.address,
      files,
      quote: row.quote,
      grantedTo: emailById(row.granted_to),
      bids,
      messages,
      docs,
      progress,
      revision: row.revision,
      frozen: row.frozen,
      createdAt: row.created_at,
    };
  }));

  return { projects, sign };
}

async function getBootstrap(ctx) {
  const { sb, profile } = ctx;
  let rows;
  if (profile.role === "customer") {
    const { data, error } = await sb.from("projects").select("*").eq("customer_id", profile.id).order("created_at");
    if (error) throw new ApiError(500, "Could not load your projects.");
    rows = data || [];
  } else if (profile.role === "partner") {
    const { data, error } = await sb.from("projects").select("*").order("created_at");
    if (error) throw new ApiError(500, "Could not load projects.");
    rows = (data || []).filter((r) => r.granted_to === profile.id || !["Delivered", "Closed"].includes(r.status));
  } else {
    const { data, error } = await sb.from("projects").select("*").order("created_at");
    if (error) throw new ApiError(500, "Could not load projects.");
    rows = data || [];
  }

  const refIds = new Set();
  rows.forEach((r) => {
    if (r.customer_id) refIds.add(r.customer_id);
    if (r.granted_to) refIds.add(r.granted_to);
  });
  let profiles = [];
  if (refIds.size) {
    const { data, error } = await sb.from("profiles").select("*").in("id", Array.from(refIds));
    if (error) throw new ApiError(500, "Could not load account references.");
    profiles = data || [];
  }
  if (profile.role === "admin") {
    const { data, error } = await sb.from("profiles").select("*").order("created_at");
    if (error) throw new ApiError(500, "Could not load accounts.");
    profiles = data || [];
  } else if (!profiles.find((p) => p.id === profile.id)) {
    profiles.push(profile);
  }

  const { projects } = await shapeProjects(sb, ctx, rows, profiles);
  const payload = { profile: publicProfile(profile), projects };
  if (profile.role === "admin") {
    payload.customers = profiles.filter((p) => p.role === "customer").map(publicProfile);
    payload.partners = profiles.filter((p) => p.role === "partner").map(publicProfile);
  }
  return payload;
}

module.exports = { getBootstrap, shapeProjects, publicProfile, fetchAll };
