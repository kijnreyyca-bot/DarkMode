# AnyLanguage to English

A Tampermonkey-compatible userscript that detects foreign-language text on webpages
and translates it into English. It ships with 63 Wiktionary-derived language
dictionaries that are downloaded lazily—only the index on pages with no foreign text,
and only the specific language file(s) a page actually needs.

- **Userscript:** [`anylanguage-to-english.user.js`](anylanguage-to-english.user.js)
- **Install URL (Tampermonkey):**
  <https://raw.githubusercontent.com/kijnreyyca-bot/DarkMode/main/Anylanguage%20to%20English/anylanguage-to-english.user.js>
- **Source folder:** `Anylanguage to English/` in
  <https://github.com/kijnreyyca-bot/DarkMode>

## Features

- Detects Japanese, Korean, Chinese, Russian, Ukrainian, Bulgarian, Kazakh, Arabic,
  Persian, Urdu, Hebrew, Indic scripts, Southeast Asian scripts, Greek, and 35
  Latin-script languages. 63 languages are included.
- **Lazy database loading:** starts with `index.txt` (~34 KB). A language file
  (`languages/<code>.txt`) is fetched only after that language is detected. Unused
  languages are never downloaded.
- **Three engines:**
  - **Smart (default):** exact dictionary matches stay offline; longer or unknown
    sentences go to an online translator, with a partial dictionary result used as a
    fallback if online translation fails.
  - **Dictionary only (offline):** uses only the downloaded Wiktionary dictionaries.
    Never sends page text to an online service.
  - **Online only:** skips language dictionaries entirely (still uses the index for
    detection) and sends detected text to the online providers.
- Handles static pages, text added later by JavaScript (MutationObserver), text
  mutations, and open/nested **Shadow DOM** content.
- Reversible translation: **Show original / Show English** toggle restores the page
  and re-applies cached translations.
- **Per-site disable** and **auto-translation pause**, persisted across reloads.
- Isolated dashboard in a Shadow DOM, safe on pages using strict Trusted Types CSP,
  with keyboard shortcut `Alt+Shift+T` and `Escape` to close.
- Excludes code/pre blocks, inputs, textareas, editable areas, `.notranslate`,
  `translate="no"`, `[data-anylang-ignore]`, SVGs, templates, URLs, email addresses,
  numbers, **YouTube caption overlays** (static, dynamically added, and text
  replaced while a video plays), and **YouTube video titles** (watch page, feed,
  search/playlist lockups, Shorts, and the player/embed title overlay, including
  titles replaced or added during single-page navigation).
- No build step or bundler is required to install the userscript.

## Installation

1. Install a userscript manager such as [Tampermonkey](https://www.tampermonkey.net/)
   in your browser.
2. Open the raw install URL above. Tampermonkey should recognize the `.user.js` file
   and offer to install it. Alternatively, create a new script and paste the contents
   of `anylanguage-to-english.user.js`.
3. Make sure the userscript manager allows requests to:
   - `raw.githubusercontent.com` (language index and dictionaries),
   - `api.mymemory.translated.net` (online provider),
   - `translate.googleapis.com` (fallback online provider).
   These are already listed with `@connect` in the script header.
4. Visit a page in a supported foreign language. Translation starts automatically.

The default online state is **Smart** with auto-translation enabled. Use the on-page
dashboard button **文A** or press `Alt+Shift+T` to change engines, pause translation,
show the original text, or disable the script on the current website.

### Automatic updates

The script header includes `@updateURL` and `@downloadURL` pointing at the raw GitHub
file. Tampermonkey checks that URL on its own schedule and installs the new version
when the `@version` in the header is higher than the installed one. A push that
changes the userscript **without** increasing `@version` is ignored by userscript
managers.

This repository automates the version bump:

- The workflow `.github/workflows/bump-userscript-version.yml` runs on every push to
  `main` that touches
  `Anylanguage to English/anylanguage-to-english.user.js`. If `@version` was not
  changed in that push, it bumps the patch version, commits it with
  `[skip version]`, and pushes back to `main`. Tampermonkey then sees the higher
  version on its next update check.
- `node tools/bump-version.mjs` bumps `@version` and the runtime `VERSION` constant
  together. `--set 1.2.0` sets an explicit version and `--check` validates that both
  entries match without modifying the file. If you bump the version yourself before
  pushing, the workflow detects the change and does nothing.
- The workflow requires GitHub Actions to be enabled and **Read and write**
  permissions for `GITHUB_TOKEN` (the workflow declares `contents: write`). If Actions
  are unavailable, just run `node tools/bump-version.mjs` before pushing.

Updates are not instant: GitHub's raw content can be cached for a few minutes and
Tampermonkey only checks periodically (depending on its update settings). To update
immediately, use Tampermonkey's check-for-updates action in the dashboard/Utilities
area, or open the raw install URL again. Setting a shorter update-check interval in
Tampermonkey's settings makes periodic checks more frequent.

> **Privacy:** Smart and Online only modes send text not handled locally to MyMemory
> and, on failure, Google. Dictionary only mode makes no provider requests. See
> [NOTICE.md](NOTICE.md) for attribution and provider details.

## Usage

### On-page dashboard

A small **文A** floating button appears in the bottom-right corner of the page.
Clicking it opens the settings panel:

| Control | Behavior |
| --- | --- |
| Status area | Shows idle / translating / translated / paused / site-disabled status, the last detected language, loaded dictionaries, and any failure count. |
| **Show original / Show English** | Toggles the page between the translated view and the restored original text. Pending content is translated when switching back to English. |
| **Retranslate** | Clears tracked translations and re-scans the page with the current settings. |
| **Auto-translate this page** | Turning it off restores the original text, pauses observation, and leaves new content untouched. Turning it on again resumes and translates pending content. |
| **Engine** | Switches between Smart, Dictionary only, and Online only; the page is re-translated with the new engine. |
| **Disable on this website** | Restores the original text, ignores new content on the hostname, and persists the hostname in `disabledHosts`. |
| Error line | Hidden when there are no issues. Otherwise shows the total issue count and the most recent issue. |

Keyboard shortcuts:

- `Alt+Shift+T` — open/close the dashboard.
- `Escape` — close the dashboard when open.

The dashboard mounts once as `#anylang-root` with an open Shadow DOM. Host page CSS
cannot style the FAB or panel, and dashboard text is ignored by the translator.

### Persistence

Settings are stored with `GM_getValue`/`GM_setValue` when running under Tampermonkey,
falling back to `localStorage` in plain pages and tests. The keys are:

- `anylang-settings-v1` — JSON `{ "enabled": true, "engine": "smart", "disabledHosts": [] }`
- `anylang-db-base-v1` — optional database base URL override.

`disabledHosts` accepts hostnames, `*.example.com` wildcards, subdomains, and pasted
URLs; entries are normalized to lowercase hostnames.

### Public page API

For debugging and automation, the userscript exposes `window.__anyLang` with:

- `ready` — promise resolving after initialization and the initial scan.
- `getReport()`, `getStats()`, `getStatus()`, `getErrors()`, `getSettings()`
- `translateText(text, lang, { engine })`, `translatePage()`, `reprocess()`
- `loadLanguage(code)`, `showOriginal()`, `showEnglish()`, `whenIdle()`
- `updateSettings(patch)`, `setEnabled(value)`, `setEngine(value)`, `setSiteDisabled(value)`
- `helpers`: `parseIndex`, `parseDatabase`, `splitTextByBytes`, `utf8Length`,
  `normalizeSettings`, `hostMatches`

`window.__ANYLANG_CONFIG__` can be set before the userscript evaluates to override
`dbBase`, `mymemoryEndpoint`, `googleEndpoint`, and `forceFetch` (used by the test
harness; not required for normal use).

## Supported languages (63)

The dictionary index is generated from English Wiktionary translations. Each included
language currently has at least 20 entries; Croatian fell below that threshold during
generation and is not included.

- **East Asian:** `ja` Japanese, `ko` Korean, `zh` Chinese (Simplified/Mandarin)
- **Cyrillic:** `ru` Russian, `uk` Ukrainian, `bg` Bulgarian, `kk` Kazakh
- **Latin-script / European and others:** `es` Spanish, `fr` French, `de` German,
  `pt` Portuguese, `it` Italian, `nl` Dutch, `sv` Swedish, `da` Danish, `fi` Finnish,
  `is` Icelandic, `ga` Irish, `cy` Welsh, `eu` Basque, `gl` Galician, `ca` Catalan,
  `eo` Esperanto, `sq` Albanian, `af` Afrikaans, `sw` Swahili, `id` Indonesian,
  `ms` Malay, `tl` Tagalog, `vi` Vietnamese, `tr` Turkish, `az` Azerbaijani,
  `uz` Uzbek, `pl` Polish, `cs` Czech, `sk` Slovak, `hu` Hungarian, `ro` Romanian,
  `sl` Slovenian, `lt` Lithuanian, `lv` Latvian, `et` Estonian
- **Right-to-left:** `ar` Arabic, `fa` Persian, `ur` Urdu, `he` Hebrew
- **Indic:** `hi` Hindi, `mr` Marathi, `ne` Nepali, `bn` Bengali, `gu` Gujarati,
  `ta` Tamil, `te` Telugu, `kn` Kannada, `ml` Malayalam, `si` Sinhala
- **Southeast Asian:** `th` Thai, `lo` Lao, `km` Khmer, `my` Burmese
- **Other:** `hy` Armenian, `ka` Georgian, `el` Greek

Detection combines Unicode script ranges (for scripts that are strongly tied to a
language) with per-language marker words and accent/character signals stored in
`index.txt`. For shared scripts (Cyrillic, Arabic/Persian/Urdu, Devanagari, and Latin),
the script's candidate languages are scored by matching markers and signals, with
`lang` attributes used as tie-breakers. Kanji-only text uses the Japanese dictionary
when the page or element declares `lang="ja"`, otherwise Chinese. An English-word guard
prevents ordinary English text from being translated just because it shares a word
with Dutch, Afrikaans, or another language.

Latin-script detection is inherently approximate; short texts made only of
internationally common words may be left alone or assigned the wrong language. Use
explicit `lang` attributes or a longer phrase to help. The detection details are in
[`tools/language-metadata.mjs`](tools/language-metadata.mjs) and the generated
`index.txt`.

## How translation works

### 1. Lazy loading

1. On page start the script fetches `index.txt` from the database base URL and renders
   the dashboard.
2. It scans translatable text nodes and detects a language code for each.
3. For each newly detected language it fetches `languages/<code>.txt` once and caches
   the parsed dictionary in memory. Concurrent requests for the same file are
   de-duplicated.
4. On an English-only page, only `index.txt` is requested; no language file is fetched.

### 2. Dictionary format

`index.txt` has comment lines starting with `#` and one row per language:

```text
code|name|native|file|direction|markers|signals
```

- `code` — ISO-like two-letter code used by the script (e.g. `es`).
- `name`, `native` — English and native names shown in the dashboard.
- `file` — relative path such as `languages/es.txt`.
- `direction` — `ltr` or `rtl`.
- `markers` — comma-separated lowercase detection words.
- `signals` — distinctive characters used as detection hints.

Each `languages/<code>.txt` file has comment lines, metadata headers, and dictionary
entries:

```text
# AnyLanguage to English - Spanish dictionary
# Generated from English Wiktionary translation data (CC BY-SA 4.0). See NOTICE.md.
@code es
@name Spanish
@native Español
@direction ltr
@markers el,la,los,...
@signals áéíóúüñ

hola => hello
gracias => thank you
```

Matching folds diacritics, stress marks, and vowel points for scripts where those marks
are optional (Latin with accents, Russian stress marks, Arabic/Hebrew points), while
preserving marks for scripts where they are essential letters (Indic, Thai, kana/CJK,
etc.). Exact matches are preferred. If no exact match exists, the dictionary translator
translates matching known words in place—keeping unknown text and punctuation—and
reports coverage; Smart mode treats this partial result as a fallback only.

### 3. Online providers and chunking

- **MyMemory** (`api.mymemory.translated.net/get`) is tried first with
  `langpair=<lang>|en`.
- **Google Translate** (`translate.googleapis.com/translate_a/single`, `client=gtx`)
  is tried when MyMemory returns an error, an empty response, a quota/error status, or
  a warning message.
- Long text is split into chunks of at most 450 UTF-8 bytes (at word boundaries when
  possible), sent sequentially, and re-joined.
- HTML entities returned by providers are decoded.
- Provider failures are recorded in the dashboard diagnostics; a partial dictionary
  fallback is used when available in Smart mode.

Identical concurrent translations are de-duplicated, and results are cached in a small
LRU cache for the page session. Requests use a concurrency-limited queue.

### 4. Page processing

- Text nodes are discovered with a `TreeWalker` over the document and open shadow
  roots; a `MutationObserver` handles later additions, text replacement, and new open
  shadow roots.
- The interface itself, excluded markup, and user-disabled sites are skipped.
- Original text and translated text are tracked per node so **Show original** and
  **Show English** can switch without re-requesting translations, and so a page script
  replacing text causes a fresh detection.

## Project layout

```text
Anylanguage to English/
├── anylanguage-to-english.user.js   # Userscript (no build step required)
├── index.txt                        # Language index + detection hints
├── languages/
│   └── *.txt                        # 63 per-language dictionaries
├── tools/
│   ├── language-metadata.mjs        # Language list, manual markers/signals, terms
│   ├── build-databases.mjs          # Fetches Wiktionary and regenerates index + DBs
│   └── bump-version.mjs             # Syncs @version and runtime VERSION
├── tests/
│   ├── run.mjs                      # Automated database + headless Chrome tests
│   └── fixtures/*.html              # Test pages (multilingual, dynamic, CSP, etc.)
├── README.md
└── NOTICE.md
```

At the repository root (outside this folder), `.github/workflows/bump-userscript-version.yml`
handles the automatic version bump described under
[Automatic updates](#automatic-updates).

## Regenerating the databases

Requires Node.js with network access to the English Wiktionary API. Run from this
folder:

```bash
node tools/build-databases.mjs
```

The script fetches translations for the target terms in batches, applies retries with
backoff, extracts translations from Wiktionary `{{t}}`/`{{t+}}` templates, filters
unusable entries, builds detection markers, and writes `index.txt` and
`languages/*.txt`. Current output: 63 languages, 34,054-byte `index.txt`, 63 files
(about 156 KB total).

To add a language or adjust markers/signals, edit
[`tools/language-metadata.mjs`](tools/language-metadata.mjs) and rebuild. A language
is written only when it reaches `MIN_ENTRIES = 20` entries in
`tools/build-databases.mjs`. Because the source is a live wiki, regenerated text can
drift over time; commit the regenerated files together with metadata changes.

## Tests

Run the full suite from this folder:

```bash
node tests/run.mjs
```

Requirements: Node.js 22+ (tested with v26.15.1) and Chrome/Chromium (tested with
Chrome 159 on Windows at the default `C:\Program Files\Google\Chrome\Application\chrome.exe`;
set `CHROME_PATH` to use another location). The runner:

1. **Validates the generated databases statically** — 63 index rows with 7 fields,
   files on disk match the index, metadata/attribution headers, 20+ entries per
   language, RTL flags, key phrases, detection markers, and index size.
2. Starts a local HTTP server for fixtures, the project databases, and **mocked**
   MyMemory/Google endpoints that record requests.
3. Spawns headless Chrome and injects the real userscript with a local `dbBase` and
   mock endpoints.

Latest result: **176 checks, 176 passed, 0 failed**.

The suite covers:

- **Userscript metadata:** header `@version` matches runtime `VERSION`, and
  `@updateURL`/`@downloadURL` point at the raw GitHub userscript.
- **English page:** no false positives, only `index.txt` fetched, no language DBs
  downloaded, dashboard mounted once.
- **Multilingual page:** 34 phrases across 34 languages translated by the offline
  dictionary engine (`es fr de pt it nl sv da fi pl cs hu ro tr id ms vi uz ru uk bg
  kk ja ko zh ar fa ur he hi bn ta th el`), English paragraphs untouched, lazy
  per-language fetches proven from the server request log.
- **Lazy loading:** a Spanish + Japanese page fetches only `index.txt`, `es.txt`, and
  `ja.txt`.
- **Exclusions:** pre/code/textarea/inputs/contenteditable/`.notranslate`/
  `translate="no"`/`[data-anylang-ignore]`/SVG/kbd/template, URLs, emails, and numbers
  untouched.
- **YouTube captions:** caption windows/segments (`.ytp-caption-*`, `.caption-window`,
  `.captions-text`) stay untouched at startup, when replaced in place during playback,
  and when added dynamically, while surrounding page text still translates.
- **YouTube titles:** watch-page, feed/search/playlist lockup, Shorts, and player/embed
  titles stay in their original language at startup, when replaced in place, and when
  added during navigation; non-title page text still translates.
- **Dynamic DOM / shadow DOM:** startup text, open shadow roots, nested shadow roots,
  ignored subtrees, added nodes, replaced text, and no repeated translation passes.
- **Client-rendered app page:** delayed rendering picked up by MutationObserver.
- **Language hints and kanji:** `lang="ja"` vs Chinese for kanji-only text, Danish vs
  Polish `Tak` tie-breaking, expected dictionaries loaded.
- **Hostile page CSS:** dashboard FAB/panel computed styles remain isolated.
- **Smart engine:** two exact dictionary hits stay offline, two sentences go to mocked
  MyMemory, English untouched.
- **Online fallback:** MyMemory HTTP 500, quota, warning text, empty result, and both
  providers failing; error reporting and dictionary partial fallback; per-node failures
  remain unchanged.
- **Deduplication/caching:** three identical nodes produce one online request; repeated
  language DB fetch only once.
- **Online-only mode:** no language DB download; UTF-8 byte chunking and HTML entity
  decoding.
- **Helpers/API/detector:** index/DB parsers, folding, partial coverage, word
  boundaries, UTF-8 splitting, settings/host normalization, caching, public API, and
  detection samples (16 English, 50 Latin-script sentences, 31 script samples, 14 hint
  cases).
- **Dashboard:** FAB/panel ARIA, `Escape`, `Alt+Shift+T`, Show original/Show English,
  online/dictionary engine switching, pause/resume, site disable/re-enable,
  persistence across reload, and Trusted Types CSP with no CSP violations.

### What was and was not verified

- **Verified:** database validation, userscript execution in headless Chrome 159 via
  CDP with mocked providers, local database loading, all checks above, and a live
  MyMemory smoke request (`こんにちは世界` → `Hello, world!`, response status 200).
- **Not verified end-to-end:** running inside the actual Tampermonkey extension
  sandbox or Firefox. In plain Chrome the script uses the `fetch`/`localStorage`
  fallbacks; the `GM_xmlhttpRequest`/`GM_getValue`/`GM_setValue` branches compile but
  were not exercised by an extension host in this test environment.
- **Not verified live:** the Google `gtx` fallback. A live request from the test
  environment returned a Google block page, so provider-fallback behavior is verified
  only against the local mock endpoint. Live MyMemory quotas, Google availability, and
  real-site behavior will vary.
- A plain-English page and constructed fixtures are not a guarantee against false
  positives/negatives on every real website; detection is heuristic.

## Limitations

- The offline dictionaries are compact phrase/word lists (dozens to roughly a hundred
  common entries per language), not full machine-translation models. Arbitrary prose
  needs the online engine for a complete translation; Dictionary only mode translates
  exact entries and known words and leaves unknown words in the source language.
- Detection is marker/script-based. Very short text, mixed-language content, unusual
  Unicode, transliterated text, or Latin-script text with few distinctive words may be
  missed, misclassified, or partially translated.
- Online providers are third-party services with rate limits, quotas, and changing
  endpoints. Smart mode sends unhandled text to them; do not use it on sensitive pages.
- Closed shadow roots, cross-origin iframes (`@noframes`), canvas-rendered text,
  images, and text in non-DOM formats are not translated. Open shadow roots and dynamic
  DOM changes are handled.
- YouTube video titles and caption overlays are intentionally left in their original
  language.
- A page that intentionally overwrites text with translated text or runs its own
  translation can conflict with this script; use **Show original** or disable it on
  that site.
- Language files are fetched from `raw.githubusercontent.com` by default; if that host
  is blocked, set `anylang-db-base-v1` in userscript storage or self-host the folder and
  update `DEFAULT_DB_BASE`/`dbBase`.

## Attribution

Dictionary data is derived from **English Wiktionary** and licensed under **CC BY-SA
4.0**. See [NOTICE.md](NOTICE.md) for the full attribution and third-party provider
notices.
