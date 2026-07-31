# Bhautik 3D Innovations — Corporate Website

Static corporate website for **Bhautik 3D Innovations** — an India-based engineering
company building sustainable mobility: heavy-lift H2-VTOL drones, hydrogen retrofit
kits, H2/Diesel blended IC engines, Type 3 & Type 4 hydrogen tanks, and CAD/CAE/CFD
engineering services.

**Tagline:** Dream &middot; Design &middot; Deploy — *"Turning concepts into manufacturable
reality — faster, leaner, smarter."*

## Sections

- **Hero** — animated stat counters, gradient headline, background product render
- **About** — mission, focus areas, partner logos (DIMEX Green, Applied Aero-Labs, Huezone Solutions)
- **Capabilities** — three pillars: Products & Platforms, Engineering Services, SkillBridge Academy
- **Products** — HA-LE Heavy-Lift VTOL Drones, H2Fit, On-Road Mobility, Type 3/4 Tanks, H2/Diesel IC Engines — framed as "Proof of Work" for our product design & development expertise
- **Hydrogen** — "Our Bet on Hydrogen" stat block
- **Services** — structural optimization / CAD / CFD showcase gallery
- **Why Now** — "Cost of Inaction" urgency section: free 30-min feasibility review, WhatsApp / phone / email CTAs
- **Insights** — curated LinkedIn posts with links
- **SkillBridge** — training tracks (Simulation, Design, Testing, Soft Skills)
- **Approach** — Dream → Design → Test → Deploy
- **Team** — founders & advisors
- **Contact** — phone, email, address, LinkedIn / WhatsApp

## Features

- 3 color themes: **Ignition** (brand orange, default), **Hydrogen**, **Eco** — each with light & dark mode
- Sticky blurred navigation with scroll-spy active states
- Scroll progress bar, reveal-on-scroll animations, animated counters
- Fully responsive (desktop → mobile) with a mobile menu
- Reduced-motion support (`prefers-reduced-motion`)

## Files

| Path | Description |
| --- | --- |
| `index.html` | Page structure & content |
| `styles.css` | Theme tokens, layout & responsive styles |
| `script.js` | Theme picker, nav, scroll spy, counters, reveals |
| `assets/` | Optimized images (logo, products, team, engineering galleries) |

## Usage

Serve the folder with any static server, e.g.:

```bash
cd bhautik3d
python3 -m http.server 8000
```

Then open <http://localhost:8000>.

## Notes

- Theme preference is persisted in `localStorage` under `b3d-theme`.
- Source materials (`.pptx`, `.pdf`, `Images.zip`, `Images/`) are **not** committed —
  see `.gitignore`.
- Default theme is Ignition in light mode.
