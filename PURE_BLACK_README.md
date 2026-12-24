# Pure Black — Adaptive Dark Theme

`pure-black.user.js` is a Tampermonkey userscript that converts unwanted page colors to absolute pure black (`#000000`) while preserving readable contrast, accents, controls, native dark themes, and all media.

## Install

1. Install Tampermonkey in Chromium or Firefox.
2. Create a new userscript and paste the contents of `pure-black.user.js` (or open the file with Tampermonkey's install flow).
3. Visit any `http://` or `https://` page. The script runs at `document-start` and adapts as the page loads.

## Modes

The Tampermonkey menu offers:

- **Enable/disable on this site** — toggles the host in `disabledHosts` and reloads.
- **Mode: Auto / Blackout** — cycles between the two and reloads.
- **Re-scan this page now** — forces a theme check and full rescan.

Modes:

- **`auto`** (default): detects whether the page already has a native dark theme. If so, existing dark surfaces, borders, shadows and readable text are kept; only light surfaces and low-contrast text are adjusted. Light pages get pure black surfaces.
- **`blackout`**: forces the pure-black surface policy even on native dark pages, while still keeping direct controls, compact accent badges, focus rings and media intact.
- **`off`**: disables all styling (can be set directly in config; the menu cycles only Auto/Blackout).

Config is stored under the key `pure-black-config-v1` via `GM_getValue`/`GM_setValue`, falling back to `localStorage`:

```json
{ "mode": "auto", "disabledHosts": [] }
```

## What is preserved

- Images, GIFs, video/players, canvas, WebGL, inline SVG, and any element with a `url()` / `image-set()` background.
- Translucency of overlays, scrims and glass surfaces: when their background is blackened, the original alpha is preserved (for example `rgba(0,0,0,0.6)` stays see-through), so images and media behind modals or hover overlays stay visible.
- Colored page controls (buttons, links-as-buttons, inputs), compact accent badges/marks, focus outlines and focus box-shadows, readable text and accents.
- The YouTube player progress bar, chapter hover preview and scrubber dot are explicitly colored `#997570` (reddish gray) in all modes.
- Native dark page surfaces in `auto` mode.
- User CSS `::selection`/placeholder overrides are scoped so protected elements keep their own styling.

## Exceptions

Add any of these attributes to an element to leave it and its subtree untouched:

- `data-pure-black="off"` (any value other than `on`; `data-pure-black="on"` does not protect).
- `data-pb-ignore`
- `data-pb-own` (used internally for the script's own fallback styles)

Exceptions can be added or removed at runtime; adding one releases the subtree and removing it triggers reprocessing.

## Frames and Shadow DOM

- `@noframes` keeps iframes, embedded players and third-party frames untouched. The flip side is that content inside iframes is not themed.
- Open shadow roots are discovered and styled, including roots attached before insertion or later via the `attachShadow` hook. Closed shadow roots cannot be accessed and are not themed.

## Known limitations

- Stylesheets changed by mutating `CSSStyleRule.style` directly or by reassigning a page's `adoptedStyleSheets` may not be detected automatically; `<style>` content changes, `insertRule`/`deleteRule`, and `replace`/`replaceSync` are handled.
- Elements with `url()` or `image-set()` backgrounds are preserved as a whole, so cover overlays/backgrounds on such elements are not converted.
- Non-`<main>` very large wrappers (over ~45% of the viewport) are skipped by pointer/focus-driven rescans but still reachable via DOM mutations and full rescans.
- Extremely dynamic `:hover`/`:focus-visible` states are refreshed on pointer/focus events; exotic pseudo-classes that change without a DOM or event trigger can lag until the next rescan.
- `color-scheme` and `prefers-color-scheme` changes trigger a theme re-check on browsers that expose `matchMedia` change events.

## Tests

A headless Chrome CDP suite lives in `tests/pure-black/`. From the repository root:

```powershell
node --check pure-black.user.js
node tests/pure-black/run.mjs
```

Fixtures cover light pages (`fixture.html`), native dark pages (`native-dark.html`), dynamic behavior including shadow DOM, hover/focus, CSSOM updates and theme switching (`dynamic.html`), a 700-row generated DOM (`large.html`), flicker-free handling of reactive attribute, CSSOM and theme churn (`flicker.html`), the YouTube progress bar override (`youtube.html`), and Pinterest-style translucent overlays/scrims over images (`pinterest.html`). The suite currently reports 164 passing checks.
