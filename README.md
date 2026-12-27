# Pure Black — Adaptive Dark Theme

`pure-black.user.js` is a single Tampermonkey userscript (v2.0.1) that converts unwanted page colors to a dark palette - absolute black (`#000000`) by default - while preserving readable contrast, accents, controls, native dark themes, and all media. It needs no extension conversion, external server, build step, or dependencies.

## Install

1. Install Tampermonkey in Chromium or Firefox.
2. Install the script from the raw GitHub URL:
   <https://raw.githubusercontent.com/kijnreyyca-bot/DarkMode/main/pure-black.user.js>
   (or create a new userscript and paste the contents of `pure-black.user.js`).
3. Visit any `http://` or `https://` page. The script runs at `document-start` and adapts as the page loads.

### Automatic updates

The script header includes `@updateURL` and `@downloadURL` pointing at the raw GitHub
file, so Tampermonkey can check that URL on its own schedule and install a newer
version when one is published. A push that changes `pure-black.user.js` without
increasing `@version` would be ignored, so the repository automates the bump:

- `.github/workflows/bump-userscript-version.yml` runs on every push to `main` that
  touches `pure-black.user.js` or `Anylanguage to English/anylanguage-to-english.user.js`.
  If a changed script still has the same `@version` as before the push, the workflow
  bumps its patch version (both the header and runtime `VERSION`), commits with
  `[skip version]`, and pushes back to `main`.
- `tools/bump-userscript-version.mjs` can perform the same bump locally:
  `node tools/bump-userscript-version.mjs --file pure-black.user.js --bump`. Use
  `--set X.Y.Z` to set an explicit version or `--check` to validate that the header and
  runtime `VERSION` match.
- The workflow needs GitHub Actions enabled and write permission for `GITHUB_TOKEN`
  (it declares `contents: write`). Without Actions, run the bump command before
  pushing.

Updates are not instant: GitHub's raw content may be cached briefly, and Tampermonkey
checks for updates on its own schedule. Use Tampermonkey's check-for-updates action or
reopen the raw install URL to update immediately. If the script was installed by
pasting code instead of from the raw URL, reinstall from that URL once so future
updates are fetched automatically.

## Dashboard

Open the settings dashboard with either:

- the small floating **PB** button in the bottom-right corner, or
- the keyboard shortcut **`Alt+Shift+B`** (default, configurable on the *Site & exclusions* tab).

Close it with **Escape**, the close button, or by clicking the backdrop. The dashboard lives in an isolated open Shadow DOM (`#pure-black-dashboard`, marked `data-pure-black="off"`) and remains available even when theming is disabled globally, set to `off`, or disabled for the current site. Its DOM is built with `createElement`/`textContent` instead of `innerHTML`, so it also opens on sites enforcing a Trusted Types CSP (such as YouTube).

Tabs:

- **Appearance** — global enable toggle, mode (`auto` / `blackout` / `off`), four preset cards, six custom color inputs (color picker + CSS text), and a live preview.
- **Site & exclusions** — enable/disable the current website, website exclusion list (`disabledHosts`), element selector exclusions (`excludedSelectors`), floating-button visibility, keyboard shortcut, and settings JSON export/import.
- **Diagnostics** — debug toggle, live summary counters, compatibility issues, recorded errors, modified-element inspector (original vs. current background/text/border plus flags), raw report JSON, refresh, and report export.

Changes apply immediately without a reload whenever possible. Settings are saved on every change.

### Modes

- **`auto`** (default): detects whether the page already has a native dark theme. If so, existing dark surfaces, borders, shadows and readable text are kept; only light surfaces and low-contrast text are adjusted. Light pages get the active palette.
- **`blackout`**: forces the dark palette policy even on native dark pages, while still keeping direct controls, compact accent badges, focus rings and media intact.
- **`off`**: pauses all page styling; the dashboard stays usable and settings remain saved.

The Tampermonkey menu also offers enable/disable on this site, mode toggle (Auto/Blackout), open settings dashboard, and re-scan now. Menu actions now apply live instead of reloading.

### Presets and custom colors

| Preset | Background | Surface | Text | Secondary text | Border | Accent |
| --- | --- | --- | --- | --- | --- | --- |
| **Pure Black** | `#000000` | `#000000` | `#f2f2f2` | `#b0b0b0` | `rgba(255,255,255,0.16)` | `#0d6efd` |
| **AMOLED** | `#000000` | `#060606` | `#f5f5f5` | `#bdbdbd` | `rgba(255,255,255,0.2)` | `#4d8dff` |
| **Midnight** | `#0b1220` | `#111b30` | `#e8eefc` | `#aebdd8` | `#2b3a57` | `#6ea8fe` |
| **Dim** | `#121212` | `#1b1b1b` | `#e8e8e8` | `#b8b8b8` | `#343434` | `#7aa2f7` |

Pure Black keeps the historical derived tiers (soft `#d9d9d9`, dim `#969696`). For custom palettes, soft and dim are derived by mixing text/secondary text and secondary text/background. Editing any custom color input switches the preset to `custom`; if the previous preset was not already custom, the other fields are seeded from the active palette. Invalid color values are rejected with status feedback and the input reverts. The palette is exposed to the page as `--pb-palette-bg`, `--pb-palette-surface`, `--pb-palette-fg`, `--pb-palette-fg-soft`, `--pb-palette-fg2`, `--pb-palette-fg-dim`, `--pb-palette-border`, and `--pb-palette-accent`.

### Settings, storage and migration

Settings are stored as JSON under `pure-black-settings-v2` through `GM_getValue`/`GM_setValue`, falling back to `localStorage`. The schema is:

```json
{
  "version": 2,
  "enabled": true,
  "mode": "auto",
  "disabledHosts": [],
  "preset": "pure-black",
  "customColors": {
    "bg": "#000000", "surface": "#000000", "text": "#f2f2f2",
    "secondaryText": "#b0b0b0", "border": "rgba(255,255,255,0.16)", "accent": "#0d6efd"
  },
  "excludedSelectors": [],
  "shortcut": "Alt+Shift+B",
  "floatingButton": true,
  "debug": false
}
```

- **Migration**: if `pure-black-settings-v2` is absent, the legacy `pure-black-config-v1` key (which held at least `mode` and `disabledHosts`) is read, normalized to the v2 schema, and written once to `pure-black-settings-v2`. All later writes use the v2 key; the legacy key is left untouched.
- **Export/import**: the *Site & exclusions* tab exports a pretty-printed JSON file and fills the textarea; paste JSON there and choose Import to restore. Input is normalized: unknown modes/presets fall back to defaults, invalid colors/shortcuts are ignored, invalid CSS selectors are dropped, and host patterns are trimmed/lowercased/deduplicated. Import errors are reported without changing current settings.
- **Reset**: restores defaults and re-themes immediately.

### Exclusions

- **Website exclusions** match the current hostname. `example.com` and `*.example.com` both normalize to `example.com` and match its subdomains; `*` matches every site. A per-site toggle simply adds/removes the current hostname.
- **Element exclusions** are CSS selectors validated before saving. Matched elements and their subtrees are left untouched; removing a selector re-themes them.
- **Attribute opt-outs** still work for arbitrary elements: `data-pure-black="off"` (any value other than `on`), `data-pb-ignore`, and `data-pb-own`.

## Diagnostics

Diagnostics are local-only and never sent anywhere. With debug mode off, no per-change console output is produced; only errors are recorded in memory and `console.warn` is emitted when debug is on.

The JSON report and dashboard include:

- `hostname`, page URL/title, version, generated timestamp;
- `theme`: detected native theme, active policy, applied attribute, active palette id;
- `counts`: processed visits, currently modified elements, skipped total with breakdown (`excluded`, `media`, `hidden`, `transitioning`), exclusion counts;
- `settings`: sanitized active settings including excluded hosts/selectors;
- `observer`: callbacks, mutations, added/removed nodes, attribute/character-data mutations;
- `performance`: pass counts/timing (last/average/max ms), theme checks, full rescans, style recoveries, queue sizes, tracked roots, active transitions;
- `compatibility`: frame counters (`sameOrigin`, `crossOrigin`, `restricted`) and issues (for example closed shadow roots, cross-origin frames, sandboxed frames without `allow-same-origin`) with count and first/last seen timestamps;
- `errors`: deduplicated recent errors with scope, message, count and timestamps.

The modified-element inspector shows, for each currently modified connected element, its label, text snippet, `data-pb-*` flags, custom `--pb-*` values, and original vs. current background/text/border colors.

## What is preserved

- Images, GIFs, video/players, canvas, WebGL, inline SVG, and any element with a `url()` / `image-set()` background.
- Translucency of overlays, scrims and glass surfaces: when their background is dark-themed, the original alpha is preserved (for example `rgba(0,0,0,0.6)` stays see-through), so images and media behind modals or hover overlays stay visible.
- Colored page controls (buttons, links-as-buttons, inputs), compact accent badges/marks, focus outlines and focus box-shadows, readable text and accents.
- The YouTube player progress bar, chapter hover preview and scrubber dot are explicitly colored `#997570` (reddish gray) in all modes/palettes.
- Native dark page surfaces in `auto` mode.
- User CSS `::selection`/placeholder overrides are scoped so protected elements keep their own styling.

## Frames and Shadow DOM

- `@noframes` keeps the script from running independently inside child frames.
- The top document themes same-origin frames it can access through `contentDocument`, including dynamically inserted, nested (up to depth 8), and navigated frames. Palette changes propagate to discovered same-origin frame documents.
- Cross-origin frames and sandboxed frames lacking `allow-same-origin` cannot be accessed; they are left untouched and reported as compatibility issues without attempting to bypass browser security.
- Open shadow roots are discovered and styled, including roots attached before insertion or later via the `attachShadow` hook. Closed shadow roots cannot be accessed and are reported as compatibility issues instead of being themed.

## Module layout

The userscript keeps its behavior in named namespaces and exposes them on `window.__pureBlack` (both `unsafeWindow`/page window where writable and `window`):

- `SettingsManager` — defaults, v2 normalization, persistence/migration, update/replace/reset, import/export, subscriptions.
- `ExclusionManager` — attribute/selector exclusions, selector validation cache, release helpers.
- `SiteCompatibility` — host matching, per-site enable, frame counters and compatibility issues.
- `ThemeManager` — native theme detection, policy computation and reporting state.
- `ColorAnalyzer` — color parsing/compositing/gradients.
- `ContrastManager` — contrast math and readable foreground/border planning.
- `DOMProcessor` — per-element analysis and flag/custom-property commits.
- `ShadowDOMHandler` — root records, open shadow discovery and frame discovery.
- `DynamicContentHandler` — mutation queues, rescans, theme checks and frame stats.
- `MediaProtection` — protected tags and media-background predicates.
- `PerformanceMonitor` — processing-pass and observer statistics.
- `DiagnosticsManager` — errors, inspector, report and JSON export.
- `DashboardManager` — Shadow-DOM dashboard lifecycle (`init`, `open`, `close`, `toggle`, `isOpen`, `refresh`, status).
- `ExportManager` (internal) — Blob download helper for settings/report export.

`window.__pureBlack` also exposes `version`, `hostname`, `openDashboard()`, `closeDashboard()`, and `getReport()`. Example:

```js
window.__pureBlack.openDashboard();
window.__pureBlack.SettingsManager.update({ preset: 'midnight' });
JSON.parse(window.__pureBlack.DiagnosticsManager.exportReport()).counts;
```

## Known limitations

- Stylesheets changed by mutating `CSSStyleRule.style` directly or by reassigning a page's `adoptedStyleSheets` may not be detected automatically; `<style>` content changes, `insertRule`/`deleteRule`, and `replace`/`replaceSync` are handled.
- Elements with `url()` or `image-set()` backgrounds are preserved as a whole, so cover overlays/backgrounds on such elements are not converted.
- Non-`<main>` very large wrappers (over ~45% of the viewport) are skipped by pointer/focus-driven rescans but still reachable via DOM mutations and full rescans.
- Extremely dynamic `:hover`/`:focus-visible` states are refreshed on pointer/focus events; exotic pseudo-classes that change without a DOM or event trigger can lag until the next rescan.
- `color-scheme` and `prefers-color-scheme` changes trigger a theme re-check on browsers that expose `matchMedia` change events.
- Closed shadow roots, cross-origin frames, and sandboxed frames without same-origin access are not themed (browser security boundaries) and are reported in diagnostics instead.
- The dashboard shortcut listens on the top document; while keyboard focus is inside a child frame, click the page first so the shortcut reaches the top document.
- Settings changes are live within the current page/tab and persisted for future loads; cross-tab live synchronization is not implemented.
- The dashboard and diagnostics are designed for Tampermonkey with the listed grants; the UI is not injected into cross-origin frames.

## Tests

A headless Chrome CDP suite lives in `tests/pure-black/`. From the repository root:

```powershell
node --check pure-black.user.js
node tests/pure-black/run.mjs
```

Fixtures cover light pages (`fixture.html`), native dark pages (`native-dark.html`), dynamic behavior including shadow DOM, hover/focus, CSSOM updates and theme switching (`dynamic.html`), a 700-row generated DOM (`large.html`), flicker-free handling of reactive attribute, CSSOM and theme churn (`flicker.html`), the YouTube progress bar override (`youtube.html`), Pinterest-style translucent overlays/scrims over images (`pinterest.html`), and same-origin/dynamic/cross-origin/sandboxed frame scenarios (`iframe.html`, `frame.html`).

**Actual result in this environment:** `node --check pure-black.user.js` passes, and the suite reports **238 passed, 0 failed** in headless Chrome (Chromium) on Windows. This includes the original 164 engine/preservation checks plus new checks for API namespaces, legacy v1→v2 migration, dashboard Shadow DOM/ARIA dialog-tab state/floating button/shortcut/Escape behavior, presets and custom colors (live preview, invalid input rejection, seeding from presets), global/site/mode toggles, selector and host exclusions and validation, import/export/reset, debug logging gating, diagnostics report fields/inspector/export, persistence across reload, same-origin iframe theming (including palette updates and cleanup), cross-origin/sandboxed frame reporting, and dashboard initialization/opening under an enforced `require-trusted-types-for 'script'` CSP like YouTube's.

**Not verified here:** Firefox execution was not run in this environment. The code uses standard DOM/CSS APIs with fallbacks (for example constructable stylesheets with `<style data-pb-own>` fallback), but Firefox behavior for dashboard rendering, `CSS.supports('selector(...)')`, frames, and `GM_*` storage should be confirmed manually in Tampermonkey for Firefox. Real-site behavior beyond the fixtures (including YouTube/Pinterest live pages) relies on the existing targeted tests and selectors rather than live-site automation.
