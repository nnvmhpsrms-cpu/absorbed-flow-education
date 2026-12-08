# Liquid glass redesign — spec

Reference studied: liquidjournal.app (landing page, signed-in dashboard, Appearance panel).
We take the **style and layout patterns**, not their assets: no wallpapers, 3D ring renders,
logo, copy or code of theirs. Pictures come from our own `site-full/photo/` set (plus anything
new we shoot or license).

---

## 1. The look

### Glass panes (the core of it)
Light theme, over a photo:
```css
.glass {
  background:
    linear-gradient(160deg, rgba(255,255,255,.30), rgba(255,255,255,.05) 55%, rgba(255,255,255,.13)),
    rgba(255,255,255,.24);
  backdrop-filter: blur(14px) saturate(1.36) brightness(1.13);
  border-radius: 22px;            /* 18px for tall panes, 10–14px for bars */
  box-shadow: 0 14px 36px -16px rgba(0,0,0,.28);
  position: relative;
}
/* the specular rim: a 1px gradient ring, bright at top-left and bottom-right corners */
.glass::after {
  content:""; position:absolute; inset:0; border-radius:inherit; padding:1px; pointer-events:none;
  background: linear-gradient(135deg, rgba(255,255,255,.8), rgba(255,255,255,.28) 16%,
              transparent 36% 64%, rgba(255,255,255,.22) 86%, rgba(255,255,255,.5));
  -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  -webkit-mask-composite: xor; mask-composite: exclude;
}
```
Dark theme ("smoked glass"): `rgba(12,12,14,.42)`, `blur(18–22px) saturate(1.2–1.6)`,
1px border `rgba(255,255,255,.15)`, inset top line `rgba(255,255,255,.13)`.

### Raised "liquid" buttons
Plates that press in, never move:
- face: vertical gradient `#fff → #f6f6f7 → #ececee` (light) or the accent colour
- inset top highlight `rgba(255,255,255,.95)` 1px, faint inset bottom shade
- a solid 2px lip underneath + 3px soft shadow + a long soft drop shadow
- optional diagonal shine stripe across the face (112°)
- radius 12px, height 36px, 13.5px / 600
- dark/primary version: accent face with a coloured glow below

### Pills and chips
Fully round, 24px tall, 11.5px / 700, tinted at ~7% ink; dot-prefixed tags.

### Type
- **Satoshi** (Fontshare, free for commercial use; self-host it)
- numbers big and heavy: 66px / 780 / −2% tracking, with a gradient text fill
- section labels: small caps style, 10.8px / 500 / +5% tracking, grey
- body text: 14.4px, ink `#2e3135` (light) or `#f4f4f5` (dark)

### Backgrounds
- a full-bleed photo behind everything, slightly oversized so it can drift
- glass panes frost whatever sits behind them
- start with our own: glacier-mist, peak-fog, ice-wall, forest-creek

---

## 2. Customization (their Appearance panel → ours)

Everything hangs off attributes on `<html>`, with values saved in `localStorage`:

| Setting | Theirs | Ours (proposed) |
|---|---|---|
| Theme | Midnight, Onyx, Platinum, Light | the same four: 2 dark, 2 light |
| Accent | ~16 colours (`data-accent`) | 6–8 colours |
| Text ink | Graphite, Ink, Espresso, Navy | Graphite, Ink, Navy |
| Background | wallpaper library + upload + dim/size | our photo set + dim slider |
| Buttons | Liquid / Chrome / Static, with variants | Liquid + Flat |
| Font | Satoshi, Geist, Gambetta, Mono | Satoshi, plus a serif for reading |
| Look | page fade-in, tab style (top bar / pill / flat) | page fade-in on/off |
| Extras | click sounds, 3D cursor, music, snow | skip |

The panel layout to copy:
- a modal with a live preview on the left
- tabs on the right
- a "Save this look" button
- "Reset to default"

---

## 3. Scroll animations on their landing page (and how we do each)

All are JS-driven (no CSS scroll timelines). Everything sits in one scrolling container.

1. **Rotating hero headline + selection box**
   - The headline swaps phrases with a blur cross-fade.
   - A design-tool style selection rectangle (1px edges, 4 corner dots, a flash fill) springs
     to wrap the key word.
   - The same box hops onto a highlighted word in each later heading as it scrolls into view.
2. **3D object parallax in the hero**
   - Big glossy shapes on the left and right, with blurred copies behind them for depth.
   - A dot-grid canvas sits behind.
3. **Logo tiles that grow in**
   - A row of app tiles. CSS variables driven by scroll progress scale and morph them from
     small squircles to full cards as the row enters.
4. **Pinned mountain push-in** (their showpiece)
   - The section is pinned for about 3 screens of scrolling.
   - 5 photo layers (sky, far, summit, near, mist) each translate and scale at different rates,
     like a camera pushing in.
   - The headline sits on its own plane. Then lines fade in one at a time
     (opacity 0→1, rise 20px), and leave by drifting up and out.
   - A closing paragraph rises in after the pin releases.
5. **Nav underline**: a small dash under the top nav slides and stretches to the section you're in.
6. **Pop-ins**: images and cards fade in with a spring when they reach the screen.
7. **Ambient**: snow and ornaments (seasonal; skip).

Feasibility notes:
- (4) needs the photo cut into depth layers. We can fake it with 3 layers: photo, mist overlay,
  text planes. Or cut one of our photos into layers.
- Everything else is plain JS + CSS. No library is needed.
- All motion is switched off for `prefers-reduced-motion`.

---

## 4. Page mapping: their layout × our content

### Public landing (`/welcome`, after the black-hole intro)
1. **Glass top nav**:
   - logo left, centred links
   - theme switch + raised **Sign in with Discord** on the right
   - the sliding section dash
2. **Hero**:
   - "See what moves *beneath* the price." The selection box wraps *beneath*.
   - It rotates through the five layers: the auction / the flow / dealer positioning /
     the macro backdrop / your own process.
   - Buttons: **Join the Discord** (raised dark) and **See what's inside** (glass).
   - Stat row: 136 lessons · 355 terms · 23 replays · free via Discord.
   - Two floating glass cards, e.g. "Start here: What is the auction?" and
     "Term of the day: GEX".
3. **Tools and companies covered**: our `/logos` as growing tiles.
4. **"Start at the foundation. Work your way down."**: two columns, the five layers with
   highlighted words.
5. **Pinned mountain section**:
   - "Price is only the surface."
   - Then one line per layer fades in.
   - Closing line: "Start with the auction. Build the full picture."
6. **"Eight surfaces. One way in."**: glass card grid (Curriculum, Scenarios, Ladder lab,
   Tools, Resources, Books, Glossary, Writing).
7. **Member-area preview**: a framed screenshot of the member area, with callout pills pointing
   at each part.
8. **Access**: one glass "pricing" card (Free, with your Discord role) and the Discord button.
9. **Closing CTA + footer**: "Follow Absorbed" socials.

### Sign-in (`/signin`)
Their sign-in layout:
- a centred glass card on a photo
- "Welcome back"
- one big **Continue with Discord** button
- a link back to /welcome

### Member area (~770 pages: `site-full/`)
Dashboard shell:
- a glass top bar with nav pills: Curriculum, Scenarios, Tools, Glossary, Books, Labs, Search
- an **Appearance** button
- content in frosted panes over the chosen background
- lesson and book pages: the reading column becomes one large pane, with the sidebar as
  a second pane

---

## 5. How we'd build it

- **Member pages** are compiled HTML with no source project. They already run on semantic
  CSS variables (`--void --paper --surface --raised --float --ink --muted --line --lift-glass
  --edge-top --shadow-* --blur-*`) plus a light-theme switch.
  - So: one `glass.css` that overrides those tokens and adds the glass surfaces.
  - Plus one small `glass.js` for the Appearance panel and the background layer.
  - `server.js` injects both into every HTML response, so no page is hand-edited.
- **/welcome and /signin** are rebuilt by hand as new pages with the scroll animations above.
- **The black-hole intro stays** as the entry and hands off to the new /welcome.
- **Order:**
  1. tokens + glass.css, checked on 3–4 page types
  2. Appearance panel
  3. /signin
  4. /welcome with animations
  5. a pass over the odd pages: tools with charts, DOM ladder, KaTeX formulas
