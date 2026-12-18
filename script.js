(function () {
  "use strict";

  const root = document.documentElement;
  const $ = (sel, ctx = document) => ctx.querySelector(sel);
  const $$ = (sel, ctx = document) => Array.from(ctx.querySelectorAll(sel));

  /* ---------- Theme: palette + mode ---------- */
  const DEFAULT_PALETTE = "ignition";
  const PALETTES = {
    ignition: { label: "Ignition", dot: "#ed7d31" },
    hydrogen: { label: "Hydrogen", dot: "#22d3ee" },
    eco:      { label: "Eco",      dot: "#22c55e" },
  };

  const palettesList = Object.keys(PALETTES);

  const getStored = () => {
    let raw;
    try { raw = localStorage.getItem("b3d-theme"); } catch (e) {}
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
    try { localStorage.setItem("b3d-theme", JSON.stringify({ p: palette, m: mode })); } catch (e) {}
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
})();
