(function () {
  "use strict";

  const root = document.documentElement;
  const $ = (sel, ctx = document) => ctx.querySelector(sel);
  const $$ = (sel, ctx = document) => Array.from(ctx.querySelectorAll(sel));

  /* ---------- Backend API state (Supabase via Netlify Functions) ---------- */
  const API = "/api/v1";
  const TOKEN_KEY = "b3d_access_token";
  const REFRESH_KEY = "b3d_refresh_token";
  let STATE = { token: null, refreshToken: null, profile: null, projects: [], customers: [], partners: [] };

  function getToken() {
    if (STATE.token) return STATE.token;
    try { return localStorage.getItem(TOKEN_KEY) || null; } catch (e) { return null; }
  }
  function getRefreshToken() {
    if (STATE.refreshToken) return STATE.refreshToken;
    try { return localStorage.getItem(REFRESH_KEY) || null; } catch (e) { return null; }
  }
  function setToken(token, refreshToken) {
    STATE.token = token || null;
    STATE.refreshToken = refreshToken || null;
    try {
      if (token) localStorage.setItem(TOKEN_KEY, token); else localStorage.removeItem(TOKEN_KEY);
      if (refreshToken) localStorage.setItem(REFRESH_KEY, refreshToken); else localStorage.removeItem(REFRESH_KEY);
    } catch (e) {}
  }
  function clearToken() {
    STATE.token = null; STATE.refreshToken = null;
    try { localStorage.removeItem(TOKEN_KEY); localStorage.removeItem(REFRESH_KEY); } catch (e) {}
  }
  function clearState() {
    clearToken();
    STATE.profile = null; STATE.projects = []; STATE.customers = []; STATE.partners = [];
  }
  async function request(path, opts = {}) {
    const headers = { ...(opts.headers || {}) };
    const token = getToken();
    if (token) headers.Authorization = "Bearer " + token;
    const hasBody = opts.body !== undefined && opts.body !== null;
    const isJson = hasBody && !(opts.body instanceof FormData);
    if (isJson) headers["Content-Type"] = "application/json";
    const resp = await fetch(API + path, {
      ...opts,
      headers,
      body: isJson ? JSON.stringify(opts.body) : (hasBody ? opts.body : undefined),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || data.ok === false) throw new Error(data.error || "Request failed. Please try again.");
    return data;
  }
  async function api(path, opts = {}) {
    try {
      return await request(path, opts);
    } catch (err) {
      if (!(err instanceof Error) || !/session has expired/i.test(err.message)) throw err;
      const refreshToken = getRefreshToken();
      if (!refreshToken) { clearState(); throw err; }
      try {
        const refreshed = await request("/auth/refresh", { method: "POST", body: { refreshToken } });
        setToken(refreshed.token, refreshed.refreshToken);
        return await request(path, opts);
      } catch (e) {
        clearState();
        throw e;
      }
    }
  }
  async function refreshData() {
    if (!getToken()) { clearState(); return STATE; }
    try {
      const data = await api("/bootstrap");
      STATE.profile = data.profile || null;
      STATE.projects = data.projects || [];
      STATE.customers = data.customers || [];
      STATE.partners = data.partners || [];
    } catch (err) {
      if (/session has expired|please log in/i.test(err.message || "")) clearState();
      throw err;
    }
    return STATE;
  }
  async function mutate(method, path, body) {
    const data = await api(path, { method, body });
    await refreshData();
    return data;
  }
  async function uploadFiles(files, bucket, tagsFn, projectId) {
    const list = Array.from(files || []);
    if (!list.length) return [];
    const signed = await api("/uploads/sign", {
      method: "POST",
      body: {
        bucket,
        projectId: projectId || undefined,
        files: list.map((f, i) => ({ name: f.name, tag: tagsFn ? tagsFn(f, i) : "" })),
      },
    });
    const meta = [];
    for (let i = 0; i < list.length; i++) {
      const u = signed.uploads[i];
      const fd = new FormData();
      fd.append("cacheControl", "3600");
      fd.append("", list[i], list[i].name);
      const resp = await fetch(u.uploadUrl, { method: "PUT", body: fd });
      if (!resp.ok) throw new Error("Upload failed for " + list[i].name);
      meta.push({ name: u.name, tag: u.tag, bucket: u.bucket, path: u.path });
    }
    return meta;
  }
  function fileLink(f) {
    return f && f.url
      ? ` <a class="link-btn" href="${esc(f.url)}" target="_blank" rel="noopener noreferrer">Download</a>`
      : "";
  }

  /* ---------- Theme: palette + mode ---------- */
  const DEFAULT_PALETTE = root.getAttribute("data-default-theme") || "ignition";
  const THEME_KEY = root.getAttribute("data-theme-key") || "b3d-theme";
  const PALETTES = {
    ignition: { label: "Ignition", dot: "#ed7d31" },
    hydrogen: { label: "Hydrogen", dot: "#22d3ee" },
    eco:      { label: "Eco",      dot: "#22c55e" },
  };

  const palettesList = Object.keys(PALETTES);

  const getStored = () => {
    let raw;
    try { raw = localStorage.getItem(THEME_KEY); } catch (e) {}
    if (!raw) return { palette: DEFAULT_PALETTE, mode: "light" };
    if (raw === "dark" || raw === "light") return { palette: DEFAULT_PALETTE, mode: raw };
    try {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.p && palettesList.includes(parsed.p)) {
        return { palette: parsed.p, mode: parsed.m === "light" ? "light" : "dark" };
      }
    } catch (e) {}
    return { palette: DEFAULT_PALETTE, mode: "light" };
  };

  function updatePickerUI(palette, mode) {
    const s = $(".theme-picker__swatch");
    if (s) s.style.background = PALETTES[palette]?.dot || "#ed7d31";
    const mt = $(".theme-picker__toggle");
    if (mt) mt.setAttribute("aria-checked", mode === "dark");
    $$(".theme-option").forEach(function (opt) {
      opt.setAttribute("aria-selected", String(opt.getAttribute("data-theme") === palette));
    });
  }

  const applyTheme = (palette, mode) => {
    root.setAttribute("data-theme", palette);
    const isDark = mode === "dark";
    root.classList.toggle("theme-dark", isDark);
    root.classList.toggle("theme-light", !isDark);
    try { localStorage.setItem(THEME_KEY, JSON.stringify({ p: palette, m: mode })); } catch (e) {}
    updatePickerUI(palette, mode);
  };

  applyTheme(getStored().palette, getStored().mode);

  /* ---------- Theme picker UI ---------- */
  const picker = $(".theme-picker");
  const trigger = $(".theme-picker__trigger");
  const dropdown = $(".theme-picker__dropdown");

  const closePicker = () => {
    picker.classList.remove("is-open");
    if (trigger) trigger.setAttribute("aria-expanded", "false");
  };

  if (trigger && dropdown) {
    trigger.addEventListener("click", (e) => {
      e.stopPropagation();
      const open = picker.classList.toggle("is-open");
      trigger.setAttribute("aria-expanded", String(open));
    });

    $$(".theme-option").forEach((opt) => {
      opt.addEventListener("click", () => {
        const pal = opt.getAttribute("data-theme");
        applyTheme(pal, getStored().mode);
        closePicker();
      });
    });

    const modeToggle = $(".theme-picker__toggle");
    if (modeToggle) {
      modeToggle.addEventListener("click", () => {
        const cur = getStored();
        applyTheme(cur.palette, cur.mode === "dark" ? "light" : "dark");
      });
    }

    document.addEventListener("click", (e) => {
      if (picker && !picker.contains(e.target)) closePicker();
    });
  }

  /* ---------- Nav: scrolled state, mobile menu ---------- */
  const nav = $("#nav");
  const menuButton = $("#menuButton");
  const navLinks = $("#navLinks");

  /* ---------- Password visibility toggles ---------- */
  document.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-toggle-password]");
    if (!btn) return;
    const id = btn.getAttribute("data-toggle-password");
    const input = id ? document.getElementById(id) : btn.parentElement?.querySelector("input");
    if (!input) return;
    const show = input.type === "password";
    input.type = show ? "text" : "password";
    btn.classList.toggle("is-on", show);
    btn.setAttribute("aria-pressed", String(show));
    btn.setAttribute("aria-label", show ? "Hide password" : "Show password");
  });

  /* ---------- Forgot / Reset Password ---------- */
  const forgotForm = $("#forgotForm");
  if (forgotForm) {
    const roleParam = getParam("role");
    if (roleParam && $("#forgot_role")) $("#forgot_role").value = roleParam === "partner" ? "partner" : "customer";
    forgotForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const role = $("#forgot_role").value;
      const email = $("#forgot_email").value.trim().toLowerCase();
      const phoneRaw = ($("#forgot_phone")?.value || "").trim();
      const phone = phoneRaw.replace(/[\s\-()]/g, "");
      const note = $("#forgotNote");
      const result = $("#forgotResult");
      const submitBtn = forgotForm.querySelector('button[type="submit"]');
      if (!emailOk(email)) { note.className="form-note is-error"; note.textContent="Enter a valid registered email."; if(result) result.style.display="none"; return; }
      if (!phone || phone.length < 8) { note.className="form-note is-error"; note.textContent="Enter the registered contact number."; if(result) result.style.display="none"; return; }

      if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = "Sending..."; }
      note.className="form-note"; note.textContent="Checking account details...";
      try {
        const data = await api("/forgot-password", {
          method: "POST",
          body: { role, email, phone },
        });
        note.className="form-note is-success"; note.textContent=data.message || "If these details match our records, a reset link has been sent.";
        if (result) {
          result.style.display="block";
          result.innerHTML = `<strong>Check your inbox.</strong><br><span style="color:var(--muted);font-size:.85rem">If the details match our records, a password reset link has been sent to ${esc(email)}. The link expires in 30 minutes.</span>`;
        }
        forgotForm.reset();
      } catch (err) {
        note.className="form-note is-error"; note.textContent=err.message || "Could not send reset link.";
        if (result) result.style.display="none";
      } finally {
        if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = "Send Reset Link"; }
      }
    });
  }

  const resetForm = $("#resetForm");
  if (resetForm) {
    const token = getParam("token");
    const role = (getParam("role")==="partner") ? "partner" : "customer";
    const email = getParam("email").trim().toLowerCase();
    const note = $("#resetNote");
    const lead = $("#resetLead");
    if (lead) lead.textContent = email ? `Set a new password for ${email} (${role} account).` : "Enter your new password below.";
    if (!token || !email) {
      if (note) { note.className="form-note is-error"; note.textContent="This reset link is invalid. Please request a new one."; }
      resetForm.querySelectorAll("input,button").forEach(el=>{ if(el.type!=="button") el.disabled=true; });
    } else {
      resetForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const pass = $("#reset_password").value;
        const pass2 = $("#reset_password2").value;
        if (pass.length < 6) { note.className="form-note is-error"; note.textContent="Password must be at least 6 characters."; return; }
        if (pass !== pass2) { note.className="form-note is-error"; note.textContent="Passwords do not match."; return; }
        const submitBtn = resetForm.querySelector('button[type="submit"]');
        if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = "Updating..."; }
        try {
          await api("/reset-password", { method: "POST", body: { token, role, email, password: pass } });
          note.className="form-note is-success"; note.textContent="Password updated successfully. You can now log in.";
          resetForm.reset();
          setTimeout(() => { window.location.href = role === "partner" ? "partner.html" : "customer.html"; }, 1200);
        } catch (err) {
          note.className="form-note is-error"; note.textContent = err.message || "Could not update password.";
        } finally {
          if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = "Update Password"; }
        }
      });
    }
  }


  const onScroll = () => {
    if (nav) nav.classList.toggle("is-scrolled", window.scrollY > 12);
    const prog = $("#scrollProgress");
    if (prog) {
      const h = document.documentElement;
      const scrolled = h.scrollTop / (h.scrollHeight - h.clientHeight);
      prog.style.width = (scrolled * 100).toFixed(2) + "%";
    }
    const toTop = $("#toTop");
    if (toTop) toTop.classList.toggle("is-visible", window.scrollY > 600);
  };
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  if (menuButton && navLinks) {
    menuButton.addEventListener("click", () => {
      const open = navLinks.classList.toggle("is-open");
      menuButton.setAttribute("aria-expanded", String(open));
    });
    navLinks.addEventListener("click", (e) => {
      if (e.target.closest("a")) {
        navLinks.classList.remove("is-open");
        menuButton.setAttribute("aria-expanded", "false");
      }
    });
  }

  if ($("#toTop")) {
    $("#toTop").addEventListener("click", (e) => {
      e.preventDefault();
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
  }

  /* ---------- Reveal on scroll ---------- */
  const revealEls = $$(".reveal");
  if ("IntersectionObserver" in window && revealEls.length) {
    const io = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add("is-in");
          io.unobserve(entry.target);
        }
      });
    }, { threshold: 0.12, rootMargin: "0px 0px -8% 0px" });
    revealEls.forEach((el) => io.observe(el));
  } else {
    revealEls.forEach((el) => el.classList.add("is-in"));
  }

  /* ---------- Animated counters ---------- */
  const counters = $$(".stat__num[data-count]");
  const animateCount = (el) => {
    const target = parseInt(el.dataset.count, 10);
    const dur = 1200;
    const start = performance.now();
    const step = (now) => {
      const p = Math.min((now - start) / dur, 1);
      const eased = 1 - Math.pow(1 - p, 3);
      el.textContent = Math.round(eased * target);
      if (p < 1) requestAnimationFrame(step);
      else el.textContent = target;
    };
    requestAnimationFrame(step);
  };
  if (counters.length && "IntersectionObserver" in window) {
    const cio = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          animateCount(entry.target);
          cio.unobserve(entry.target);
        }
      });
    }, { threshold: 0.6 });
    counters.forEach((c) => cio.observe(c));
  } else {
    counters.forEach((c) => (c.textContent = c.dataset.count));
  }

  /* ---------- Active nav link highlight (scroll spy) ---------- */
  const sections = $$("main section[id]");
  const navLinkEls = $$(".nav__link[href^='#']");
  if ("IntersectionObserver" in window && sections.length) {
    const spy = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          const id = entry.target.id;
          navLinkEls.forEach((a) => {
            const active = a.getAttribute("href") === "#" + id;
            a.classList.toggle("nav__link--active", active);
            a.setAttribute("aria-current", active ? "true" : "false");
          });
        }
      });
    }, { rootMargin: "-40% 0px -55% 0px" });
    sections.forEach((s) => spy.observe(s));
  }

  /* ---------- Year in footer ---------- */
  const yearEl = $("#year");
  if (yearEl) yearEl.textContent = new Date().getFullYear();

  /* ---------- Contact form ---------- */
  const form = $("#enquiryForm");
  const formNote = $("#formNote");
  const whatsappQuick = $("#whatsappQuick");
  const interestSelect = $("#interest");

  document.addEventListener("click", (e) => {
    const link = e.target.closest("[data-interest]");
    if (!link || !interestSelect) return;
    const interest = link.getAttribute("data-interest");
    if (interest) interestSelect.value = interest;
  });

  if (form) {
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const name = $("#name").value.trim();
      const company = $("#company").value.trim();
      const email = $("#email").value.trim();
      const phone = $("#phone").value.trim();
      const interest = $("#interest").value.trim();
      const message = $("#message").value.trim();

      const missing = [];
      if (!name) missing.push("name");
      if (!company) missing.push("organisation");
      if (!email) missing.push("email");
      if (!interest) missing.push("area of interest");
      if (!message) missing.push("requirement");
      const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

      if (missing.length || (email && !emailOk)) {
        formNote.className = "form-note is-error";
        formNote.textContent = !emailOk && email
          ? "Please enter a valid email address."
          : "Please complete the required fields: " + missing.join(", ") + ".";
        return;
      }

      const subject = "Website Enquiry - " + interest + " - " + company;
      const body = [
        "Name: " + name,
        "Organisation: " + company,
        "Email: " + email,
        "Phone: " + (phone || "Not provided"),
        "Area of Interest: " + interest,
        "",
        "Brief Description of Requirement:",
        message
      ].join("\n");

      if (whatsappQuick) {
        whatsappQuick.href = "https://wa.me/918122540431?text=" + encodeURIComponent("Hi Bhautik 3D, I would like to discuss: " + interest + ". " + message.slice(0, 180));
      }

      const mailto = "mailto:info@Bhautik3d.in?subject=" + encodeURIComponent(subject) + "&body=" + encodeURIComponent(body);
      formNote.className = "form-note is-success";
      formNote.textContent = "Your email draft is ready. Please send it from your email app.";
      window.location.href = mailto;
    });
  }



  /* ---------- Portal data access (cached from Supabase) ---------- */
  const getParam = (name) => { try { return new URLSearchParams(location.search).get(name) || ""; } catch(e) { return ""; } };
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
  const fmtDate = (iso) => { if (!iso) return "-"; try { return new Date(iso).toLocaleDateString("en-IN",{day:"2-digit",month:"short",year:"numeric"}); } catch(e){ return iso; } };
  const emailOk = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);

  function loadProjects(){ return STATE.projects; }
  function loadCustomers(){ return STATE.customers; }
  function loadPartners(){ return STATE.partners; }
  function currentCustomer(){ return STATE.profile && STATE.profile.role === "customer" ? STATE.profile : null; }
  function currentPartner(){ return STATE.profile && STATE.profile.role === "partner" ? STATE.profile : null; }

  const STAGES = ["RFQ Submitted","DFM Review","Quote Ready","PO Confirmed","In Production","QC/Inspection","Dispatched","Delivered"];

  function statusPill(status) {
    const s = (status||"").toLowerCase();
    let cls = "status-pill";
    if (s.includes("delivered") || s.includes("approved") || s.includes("complete") || s.includes("granted")) cls += " status-pill--good";
    else if (s.includes("hold") || s.includes("pending") || s.includes("frozen") || s.includes("reject") || s.includes("review")) cls += " status-pill--warn";
    else if (s.includes("closed") || s.includes("suspend")) cls += " status-pill--muted";
    return `<span class="${cls}">${esc(status||"-")}</span>`;
  }

  /* ---------- Customer Portal ---------- */
  const custRegForm = $("#customerRegisterForm");
  const custLoginForm = $("#customerLoginForm");
  const custApp = $("#customerApp");

  function showCustomerApp(cust){
    if(!custApp) return;
    custApp.classList.add("is-active");
    $("#custUserLabel").textContent = `${cust.company} (${cust.email})`;
    renderCustomerDashboard(); renderCustomerProjectDetail(); renderCustomerMessages();
  }
  function switchCustView(name){
    $$("#customerApp .portal-nav__item[data-cview]").forEach(b=>b.classList.toggle("is-active", b.dataset.cview===name));
    $$("#customerApp .portal-view").forEach(v=>v.classList.toggle("is-active", v.id === "cview-"+name));
  }
  $$("#customerApp .portal-nav__item[data-cview]").forEach(btn=>btn.addEventListener("click",()=>switchCustView(btn.dataset.cview)));
  const goNew = $("#goNewProject"); if(goNew) goNew.addEventListener("click",()=>switchCustView("new-project"));
  function customerProjects(){ const c=currentCustomer(); if(!c) return []; return loadProjects().filter(p=>p.customerEmail===c.email); }

  function renderCustomerDashboard(){
    const c=currentCustomer(); if(!c) return;
    const ps = customerProjects();
    const active = ps.filter(p=>!["Delivered","Closed"].includes(p.status));
    const pending = ps.filter(p=>p.status==="Quote Ready" || p.status==="RFQ Submitted");
    $("#kpiActive").textContent = String(active.length);
    $("#kpiQuotes").textContent = String(pending.length);
    const qCount = ps.reduce((n,p)=>n + (p.messages?.customer||[]).filter(m=>m.by==="admin" && !m.seen).length,0);
    $("#kpiQueries").textContent = String(qCount);
    $("#kpiOntime").textContent = ps.length ? "100%" : "-";
    const tbody = $("#custProjectsTable");
    if(!ps.length){ tbody.innerHTML = '<tr><td colspan="6" style="color:var(--muted);padding:16px">No projects yet. Submit your first RFQ.</td></tr>'; return; }
    tbody.innerHTML = ps.slice().reverse().map(p=>`<tr>
      <td><strong>${esc(p.id.slice(-8))}</strong></td>
      <td>${esc(p.title)}</td><td>${esc(p.process||"-")}</td>
      <td>${statusPill(p.status)}</td><td>${esc(p.targetDate||"-")}</td>
      <td><button class="link-btn" data-copen="${esc(p.id)}">View</button></td></tr>`).join("");
  }

  function renderCustomerProjectDetail(selectedId){
    const c=currentCustomer(); if(!c) return;
    const ps = customerProjects().slice().reverse();
    const el = $("#customerProjectDetail");
    if(!el) return;
    if(!ps.length){ el.innerHTML='<div class="empty-state" style="color:var(--muted)">No projects submitted yet.</div>'; return; }
    const p = ps.find(x=>x.id===selectedId) || ps[0];
    const stageIdx = typeof p.stageIndex==="number" ? p.stageIndex : Math.max(0, STAGES.indexOf(p.status));
    const docs = (p.docs||[]).filter(d=>d.status==="approved");
    const msgs = (p.messages?.customer||[]);
    el.innerHTML = `
      <div class="project-card">
        <div class="project-card__top">
          <div><h3 class="project-card__title">${esc(p.title)}</h3><div class="project-card__meta">Project ID: ${esc(p.id)} · ${esc(p.process)} · ${esc(p.material||"-")} · Qty ${esc(p.qty||"-")} · ${esc(p.revision||"Rev A")}</div></div>
          <div>${statusPill(p.status)} ${p.frozen?statusPill("Revision Hold"):""}</div>
        </div>
        <div class="detail-grid">
          <div class="detail-block">
            <h4>Status Timeline</h4>
            <div class="timeline">
              ${STAGES.map((s,i)=>`<div class="timeline__step ${i<stageIdx?'is-done':''} ${i===stageIdx?'is-current':''}"><div class="timeline__dot"></div><div class="timeline__content"><div class="timeline__label">${esc(s)}</div><div class="timeline__meta">${i===stageIdx?'Current stage':(i<stageIdx?'Completed':'Upcoming')}</div></div></div>`).join("")}
            </div>
          </div>
          <div class="detail-block">
            <h4>Design &amp; Evidence Vault</h4>
            <p><strong>Uploaded files:</strong></p>
            <ul>${(p.files&&p.files.length)?p.files.map(f=>`<li>${esc(f.name)} <span style="color:var(--muted)">(${esc(f.tag||'file')})</span>${fileLink(f)}</li>`).join(""):'<li>No files listed.</li>'}</ul>
            <p style="margin-top:10px"><strong>Quality / Dispatch Evidence:</strong></p>
            <ul>${docs.length?docs.map(d=>`<li>${esc(d.name)} ${statusPill('Approved')}${fileLink(d)}</li>`).join(""):'<li>No released documents yet.</li>'}</ul>
            <p style="margin-top:10px"><strong>Quote:</strong> ${p.quote ? esc((p.quote.currency||'INR')+' '+p.quote.amount) + (p.quote.note?` — ${esc(p.quote.note)}`:'') : 'Not published yet.'}</p>
          </div>
        </div>
        <div class="detail-block" style="margin-top:14px">
          <h4>Project Communication Thread</h4>
          <div class="msg-thread" id="custThread">
            ${msgs.length?msgs.map(m=>`<div class="msg ${m.by==='customer'?'msg--customer':'msg--admin'}"><div>${esc(m.text)}</div><span class="msg__meta">${esc(m.by==='customer'?'You':'Bhautik 3D')} · ${esc(fmtDate(m.at))}</span></div>`).join(""):'<div style="color:var(--muted);font-size:.86rem">No messages yet.</div>'}
          </div>
          <form class="msg-compose" id="custMsgForm" data-project="${esc(p.id)}">
            <input id="custMsgInput" placeholder="Ask a question to the Bhautik 3D team..." />
            <button class="btn btn--sm btn--primary" type="submit">Send</button>
          </form>
          <p class="muted-note" style="margin-top:10px">For drawing revisions, submit a new RFQ referencing ${esc(p.id)} and the next revision to keep production files controlled.</p>
        </div>
      </div>`;
    const form = $("#custMsgForm");
    if(form) form.addEventListener("submit", async (e)=>{
      e.preventDefault();
      const input=$("#custMsgInput"); const text=input.value.trim(); if(!text) return;
      try {
        await mutate("POST", `/projects/${p.id}/messages`, { audience: "customer", text });
        renderCustomerProjectDetail(p.id); renderCustomerMessages(); renderAdminMessages();
      } catch (err) { alert(err.message); }
    });
  }

  function renderCustomerMessages(){
    const c=currentCustomer(); if(!c) return;
    const ps = customerProjects().slice().reverse();
    const inbox = $("#customerInbox"); const archive = $("#customerArchive");
    if(!inbox||!archive) return;
    inbox.innerHTML = ps.length ? ps.map(p=>{
      const last = (p.messages?.customer||[]).slice(-1)[0];
      return `<div class="project-card"><div class="project-card__top"><div><h4 class="project-card__title">${esc(p.title)}</h4><div class="project-card__meta">${esc(p.id.slice(-8))} · ${statusPill(p.status)}</div></div><button class="link-btn" data-copen="${esc(p.id)}">Open</button></div><p class="project-card__meta">${esc(last?last.text:'No messages yet.')}</p></div>`;
    }).join("") : '<div style="color:var(--muted)">No project messages.</div>';
    const done = ps.filter(p=>p.status==="Delivered");
    archive.innerHTML = done.length ? done.map(p=>`<div class="project-card"><div class="project-card__top"><div><h4 class="project-card__title">${esc(p.title)}</h4><div class="project-card__meta">${esc(p.process)} · ${esc(p.qty||'')}</div></div><button class="btn btn--ghost btn--sm" data-reorder="${esc(p.id)}">Reorder</button></div></div>`).join("") : '<div style="color:var(--muted)">No completed orders yet.</div>';
  }

  document.addEventListener("click",(e)=>{
    const openBtn = e.target.closest("[data-copen]");
    if(openBtn && currentCustomer()){
      const id=openBtn.getAttribute("data-copen");
      switchCustView("projects"); renderCustomerProjectDetail(id);
    }
    const ro = e.target.closest("[data-reorder]");
    if(ro && currentCustomer()){
      const id=ro.getAttribute("data-reorder"); const p=loadProjects().find(x=>x.id===id); if(!p) return;
      switchCustView("new-project");
      $("#rfq_title").value = p.title + " (Reorder)";
      $("#rfq_domain").value = p.domain||""; $("#rfq_scope").value=p.scope||""; $("#rfq_process").value=p.process||"";
      $("#rfq_qty").value=p.qty||""; $("#rfq_material").value=p.material||""; $("#rfq_finish").value=p.finish||"";
      $("#rfq_tolerance").value=p.tolerance||""; $("#rfq_date").value=""; $("#rfq_address").value=p.address||"";
      setWizardStep(1);
    }
  });

  if(custRegForm) custRegForm.addEventListener("submit", async (e)=>{
    e.preventDefault();
    const note=$("#cregNote");
    const company=$("#creg_company").value.trim(), contact=$("#creg_contact").value.trim(), phone=$("#creg_phone").value.trim(), city=$("#creg_city").value.trim();
    const email=$("#creg_email").value.trim().toLowerCase(), pass=$("#creg_password").value, pass2=$("#creg_password2").value;
    const terms = $("#creg_terms")?.checked;
    if(!company||!contact||!phone||!city||!email||!pass||!pass2){ note.className="form-note is-error"; note.textContent="Please fill in all required fields."; return; }
    if(!emailOk(email)){ note.className="form-note is-error"; note.textContent="Please enter a valid email address."; return; }
    if(pass.length<6){ note.className="form-note is-error"; note.textContent="Password must be at least 6 characters."; return; }
    if(pass!==pass2){ note.className="form-note is-error"; note.textContent="Passwords do not match."; return; }
    if(!terms){ note.className="form-note is-error"; note.textContent="Please read and accept the Customer Terms & Conditions to register."; return; }
    try {
      const data = await api("/auth/register", { method: "POST", body: { role: "customer", company, contact, phone, city, email, password: pass, termsAccepted: true, termsVersion: "customer-v1" } });
      setToken(data.token, data.refreshToken); await refreshData();
      note.className="form-note is-success"; note.textContent="Registration successful. Loading your portal..."; custRegForm.reset(); showCustomerApp(currentCustomer());
    } catch (err) { note.className="form-note is-error"; note.textContent=err.message; }
  });

  if(custLoginForm) custLoginForm.addEventListener("submit", async (e)=>{
    e.preventDefault();
    const note=$("#cloginNote"); const email=$("#clogin_email").value.trim().toLowerCase(); const pass=$("#clogin_password").value;
    if(!emailOk(email)||!pass){ note.className="form-note is-error"; note.textContent="Enter a valid email and password."; return; }
    try {
      const data = await api("/auth/login", { method: "POST", body: { email, password: pass, role: "customer" } });
      if (data.profile?.role !== "customer") throw new Error("Please use the customer login page.");
      setToken(data.token, data.refreshToken); await refreshData();
      note.className="form-note is-success"; note.textContent="Login successful. Opening dashboard..."; custLoginForm.reset();
      window.location.href = "customer-dashboard.html";
    } catch (err) { note.className="form-note is-error"; note.textContent=err.message; }
  });
  const custLogout=$("#customerLogout"); if(custLogout) custLogout.addEventListener("click", async ()=>{
    try { await api("/auth/logout", { method: "POST" }); } catch (e) {}
    clearState(); if(custApp) custApp.classList.remove("is-active"); const n=$("#cloginNote"); if(n){n.className="form-note"; n.textContent="Logged out."; } window.location.href="customer.html";
  });

  /* RFQ wizard */
  let wizardStep=1;
  function setWizardStep(n){
    wizardStep=n;
    $$(".wizard-step").forEach(b=>b.classList.toggle("is-active", Number(b.dataset.step)===n));
    $$(".wizard-panel").forEach(p=>p.classList.toggle("is-active", Number(p.dataset.stepPanel)===n));
    if(n===3) renderRfqReview();
  }
  $$(".wizard-step[data-step]").forEach(b=>b.addEventListener("click",()=>setWizardStep(Number(b.dataset.step))));
  document.addEventListener("click",(e)=>{ const b=e.target.closest("[data-next-step]"); if(b){ e.preventDefault(); setWizardStep(Number(b.getAttribute("data-next-step"))); }});
  const rfqFiles=$("#rfq_files"); if(rfqFiles) rfqFiles.addEventListener("change",()=>{
    const list=$("#rfqFileList"); if(!list) return; list.innerHTML = Array.from(rfqFiles.files||[]).map(f=>`<span class="file-chip">${esc(f.name)}</span>`).join("");
  });
  function rfqFileMeta(){
    const names = Array.from(($("#rfq_files")?.files)||[]).map(f=>f.name);
    const tags=[]; if($("#rfq_tag_3d")?.checked) tags.push("3D CAD"); if($("#rfq_tag_2d")?.checked) tags.push("2D Drawing"); if($("#rfq_tag_bom")?.checked) tags.push("BOM"); if($("#rfq_tag_ref")?.checked) tags.push("Reference");
    return names.map((name,i)=>({name, tag: tags[i] || (name.toLowerCase().endsWith('.pdf')?'2D Drawing':'3D CAD')}));
  }
  function renderRfqReview(){
    const box=$("#rfqReview"); if(!box) return;
    const files=rfqFileMeta();
    box.innerHTML = `<strong>Project:</strong> ${esc($("#rfq_title").value)}<br><strong>Domain:</strong> ${esc($("#rfq_domain").value)}<br><strong>Process:</strong> ${esc($("#rfq_process").value)}<br><strong>Qty:</strong> ${esc($("#rfq_qty").value)}<br><strong>Material:</strong> ${esc($("#rfq_material").value||"-")}<br><strong>Finish:</strong> ${esc($("#rfq_finish").value||"-")}<br><strong>Tolerance:</strong> ${esc($("#rfq_tolerance").value||"-")}<br><strong>Target Date:</strong> ${esc($("#rfq_date").value||"-")}<br><strong>Files:</strong> ${files.length?esc(files.map(f=>f.name).join(", ")):"No files selected (you can still submit RFQ details)"}<br><strong>DFM Review:</strong> ${$("#rfq_dfm")?.checked?"Yes":"No"}<br><strong>NDA:</strong> ${$("#rfq_nda")?.checked?"Agreed":"Not agreed"}`;
  }
  const rfqForm=$("#rfqForm");
  if(rfqForm) rfqForm.addEventListener("submit", async (e)=>{
    e.preventDefault();
    const c=currentCustomer(); const note=$("#rfqNote");
    if(!c){ note.className="form-note is-error"; note.textContent="Please log in as a customer first."; return; }
    const title=$("#rfq_title").value.trim(), domain=$("#rfq_domain").value, scope=$("#rfq_scope").value.trim(), process=$("#rfq_process").value, qty=$("#rfq_qty").value.trim();
    if(!title||!domain||!scope||!process||!qty){ note.className="form-note is-error"; note.textContent="Please complete required fields in Step 1."; setWizardStep(1); return; }
    if(!$("#rfq_nda").checked){ note.className="form-note is-error"; note.textContent="Please agree to NDA/confidentiality terms."; return; }
    const submitBtn = rfqForm.querySelector('button[type="submit"]');
    const submitLabel = submitBtn ? submitBtn.textContent : "";
    if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = "Submitting..."; }
    try {
      const fileTags = rfqFileMeta().map((f) => f.tag);
      const files = await uploadFiles($("#rfq_files")?.files, "rfq-files", (f, i) => fileTags[i] || "");
      const data = await api("/projects", { method: "POST", body: {
        title, domain, process, qty, scope,
        material: $("#rfq_material").value.trim(),
        finish: $("#rfq_finish").value.trim(),
        tolerance: $("#rfq_tolerance").value,
        targetDate: $("#rfq_date").value,
        dfm: $("#rfq_dfm").checked,
        nda: $("#rfq_nda").checked,
        address: $("#rfq_address").value.trim(),
        files,
      } });
      await refreshData();
      note.className="form-note is-success"; note.textContent=`RFQ submitted. Project ID: ${data.id}`;
      rfqForm.reset(); const fl=$("#rfqFileList"); if(fl) fl.innerHTML=""; setWizardStep(1);
      renderCustomerDashboard(); renderCustomerProjectDetail(data.id); renderCustomerMessages(); renderAdminAll(); renderPartnerBoard();
    } catch (err) {
      note.className="form-note is-error"; note.textContent = err.message;
    } finally {
      if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = submitLabel; }
    }
  });
  /* ---------- Partner Portal ---------- */
  const partnerRegForm = $("#partnerRegisterForm");
  const partnerLoginForm = $("#partnerLoginForm");
  const partnerApp = $("#partnerApp");

  function showPartnerApp(partner){
    if(!partnerApp) return;
    partnerApp.classList.add("is-active");
    $("#partnerUserLabel").textContent = `${partner.company} (${partner.email})`;
    $("#prof_company").value = partner.company||""; $("#prof_contact").value=partner.contact||""; $("#prof_phone").value=partner.phone||"";
    $("#prof_city").value=partner.city||""; $("#prof_address").value=partner.address||""; $("#prof_cin").value=partner.cin||"";
    $("#prof_gst").value=partner.gst||""; $("#prof_machines").value=partner.machines||""; $("#prof_materials").value=partner.materials||"";
    $("#prof_certs").value=partner.certs||""; $("#prof_bank").value=partner.bank||"";
    renderPartnerBoard(); renderPartnerJobs();
  }
  function switchPartnerView(name){
    $$("#partnerApp .portal-nav__item[data-pview]").forEach(b=>b.classList.toggle("is-active", b.dataset.pview===name));
    $$("#partnerApp .portal-view").forEach(v=>v.classList.toggle("is-active", v.id==="pview-"+name));
  }
  $$("#partnerApp .portal-nav__item[data-pview]").forEach(btn=>btn.addEventListener("click",()=>switchPartnerView(btn.dataset.pview)));

  function renderPartnerBoard(){
    const partner=currentPartner(); const el=$("#partnerRfqBoard"); if(!el||!partner) return;
    const projects=loadProjects().filter(p=>!["Delivered","Closed"].includes(p.status));
    if(!projects.length){ el.innerHTML='<div style="color:var(--muted)">No open RFQs right now.</div>'; return; }
    el.innerHTML = projects.map(p=>{
      const myBid = (p.bids||[]).find(b=>b.email===partner.email);
      return `<div class="project-card">
        <div class="project-card__top">
          <div><h4 class="project-card__title">${esc(p.title)} <span style="color:var(--muted);font-weight:500">(${esc(p.id.slice(-8))})</span></h4>
          <div class="project-card__meta">Process: ${esc(p.process)} · Material: ${esc(p.material||"TBD")} · Qty: ${esc(p.qty||"-")} · Tolerance: ${esc(p.tolerance||"-")} · Target: ${esc(p.targetDate||"-")}</div></div>
          ${statusPill(p.grantedTo===partner.email ? "Awarded to You" : (myBid?"Bid Submitted":"Open for Bidding"))}
        </div>
        <p class="project-card__meta"><strong>Scope:</strong> ${esc(p.scope||"-")}</p>
        <p class="project-card__meta"><strong>Files:</strong> ${(p.files||[]).length?p.files.map(f=>`${esc(f.name)}${fileLink(f)}`).join(", "):"No files listed"} ${p.dfm?'<span class="status-pill status-pill--warn" style="margin-left:6px">DFM Requested</span>':""}</p>
        <div class="project-card__actions">
          ${!myBid ? `<button class="btn btn--primary btn--sm" data-bid-project="${esc(p.id)}">Submit Quote</button>` : `<span class="muted-note">Your bid: INR ${esc(myBid.price)} · Lead ${esc(myBid.leadTime)}</span>`}
        </div>
        <div class="bid-form-wrap" id="bidwrap-${esc(p.id)}" style="display:none;margin-top:14px">
          <form class="contact-form compact-form" data-bid-form="${esc(p.id)}">
            <div class="form-grid">
              <label class="field"><span>Unit / Lot Price (INR) *</span><input name="price" type="number" min="0" step="0.01" required /></label>
              <label class="field"><span>Tooling / NRE (INR)</span><input name="tooling" type="number" min="0" step="0.01" value="0" /></label>
              <label class="field"><span>Lead Time *</span><input name="lead" required placeholder="e.g. 10 working days" /></label>
              <label class="field"><span>Compliance Notes</span><input name="notes" placeholder="Material cert, inspection, etc." /></label>
            </div>
            <div class="form-actions"><button type="submit" class="btn btn--primary btn--sm">Submit Blind Bid</button></div>
          </form>
        </div>
      </div>`;
    }).join("");
  }

  function renderPartnerJobs(){
    const partner=currentPartner(); const el=$("#partnerJobs"); if(!el||!partner) return;
    const jobs = loadProjects().filter(p=>p.grantedTo===partner.email);
    if(!jobs.length){ el.innerHTML='<div style="color:var(--muted)">No active jobs assigned yet. Submit bids on the RFQ board.</div>'; return; }
    el.innerHTML = jobs.map(p=>{
      const docs=(p.docs||[]).filter(d=>d.partnerEmail===partner.email);
      const pmsgs=(p.messages?.partner||[]);
      return `<div class="project-card">
        <div class="project-card__top"><div><h4 class="project-card__title">${esc(p.title)} <span style="color:var(--muted);font-weight:500">(${esc(p.id.slice(-8))})</span></h4>
        <div class="project-card__meta">PO confirmed via Bhautik 3D · ${esc(p.process)} · ${esc(p.material||"")} · Qty ${esc(p.qty||"-")} · ${esc(p.revision||"Rev A")}</div></div>
        ${statusPill(p.frozen?"Revision Hold / Frozen":p.status)}</div>
        ${p.frozen?'<p class="muted-note" style="color:#b45309"><strong>Production frozen:</strong> A drawing revision was issued. Acknowledge before resuming.</p>':""}
        <div class="detail-grid">
          <div class="detail-block">
            <h4>Execution / Status Updates</h4>
            <form class="contact-form compact-form" data-job-status="${esc(p.id)}">
              <label class="field"><span>Update Status</span>
                <select name="status">
                  ${["Material Procured","In Machining","Finishing/Anodizing","QC Complete","Ready for Dispatch","Dispatched"].map(s=>`<option ${p.status===s?'selected':''}>${s}</option>`).join("")}
                </select>
              </label>
              <label class="field"><span>Progress Note</span><input name="note" placeholder="Operation 2 of 3 complete..." /></label>
              <div class="form-actions"><button class="btn btn--sm btn--primary" type="submit">Post Update</button></div>
            </form>
            <div class="progress-list" style="margin-top:10px">${(p.progress||[]).slice().reverse().map(u=>`<div class="progress-item"><strong>${esc(fmtDate(u.at))}</strong> — ${esc(u.note)} <span style="color:var(--muted)">(${esc(u.by||'')})</span></div>`).join("") || '<div class="progress-item">No updates yet.</div>'}</div>
          </div>
          <div class="detail-block">
            <h4>Upload QC / Dispatch Docs</h4>
            <form class="contact-form compact-form" data-job-doc="${esc(p.id)}">
              <label class="field"><span>Document Name / Type</span><input name="docname" required placeholder="e.g. CMM Report / MTC / Packing List" /></label>
              <label class="field"><span>File (PDF / DOCX / image)</span><input name="docfile" type="file" /></label>
              <div class="form-actions"><button class="btn btn--sm btn--primary" type="submit">Upload for Admin Review</button></div>
            </form>
            <ul style="margin-top:10px">${docs.length?docs.map(d=>`<li>${esc(d.name)} ${statusPill(d.status)}${fileLink(d)}</li>`).join(""):'<li style="color:var(--muted)">No documents uploaded.</li>'}</ul>
          </div>
        </div>
        <div class="detail-block" style="margin-top:14px">
          <h4>Chat with Bhautik 3D Admin</h4>
          <div class="msg-thread">${pmsgs.length?pmsgs.map(m=>`<div class="msg ${m.by==='partner'?'msg--partner':'msg--admin'}"><div>${esc(m.text)}</div><span class="msg__meta">${esc(m.by==='partner'?'You':'Bhautik 3D')} · ${esc(fmtDate(m.at))}</span></div>`).join(""):'<div style="color:var(--muted);font-size:.86rem">No messages.</div>'}</div>
          <form class="msg-compose" data-pmsg="${esc(p.id)}"><input name="msg" placeholder="Message Bhautik 3D admin..." /><button class="btn btn--sm btn--primary" type="submit">Send</button></form>
          ${p.frozen?`<div class="form-actions" style="margin-top:10px"><button class="btn btn--sm btn--ghost" data-ack-rev="${esc(p.id)}">Acknowledge ${esc(p.revision||'Revision')} &amp; Resume</button></div>`:""}
        </div>
      </div>`;
    }).join("");
  }

  document.addEventListener("click",(e)=>{
    const bidBtn=e.target.closest("[data-bid-project]");
    if(bidBtn){ const id=bidBtn.getAttribute("data-bid-project"); const w=$("#bidwrap-"+CSS.escape(id)); if(w) w.style.display = w.style.display==="none"?"block":"none"; }
    const ack=e.target.closest("[data-ack-rev]");
    if(ack && currentPartner()){
      const id=ack.getAttribute("data-ack-rev"); const p=loadProjects().find(x=>x.id===id);
      if(p && p.grantedTo===currentPartner().email){
        mutate("POST", `/projects/${id}/ack-revision`).then(()=>{
          renderPartnerJobs(); renderAdminAll(); renderCustomerProjectDetail(id);
        }).catch(err=>alert(err.message));
      }
    }
  });

  document.addEventListener("submit", async (e)=>{
    const bf=e.target.closest("[data-bid-form]");
    if(bf){
      e.preventDefault(); const partner=currentPartner(); if(!partner) return;
      const id=bf.getAttribute("data-bid-form");
      const fd=new FormData(bf);
      try {
        await mutate("POST", `/projects/${id}/bids`, {
          price: Number(fd.get("price")||0),
          tooling: Number(fd.get("tooling")||0),
          lead: String(fd.get("lead")||""),
          notes: String(fd.get("notes")||""),
        });
        renderPartnerBoard(); renderAdminBids(); renderAdminAll();
      } catch (err) { alert(err.message); }
    }
    const sf=e.target.closest("[data-job-status]");
    if(sf){
      e.preventDefault(); const partner=currentPartner(); if(!partner) return;
      const id=sf.getAttribute("data-job-status");
      const fd=new FormData(sf);
      try {
        await mutate("POST", `/projects/${id}/progress`, {
          status: String(fd.get("status")),
          note: String(fd.get("note")||"").trim(),
        });
        sf.reset(); renderPartnerJobs(); renderAdminAll(); renderCustomerDashboard(); renderCustomerProjectDetail(id);
      } catch (err) { alert(err.message); }
    }
    const df=e.target.closest("[data-job-doc]");
    if(df){
      e.preventDefault(); const partner=currentPartner(); if(!partner) return;
      const id=df.getAttribute("data-job-doc");
      const fd=new FormData(df); const label=String(fd.get("docname")||"Document").trim(); const file=fd.get("docfile");
      if(!file || !file.name){ alert("Please choose a document file to upload."); return; }
      const btn=df.querySelector('button[type="submit"]'); if(btn) btn.disabled=true;
      try {
        const uploaded=await uploadFiles([file], "qc-docs", () => label, id);
        await mutate("POST", `/projects/${id}/docs`, { name: uploaded[0].name, label, path: uploaded[0].path });
        df.reset(); renderPartnerJobs(); renderAdminSanitize();
      } catch (err) { alert(err.message); }
      finally { if(btn) btn.disabled=false; }
    }
    const pm=e.target.closest("[data-pmsg]");
    if(pm){
      e.preventDefault(); const partner=currentPartner(); if(!partner) return;
      const id=pm.getAttribute("data-pmsg");
      const input=pm.querySelector('[name="msg"]'); const text=input.value.trim(); if(!text) return;
      try {
        await mutate("POST", `/projects/${id}/messages`, { audience: "partner", text });
        renderPartnerJobs(); renderAdminMessages();
      } catch (err) { alert(err.message); }
    }
  });

  if(partnerRegForm) partnerRegForm.addEventListener("submit", async (e)=>{
    e.preventDefault();
    const note=$("#regNote");
    const company=$("#reg_company").value.trim(), contact=$("#reg_contact").value.trim(), phone=$("#reg_phone").value.trim(), city=$("#reg_city").value.trim();
    const email=$("#reg_email").value.trim().toLowerCase(), pass=$("#reg_password").value, pass2=$("#reg_password2").value;
    const terms = $("#reg_terms")?.checked;
    if(!company||!contact||!phone||!city||!email||!pass||!pass2){ note.className="form-note is-error"; note.textContent="Please fill in all required fields."; return; }
    if(!emailOk(email)){ note.className="form-note is-error"; note.textContent="Please enter a valid email address."; return; }
    if(pass.length<6){ note.className="form-note is-error"; note.textContent="Password must be at least 6 characters."; return; }
    if(pass!==pass2){ note.className="form-note is-error"; note.textContent="Passwords do not match."; return; }
    if(!terms){ note.className="form-note is-error"; note.textContent="Please read and accept the Partner Terms & Conditions to register."; return; }
    try {
      const data = await api("/auth/register", { method: "POST", body: { role: "partner", company, contact, phone, city, email, password: pass, termsAccepted: true, termsVersion: "partner-v1" } });
      setToken(data.token, data.refreshToken); await refreshData();
      note.className="form-note is-success"; note.textContent="Registration successful. Loading your portal..."; partnerRegForm.reset(); showPartnerApp(currentPartner());
    } catch (err) { note.className="form-note is-error"; note.textContent=err.message; }
  });
  if(partnerLoginForm) partnerLoginForm.addEventListener("submit", async (e)=>{
    e.preventDefault();
    const note=$("#loginNote"); const email=$("#login_email").value.trim().toLowerCase(); const pass=$("#login_password").value;
    if(!emailOk(email)||!pass){ note.className="form-note is-error"; note.textContent="Enter a valid email and password."; return; }
    try {
      const data = await api("/auth/login", { method: "POST", body: { email, password: pass, role: "partner" } });
      if (data.profile?.role !== "partner") throw new Error("Please use the partner login page.");
      setToken(data.token, data.refreshToken); await refreshData();
      note.className="form-note is-success"; note.textContent="Login successful. Opening dashboard..."; partnerLoginForm.reset();
      window.location.href = "partner-dashboard.html";
    } catch (err) { note.className="form-note is-error"; note.textContent=err.message; }
  });
  const partnerLogout=$("#partnerLogout"); if(partnerLogout) partnerLogout.addEventListener("click", async ()=>{
    try { await api("/auth/logout", { method: "POST" }); } catch (e) {}
    clearState(); if(partnerApp) partnerApp.classList.remove("is-active"); const n=$("#loginNote"); if(n){n.className="form-note"; n.textContent="Logged out."; } window.location.href="partner.html";
  });

  const profileForm=$("#partnerProfileForm");
  if(profileForm) profileForm.addEventListener("submit", async (e)=>{
    e.preventDefault(); const partner=currentPartner(); if(!partner) return;
    try {
      await mutate("PATCH", "/profile", {
        company: $("#prof_company").value.trim(),
        contact: $("#prof_contact").value.trim(),
        phone: $("#prof_phone").value.trim(),
        city: $("#prof_city").value.trim(),
        address: $("#prof_address").value.trim(),
        cin: $("#prof_cin").value.trim(),
        gst: $("#prof_gst").value.trim(),
        machines: $("#prof_machines").value.trim(),
        materials: $("#prof_materials").value.trim(),
        certs: $("#prof_certs").value.trim(),
        bank: $("#prof_bank").value.trim(),
      });
      $("#profNote").className="form-note is-success"; $("#profNote").textContent="Profile saved.";
      $("#partnerUserLabel").textContent=`${currentPartner().company} (${currentPartner().email})`; renderAdminPartners();
    } catch (err) { $("#profNote").className="form-note is-error"; $("#profNote").textContent=err.message; }
  });
  /* ---------- Admin Portal ---------- */
  const adminLoginForm=$("#adminLoginForm");
  const adminApp=$("#adminApp");
  const isAdmin=()=> STATE.profile && STATE.profile.role === "admin";
  const onAdminPage = () => !!$("#adminGateMsg") || (location.pathname.split("/").pop()==="admin.html");

  async function handleAdminAccountAction(acct){
      const role=acct.dataset.role; const email=(acct.dataset.email||"").toLowerCase(); const id=acct.dataset.id;
      const action=acct.dataset.action;
      try {
        if(action==="approve" || action==="suspend"){
          await mutate("PATCH", `/accounts/${id}`, { status: action==="approve" ? "approved" : "suspended" });
          renderAdminAll(); return;
        }
        if(action==="delete"){
          if(!confirm(`Delete this ${role} account?`)) return;
          await mutate("DELETE", `/accounts/${id}`, { confirm: true });
          renderAdminAll(); return;
        }
        if(action==="edit"){
          const card = acct.closest('.project-card');
          const boxId = acct.dataset.editTarget;
          let box = boxId ? document.getElementById(boxId) : null;
          if(!box && card) box = card.querySelector('.admin-edit-box');
          if(!box && card) box = card.querySelector('[id^="edit-account-"]');
          if(!box){ alert("Edit form not found. Please refresh the page."); return; }
          const show = box.style.display !== "block";
          const wrap = card ? card.parentElement : null;
          if(wrap) wrap.querySelectorAll('.admin-edit-box').forEach(b=>{ b.style.display="none"; });
          box.style.display = show ? "block" : "none";
          if(show) { try { box.scrollIntoView({block:"nearest", behavior:"smooth"}); } catch(e) { try{ box.scrollIntoView(); }catch(e2){} } }
          return;
        }
        if(action==="reset-email" || action==="reset-whatsapp"){
          const channel = action==="reset-whatsapp" ? "whatsapp" : "email";
          const data = await api(`/accounts/${id}/reset-link`, { method: "POST", body: { channel } });
          if(channel==="whatsapp" && data.whatsappUrl) window.open(data.whatsappUrl, "_blank");
          else alert("Reset email sent to " + email);
          return;
        }
      } catch (err) { alert(err.message); }
  }

  function switchAdminView(name){
    $$("#adminApp .portal-nav__item[data-aview]").forEach(b=>b.classList.toggle("is-active", b.dataset.aview===name));
    $$("#adminApp .portal-view").forEach(v=>v.classList.toggle("is-active", v.id==="aview-"+name));
  }
  $$("#adminApp .portal-nav__item[data-aview]").forEach(btn=>btn.addEventListener("click",()=>switchAdminView(btn.dataset.aview)));

  function showAdminApp(){
    if(!adminApp) return;
    const gate=$("#adminGateMsg"); if(gate) gate.style.display="none";
    adminApp.classList.add("is-active");
    $("#adminUserLabel").textContent = `${STATE.profile?.email || "Admin"} (Admin)`;
    renderAdminAll();
  }

  function renderAdminProjects(){
    const el=$("#adminProjectList"); if(!el) return;
    const projects=loadProjects().slice().reverse();
    if(!projects.length){ el.innerHTML='<div style="color:var(--muted)">No projects yet.</div>'; return; }
    el.innerHTML = projects.map(p=>{
      const partner = loadPartners().find(x=>x.email===p.grantedTo);
      return `<div class="project-card">
        <div class="project-card__top">
          <div><h4 class="project-card__title">${esc(p.title)} <span style="color:var(--muted);font-weight:500">(${esc(p.id.slice(-8))})</span></h4>
          <div class="project-card__meta">${esc(p.customerRef||"Customer")} · ${esc(p.customerEmail||"no-email")} · ${esc(p.process||"-")} · ${esc(p.material||"-")} · Qty ${esc(p.qty||"-")} · ${esc(p.revision||"Rev A")}</div></div>
          <div>${statusPill(p.status)} ${p.frozen?statusPill("Frozen"):""}</div>
        </div>
        <p class="project-card__meta"><strong>Scope:</strong> ${esc(p.scope||"-")}</p>
        <p class="project-card__meta"><strong>Assigned:</strong> ${partner?esc(partner.company)+' ('+esc(partner.email)+')':'Unassigned'} · <strong>Bids:</strong> ${(p.bids||[]).length} · <strong>Docs pending:</strong> ${(p.docs||[]).filter(d=>d.status==='pending').length}</p>
        <div class="project-card__actions">
          <button type="button" class="btn btn--ghost btn--sm" data-admin="status" data-id="${esc(p.id)}" data-status="Accepted">Accept</button>
          <button type="button" class="btn btn--ghost btn--sm" data-admin="status" data-id="${esc(p.id)}" data-status="Needs Info">Send Back / Query</button>
          <button type="button" class="btn btn--ghost btn--sm" data-admin="edit-project" data-id="${esc(p.id)}" data-edit-target="editproj-${esc(p.id)}">Edit / Add Details</button>
          <button type="button" class="btn btn--ghost btn--sm" data-admin="status" data-id="${esc(p.id)}" data-status="DFM Review">DFM</button>
          <button type="button" class="btn btn--ghost btn--sm" data-admin="status" data-id="${esc(p.id)}" data-status="Quote Ready">Quote Ready</button>
          <button type="button" class="btn btn--ghost btn--sm" data-admin="status" data-id="${esc(p.id)}" data-status="In Production">In Prod</button>
          <button type="button" class="btn btn--ghost btn--sm" data-admin="status" data-id="${esc(p.id)}" data-status="Delivered">Delivered</button>
          <button type="button" class="btn btn--ghost btn--sm" data-admin="delete-project" data-id="${esc(p.id)}">Delete</button>
        </div>
        <div id="editproj-${esc(p.id)}" style="display:none;margin-top:14px">
          <form class="contact-form compact-form" data-admin-edit-project="${esc(p.id)}">
            <div class="form-grid">
              <label class="field"><span>Title</span><input name="title" value="${esc(p.title)}" /></label>
              <label class="field"><span>Customer Email</span><input name="customerEmail" value="${esc(p.customerEmail||'')}" /></label>
              <label class="field"><span>Customer Ref</span><input name="customerRef" value="${esc(p.customerRef||'')}" /></label>
              <label class="field"><span>Domain</span><input name="domain" value="${esc(p.domain||'')}" /></label>
              <label class="field"><span>Process</span><input name="process" value="${esc(p.process||'')}" /></label>
              <label class="field"><span>Material</span><input name="material" value="${esc(p.material||'')}" /></label>
              <label class="field"><span>Quantity</span><input name="qty" value="${esc(p.qty||'')}" /></label>
              <label class="field"><span>Finish</span><input name="finish" value="${esc(p.finish||'')}" /></label>
              <label class="field"><span>Tolerance</span><input name="tolerance" value="${esc(p.tolerance||'')}" /></label>
              <label class="field"><span>Target Date</span><input name="targetDate" value="${esc(p.targetDate||'')}" /></label>
            </div>
            <label class="field"><span>Scope / Missing Details</span><textarea name="scope" rows="2">${esc(p.scope||'')}</textarea></label>
            <label class="field"><span>Admin Note (query to customer)</span><input name="adminNote" placeholder="What details are missing?" /></label>
            <div class="form-actions"><button type="submit" class="btn btn--primary btn--sm">Save Project Details</button></div>
          </form>
        </div>
      </div>`;
    }).join("");
  }

  function renderAdminBids(){
    const sel=$("#adminBidProject"); const tbody=$("#adminBidTable"); if(!sel||!tbody) return;
    const projects=loadProjects().slice().reverse();
    const prev=sel.value;
    sel.innerHTML = projects.map(p=>`<option value="${esc(p.id)}">${esc(p.id.slice(-8))} — ${esc(p.title)}</option>`).join("") || '<option value="">No projects</option>';
    if(prev && projects.find(p=>p.id===prev)) sel.value=prev;
    const p=projects.find(x=>x.id===sel.value) || projects[0];
    if(!p){ tbody.innerHTML='<tr><td colspan="6" style="color:var(--muted);padding:14px">No project.</td></tr>'; return; }
    const bids=p.bids||[];
    if(!bids.length){ tbody.innerHTML='<tr><td colspan="6" style="color:var(--muted);padding:14px">No bids received yet.</td></tr>'; return; }
    tbody.innerHTML = bids.map(b=>`<tr>
      <td><strong>${esc(b.company||b.email)}</strong><div style="color:var(--muted);font-size:.78rem">${esc(b.email)}</div></td>
      <td>INR ${esc(b.price)}</td><td>INR ${esc(b.tooling||0)}</td><td>${esc(b.leadTime||"-")}</td><td>${esc(b.notes||"-")}</td>
      <td><button class="btn btn--ghost btn--sm" data-award="${esc(p.id)}" data-email="${esc(b.email)}" data-price="${esc(b.price)}">${p.grantedTo===b.email?'Awarded':'Award'}</button></td>
    </tr>`).join("");
  }

  function renderAdminSanitize(){
    const el=$("#adminSanitizeList"); if(!el) return;
    const projects=loadProjects();
    const items=[];
    projects.forEach(p=> (p.docs||[]).forEach((d,idx)=> items.push({p,d,idx})));
    if(!items.length){ el.innerHTML='<div style="color:var(--muted)">No uploaded documents.</div>'; return; }
    el.innerHTML = items.slice().reverse().map(({p,d})=> `<div class="project-card">
      <div class="project-card__top"><div><h4 class="project-card__title">${esc(d.name)}${fileLink(d)}</h4><div class="project-card__meta">Project: ${esc(p.title)} (${esc(p.id.slice(-8))}) · From: ${esc(d.partnerEmail||d.from||'partner')} · ${esc(fmtDate(d.at))}</div></div>${statusPill(d.status)}</div>
      <p class="project-card__meta">${esc(d.note||'Awaiting admin review before customer visibility.')}</p>
      <div class="project-card__actions">
        <button class="btn btn--ghost btn--sm" data-docact="approve" data-id="${esc(p.id)}" data-docid="${esc(d.id)}">Approve as-is</button>
        <button class="btn btn--ghost btn--sm" data-docact="replace" data-id="${esc(p.id)}" data-docid="${esc(d.id)}">Mark Re-branded</button>
        <button class="btn btn--ghost btn--sm" data-docact="reject" data-id="${esc(p.id)}" data-docid="${esc(d.id)}">Reject / Resubmit</button>
      </div>
    </div>`).join("");
  }

  function renderAdminMessages(){
    const sel=$("#adminMsgProject"); if(!sel) return;
    const projects=loadProjects().slice().reverse();
    const prev=sel.value;
    sel.innerHTML = projects.map(p=>`<option value="${esc(p.id)}">${esc(p.id.slice(-8))} — ${esc(p.title)}</option>`).join("") || '<option value="">No projects</option>';
    if(prev && projects.find(p=>p.id===prev)) sel.value=prev;
    const p=projects.find(x=>x.id===sel.value) || projects[0];
    const ct=$("#adminCustomerThread"), pt=$("#adminPartnerThread");
    if(!p){ if(ct) ct.innerHTML=''; if(pt) pt.innerHTML=''; return; }
    const cmsgs=(p.messages?.customer||[]); const pmsgs=(p.messages?.partner||[]);
    ct.innerHTML = cmsgs.length?cmsgs.map(m=>`<div class="msg ${m.by==='admin'?'msg--admin':'msg--customer'}"><div>${esc(m.text)}</div><span class="msg__meta">${esc(m.by==='admin'?'Bhautik Admin':'Customer')} · ${esc(fmtDate(m.at))}</span></div>`).join(""):'<div style="color:var(--muted);font-size:.86rem">No customer messages.</div>';
    pt.innerHTML = pmsgs.length?pmsgs.map(m=>`<div class="msg ${m.by==='admin'?'msg--admin':'msg--partner'}"><div>${esc(m.text)}</div><span class="msg__meta">${esc(m.by==='admin'?'Bhautik Admin':'Partner')} · ${esc(fmtDate(m.at))}</span></div>`).join(""):'<div style="color:var(--muted);font-size:.86rem">No partner messages.</div>';
  }

  function accountStatusPill(a){
    const st = (a.status||'approved').toLowerCase();
    if(st==='suspended') return statusPill('Suspended');
    if(st==='pending') return statusPill('Pending');
    return statusPill('Approved');
  }

  function renderAdminCustomers(){
    const el=$("#adminCustomerList"); if(!el) return;
    const customers=loadCustomers().slice().reverse();
    if(!customers.length){ el.innerHTML='<div style="color:var(--muted)">No customers registered yet.</div>'; return; }
    el.innerHTML = customers.map(c=>{
      const boxId = `edit-account-customer-${c.id}`;
      return `<div class="project-card">
      <div class="project-card__top"><div><h4 class="project-card__title">${esc(c.company||"Company")}</h4><div class="project-card__meta">${esc(c.contact||"")} · ${esc(c.email)} · ${esc(c.city||"")}</div></div>${accountStatusPill(c)}</div>
      <p class="project-card__meta"><strong>Phone:</strong> ${esc(c.phone||"-")} · <strong>Created:</strong> ${esc(fmtDate(c.createdAt))}</p>
      <div class="project-card__actions">
        <button type="button" class="btn btn--ghost btn--sm" data-account-action="approve" data-role="customer" data-id="${esc(c.id)}" data-email="${esc(c.email)}">Approve</button>
        <button type="button" class="btn btn--ghost btn--sm" data-account-action="suspend" data-role="customer" data-id="${esc(c.id)}" data-email="${esc(c.email)}">Suspend</button>
        <button type="button" class="btn btn--ghost btn--sm" data-account-action="delete" data-role="customer" data-id="${esc(c.id)}" data-email="${esc(c.email)}">Delete</button>
        <button type="button" class="btn btn--ghost btn--sm" data-account-action="edit" data-role="customer" data-id="${esc(c.id)}" data-email="${esc(c.email)}" data-edit-target="${esc(boxId)}">Edit / Add Details</button>
        <button type="button" class="btn btn--ghost btn--sm" data-account-action="reset-email" data-role="customer" data-id="${esc(c.id)}" data-email="${esc(c.email)}">Send Reset Link (Email)</button>
        <button type="button" class="btn btn--ghost btn--sm" data-account-action="reset-whatsapp" data-role="customer" data-id="${esc(c.id)}" data-email="${esc(c.email)}">Send Reset Link (WhatsApp)</button>
      </div>
      <div id="${esc(boxId)}" class="admin-edit-box" style="display:none;margin-top:14px">
        <form class="contact-form compact-form" data-admin-edit-account="customer" data-id="${esc(c.id)}" data-email="${esc(c.email)}">
          <div class="form-grid">
            <label class="field"><span>Company</span><input name="company" value="${esc(c.company||'')}" /></label>
            <label class="field"><span>Contact Person</span><input name="contact" value="${esc(c.contact||'')}" /></label>
            <label class="field"><span>Phone</span><input name="phone" value="${esc(c.phone||'')}" /></label>
            <label class="field"><span>City</span><input name="city" value="${esc(c.city||'')}" /></label>
            <label class="field"><span>Email</span><input name="email" value="${esc(c.email||'')}" /></label>
            <label class="field"><span>Status</span><select name="status"><option value="approved" ${(c.status||'approved')==='approved'?'selected':''}>Approved</option><option value="pending" ${c.status==='pending'?'selected':''}>Pending</option><option value="suspended" ${c.status==='suspended'?'selected':''}>Suspended</option></select></label>
          </div>
          <div class="form-actions"><button type="submit" class="btn btn--primary btn--sm">Save Customer Details</button></div>
        </form>
      </div>
    </div>`; }).join("");
  }

  function renderAdminPartners(){
    const el=$("#adminPartnerList"); if(!el) return;
    const partners=loadPartners().slice().reverse();
    if(!partners.length){ el.innerHTML='<div style="color:var(--muted)">No partners registered yet.</div>'; return; }
    el.innerHTML = partners.map(p=>{
      const boxId = `edit-account-partner-${p.id}`;
      return `<div class="project-card">
      <div class="project-card__top"><div><h4 class="project-card__title">${esc(p.company||"Company")}</h4><div class="project-card__meta">${esc(p.contact||"")} · ${esc(p.email)} · ${esc(p.city||"")}</div></div>${accountStatusPill(p)}</div>
      <p class="project-card__meta"><strong>Phone:</strong> ${esc(p.phone||"-")} · <strong>GST:</strong> ${esc(p.gst||"-")} · <strong>CIN:</strong> ${esc(p.cin||"-")}</p>
      <p class="project-card__meta"><strong>Machines:</strong> ${esc(p.machines||"-")}</p>
      <p class="project-card__meta"><strong>Materials:</strong> ${esc(p.materials||"-")} · <strong>Certs:</strong> ${esc(p.certs||"-")}</p>
      <p class="project-card__meta"><strong>Address:</strong> ${esc(p.address||"-")}</p>
      <div class="project-card__actions">
        <button type="button" class="btn btn--ghost btn--sm" data-account-action="approve" data-role="partner" data-id="${esc(p.id)}" data-email="${esc(p.email)}">Approve</button>
        <button type="button" class="btn btn--ghost btn--sm" data-account-action="suspend" data-role="partner" data-id="${esc(p.id)}" data-email="${esc(p.email)}">Suspend</button>
        <button type="button" class="btn btn--ghost btn--sm" data-account-action="delete" data-role="partner" data-id="${esc(p.id)}" data-email="${esc(p.email)}">Delete</button>
        <button type="button" class="btn btn--ghost btn--sm" data-account-action="edit" data-role="partner" data-id="${esc(p.id)}" data-email="${esc(p.email)}" data-edit-target="${esc(boxId)}">Edit / Add Details</button>
        <button type="button" class="btn btn--ghost btn--sm" data-account-action="reset-email" data-role="partner" data-id="${esc(p.id)}" data-email="${esc(p.email)}">Send Reset Link (Email)</button>
        <button type="button" class="btn btn--ghost btn--sm" data-account-action="reset-whatsapp" data-role="partner" data-id="${esc(p.id)}" data-email="${esc(p.email)}">Send Reset Link (WhatsApp)</button>
      </div>
      <div id="${esc(boxId)}" class="admin-edit-box" style="display:none;margin-top:14px">
        <form class="contact-form compact-form" data-admin-edit-account="partner" data-id="${esc(p.id)}" data-email="${esc(p.email)}">
          <div class="form-grid">
            <label class="field"><span>Company</span><input name="company" value="${esc(p.company||'')}" /></label>
            <label class="field"><span>Contact Person</span><input name="contact" value="${esc(p.contact||'')}" /></label>
            <label class="field"><span>Phone</span><input name="phone" value="${esc(p.phone||'')}" /></label>
            <label class="field"><span>City</span><input name="city" value="${esc(p.city||'')}" /></label>
            <label class="field"><span>Email</span><input name="email" value="${esc(p.email||'')}" /></label>
            <label class="field"><span>GST</span><input name="gst" value="${esc(p.gst||'')}" /></label>
            <label class="field"><span>CIN</span><input name="cin" value="${esc(p.cin||'')}" /></label>
            <label class="field"><span>Status</span><select name="status"><option value="approved" ${(p.status||'approved')==='approved'?'selected':''}>Approved</option><option value="pending" ${p.status==='pending'?'selected':''}>Pending</option><option value="suspended" ${p.status==='suspended'?'selected':''}>Suspended</option></select></label>
          </div>
          <label class="field"><span>Address</span><input name="address" value="${esc(p.address||'')}" /></label>
          <label class="field"><span>Machines</span><input name="machines" value="${esc(p.machines||'')}" /></label>
          <label class="field"><span>Materials</span><input name="materials" value="${esc(p.materials||'')}" /></label>
          <label class="field"><span>Certifications</span><input name="certs" value="${esc(p.certs||'')}" /></label>
          <div class="form-actions"><button type="submit" class="btn btn--primary btn--sm">Save Partner Details</button></div>
        </form>
      </div>
    </div>`; }).join("");
  }

  function renderAdminAll(){
    if(!adminApp) return;
    renderAdminProjects(); renderAdminBids(); renderAdminSanitize(); renderAdminMessages(); renderAdminCustomers(); renderAdminPartners();
  }

  async function handleAdminLogin(email, pass, note){
    try {
      const data = await api("/auth/login", { method: "POST", body: { email, password: pass, role: "admin" } });
      if (data.profile?.role !== "admin") throw new Error("Invalid admin credentials.");
      setToken(data.token, data.refreshToken); await refreshData();
      if(note){ note.className="form-note is-success"; note.textContent="Admin login successful."; }
      if(adminLoginForm) adminLoginForm.reset();
      const gateForm=$("#adminGateLoginForm"); if(gateForm) gateForm.reset();
      if(onAdminPage()){ showAdminApp(); }
      else { window.location.href = "admin.html"; }
      return true;
    } catch (err) {
      if(note){ note.className="form-note is-error"; note.textContent=err.message || "Invalid admin credentials."; }
      return false;
    }
  }

  if(adminLoginForm) adminLoginForm.addEventListener("submit",(e)=>{
    e.preventDefault();
    handleAdminLogin($("#admin_email").value.trim().toLowerCase(), $("#admin_password").value, $("#adminNote"));
  });
  const adminGateLoginForm=$("#adminGateLoginForm");
  if(adminGateLoginForm) adminGateLoginForm.addEventListener("submit",(e)=>{
    e.preventDefault();
    handleAdminLogin($("#admin_gate_email").value.trim().toLowerCase(), $("#admin_gate_password").value, $("#adminGateNote"));
  });
  const adminLogout=$("#adminLogout"); if(adminLogout) adminLogout.addEventListener("click", async ()=>{
    try { await api("/auth/logout", { method: "POST" }); } catch (e) {}
    clearState();
    if(adminApp) adminApp.classList.remove("is-active");
    const n=$("#adminNote"); if(n){n.className="form-note"; n.textContent="Admin logged out."; }
    if(onAdminPage()) window.location.href = "partner.html#admin-access";
  });

  const adminProjectForm=$("#adminProjectForm");
  if(adminProjectForm) adminProjectForm.addEventListener("submit", async (e)=>{
    e.preventDefault(); if(!isAdmin()) return;
    const title=$("#ap_title").value.trim(), process=$("#ap_process").value;
    if(!title||!process){ $("#apNote").className="form-note is-error"; $("#apNote").textContent="Title and process are required."; return; }
    try {
      await mutate("POST", "/projects", {
        title, process,
        customerRef: $("#ap_customer").value.trim() || "INTERNAL",
        material: $("#ap_material").value.trim(),
        qty: $("#ap_qty").value.trim(),
        targetDate: $("#ap_date").value,
        scope: $("#ap_scope").value.trim(),
      });
      adminProjectForm.reset(); $("#apNote").className="form-note is-success"; $("#apNote").textContent="Project/RFQ added.";
      renderAdminAll(); renderPartnerBoard();
    } catch (err) { $("#apNote").className="form-note is-error"; $("#apNote").textContent=err.message; }
  });

  document.addEventListener("click", async (e)=>{
    const st=e.target.closest('[data-admin="status"]');
    if(st && isAdmin()){
      const p=loadProjects().find(x=>x.id===st.dataset.id); if(!p) return;
      try {
        await mutate("PATCH", `/projects/${p.id}`, { status: st.dataset.status });
        if(st.dataset.status==="Needs Info"){
          await api(`/projects/${p.id}/messages`, { method: "POST", body: { audience: "customer", text: "We need additional details for this project. Please reply in this thread or upload missing information." } });
          await refreshData();
        }
        if(st.dataset.status==="Accepted"){
          await api(`/projects/${p.id}/messages`, { method: "POST", body: { audience: "customer", text: "Your project has been accepted by Bhautik 3D. We will proceed with next steps." } });
          await refreshData();
        }
        renderAdminAll(); renderPartnerBoard(); renderPartnerJobs(); renderCustomerDashboard(); renderCustomerProjectDetail(p.id);
      } catch (err) { alert(err.message); }
    }
    const editBtn=e.target.closest('[data-admin="edit-project"]');
    if(editBtn && isAdmin()){
      e.preventDefault();
      const id = editBtn.dataset.editTarget || ("editproj-"+editBtn.dataset.id);
      const card = editBtn.closest('.project-card');
      const box=document.getElementById(id) || card?.querySelector('[id^="editproj-"]');
      if(box){ const isHidden=getComputedStyle(box).display==="none"; card?.parentElement?.querySelectorAll('[id^="editproj-"]').forEach(b=>{ if(b!==box) b.style.display='none'; }); box.style.display=isHidden?"block":"none"; if(isHidden){ try{box.scrollIntoView({block:'nearest',behavior:'smooth'});}catch(err){box.scrollIntoView();} } }
    }
    const delBtn=e.target.closest('[data-admin="delete-project"]');
    if(delBtn && isAdmin()){
      if(!confirm("Delete this project?")) return;
      try { await mutate("DELETE", `/projects/${delBtn.dataset.id}`); renderAdminAll(); renderPartnerBoard(); renderCustomerDashboard(); }
      catch (err) { alert(err.message); }
    }
    const award=e.target.closest('[data-award]');
    if(award && isAdmin()){
      try {
        const res = await mutate("POST", `/projects/${award.dataset.award}/award`, { email: award.dataset.email });
        $("#margin_base").value = res.basePrice || award.dataset.price || "";
        renderAdminAll(); renderPartnerBoard(); renderPartnerJobs();
      } catch (err) { alert(err.message); }
    }
    const docact=e.target.closest('[data-docact]');
    if(docact && isAdmin()){
      try {
        await mutate("PATCH", `/projects/${docact.dataset.id}/docs/${docact.dataset.docid}`, { action: docact.dataset.docact });
        renderAdminSanitize(); renderPartnerJobs(); renderCustomerProjectDetail(docact.dataset.id);
      } catch (err) { alert(err.message); }
    }
    const acct=e.target.closest('[data-account-action]');
    if(acct){
      if(!isAdmin()){ alert("Please log in as admin first."); return; }
      e.preventDefault();
      handleAdminAccountAction(acct);
    }
  });

  const bidSel=$("#adminBidProject"); if(bidSel) bidSel.addEventListener("change", renderAdminBids);
  const calcMarginBtn=$("#calcMarginBtn");
  if(calcMarginBtn) calcMarginBtn.addEventListener("click",()=>{
    const base=Number($("#margin_base").value||0); const pct=Number($("#margin_pct").value||0);
    const out = base * (1 + pct/100);
    $("#margin_out").value = out ? ("INR " + out.toFixed(2)) : "";
    $("#marginNote").className="form-note is-success"; $("#marginNote").textContent = out ? "Quote calculated. Review before publishing." : "Enter base cost and markup.";
  });
  const publishQuoteBtn=$("#publishQuoteBtn");
  if(publishQuoteBtn) publishQuoteBtn.addEventListener("click", async ()=>{
    if(!isAdmin()) return;
    const sel=$("#adminBidProject"); const p=loadProjects().find(x=>x.id===sel?.value);
    const out=$("#margin_out").value.replace(/[^\d.]/g,""); const amount=Number(out||0);
    if(!p || !amount){ $("#marginNote").className="form-note is-error"; $("#marginNote").textContent="Select project and calculate quote first."; return; }
    try {
      await mutate("POST", `/projects/${p.id}/publish-quote`, { amount });
      $("#marginNote").className="form-note is-success"; $("#marginNote").textContent="Quote published to customer portal.";
      renderAdminAll(); renderCustomerDashboard(); renderCustomerProjectDetail(p.id); renderCustomerMessages();
    } catch (err) { $("#marginNote").className="form-note is-error"; $("#marginNote").textContent=err.message; }
  });

  document.addEventListener("submit", async (e)=>{
    const ep=e.target.closest('[data-admin-edit-project]');
    if(ep && isAdmin()){
      e.preventDefault();
      const id=ep.getAttribute('data-admin-edit-project');
      const fd=new FormData(ep);
      const payload={};
      ["title","customerEmail","customerRef","domain","process","material","qty","finish","tolerance","targetDate","scope","adminNote"].forEach(k=>{ payload[k]=String(fd.get(k)||"").trim(); });
      try {
        await mutate("PATCH", `/projects/${id}`, payload);
        renderAdminAll(); renderCustomerDashboard(); renderCustomerProjectDetail(id); renderCustomerMessages(); renderPartnerBoard();
        alert('Project details saved.');
      } catch (err) { alert(err.message); }
    }
    const ea=e.target.closest('[data-admin-edit-account]');
    if(ea && isAdmin()){
      e.preventDefault();
      const id=ea.getAttribute('data-id');
      const fd=new FormData(ea);
      const payload={};
      ["company","contact","phone","city","email","status","gst","cin","address","machines","materials","certs"].forEach(k=>{ const v=fd.get(k); if(v!==null) payload[k]=String(v).trim(); });
      try {
        await mutate("PATCH", `/accounts/${id}`, payload);
        renderAdminAll(); renderPartnerBoard(); renderPartnerJobs(); renderCustomerDashboard();
        alert('Account details saved.');
      } catch (err) { alert(err.message); }
    }
  });

  const adminMsgProject=$("#adminMsgProject"); if(adminMsgProject) adminMsgProject.addEventListener("change", renderAdminMessages);
  async function pushAdminMsg(kind){
    if(!isAdmin()) return;
    const sel=$("#adminMsgProject"); const p=loadProjects().find(x=>x.id===sel?.value); if(!p) return;
    const input = kind==="customer" ? $("#adminCustomerMsgInput") : $("#adminPartnerMsgInput");
    const text=input.value.trim(); if(!text) return;
    try {
      await mutate("POST", `/projects/${p.id}/messages`, { audience: kind, text });
      input.value=""; renderAdminMessages(); if(kind==="customer"){ renderCustomerProjectDetail(p.id); renderCustomerMessages(); } else { renderPartnerJobs(); }
    } catch (err) { alert(err.message); }
  }
  const acf=$("#adminCustomerMsgForm"); if(acf) acf.addEventListener("submit",(e)=>{e.preventDefault(); pushAdminMsg("customer");});
  const apf=$("#adminPartnerMsgForm"); if(apf) apf.addEventListener("submit",(e)=>{e.preventDefault(); pushAdminMsg("partner");});

  function adminSelectedProject(){ const sel=$("#adminMsgProject"); return loadProjects().find(x=>x.id===sel?.value); }
  const gatePublishBtn=$("#gatePublishBtn"); if(gatePublishBtn) gatePublishBtn.addEventListener("click", async ()=>{
    if(!isAdmin()) return; const p=adminSelectedProject(); if(!p) return;
    try {
      await mutate("POST", `/projects/${p.id}/publish-status`);
      $("#gateNote").className="form-note is-success"; $("#gateNote").textContent="Latest status published to customer thread.";
      renderAdminMessages(); renderCustomerProjectDetail(p.id); renderCustomerMessages();
    } catch (err) { $("#gateNote").className="form-note is-error"; $("#gateNote").textContent=err.message; }
  });
  const freezeBtn=$("#freezeBtn"); if(freezeBtn) freezeBtn.addEventListener("click", async ()=>{
    if(!isAdmin()) return; const p=adminSelectedProject(); if(!p) return;
    try {
      const res = await mutate("POST", `/projects/${p.id}/freeze`);
      $("#gateNote").className="form-note is-warn"; $("#gateNote").textContent=`Production frozen for ${res.revision}.`;
      renderAdminAll(); renderPartnerJobs(); renderCustomerProjectDetail(p.id);
    } catch (err) { $("#gateNote").className="form-note is-error"; $("#gateNote").textContent=err.message; }
  });
  const unfreezeBtn=$("#unfreezeBtn"); if(unfreezeBtn) unfreezeBtn.addEventListener("click", async ()=>{
    if(!isAdmin()) return; const p=adminSelectedProject(); if(!p) return;
    try {
      await mutate("POST", `/projects/${p.id}/unfreeze`);
      $("#gateNote").className="form-note is-success"; $("#gateNote").textContent="Revision acknowledged and production resumed.";
      renderAdminAll(); renderPartnerJobs(); renderCustomerProjectDetail(p.id);
    } catch (err) { $("#gateNote").className="form-note is-error"; $("#gateNote").textContent=err.message; }
  });

  /* ---------- Boot ---------- */
  refreshData().then(() => {
    const onCustomerDashboard = !!$("#customerGateMsg") || (location.pathname.split("/").pop()==="customer-dashboard.html");
    const onPartnerDashboard = !!$("#partnerGateMsg") || (location.pathname.split("/").pop()==="partner-dashboard.html");

    const c = currentCustomer();
    if(c && custApp && onCustomerDashboard) { showCustomerApp(c); }
    else if(custApp && onCustomerDashboard) { const g=$("#customerGateMsg"); if(g) g.style.display="block"; }
    else if(c && $("#customerLoginForm")) { const n=$("#customer-session-note"); if(n) n.style.display="block"; }

    const ptnr = currentPartner();
    if(ptnr && partnerApp && onPartnerDashboard) { showPartnerApp(ptnr); }
    else if(partnerApp && onPartnerDashboard) { const g=$("#partnerGateMsg"); if(g) g.style.display="block"; }
    else if(ptnr && $("#partnerLoginForm")) { const n=$("#partner-session-note"); if(n) n.style.display="block"; }

    if(adminApp && onAdminPage()){
      if(isAdmin()) showAdminApp();
      else { const g=$("#adminGateMsg"); if(g) g.style.display="block"; }
    }
  }).catch((err) => { console.error("Could not load portal data:", err); });
})();
