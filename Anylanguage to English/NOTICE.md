# Notices and attribution

## Wiktionary dictionary data

The files `index.txt` and `languages/*.txt` contain translation data generated from
**English Wiktionary** (<https://en.wiktionary.org/>), a project of the Wikimedia
Foundation.

- Source: English Wiktionary entries, retrieved through the public MediaWiki API at
  <https://en.wiktionary.org/w/api.php>.
- License: **Creative Commons Attribution-ShareAlike 4.0 International**
  (CC BY-SA 4.0), <https://creativecommons.org/licenses/by-sa/4.0/>.
- Modifications: translation templates were extracted from English Wiktionary entries,
  cleaned of wiki markup and references, filtered to selected common source phrases and
  English targets, normalized to UTF-8 text, and arranged into the per-language files in
  `languages/` with detection metadata and an index in `index.txt`. Some entries were
  manually added as curated metadata/hints in `tools/language-metadata.mjs`.

The generated dictionary files (`languages/*.txt`) and the dictionary-derived portions
of `index.txt` are distributed under CC BY-SA 4.0. If you redistribute or modify them,
keep this attribution and share the resulting dictionary data under the same license.

English Wiktionary is not affiliated with this project, and the extracted data has not
been reviewed by Wikimedia or Wiktionary editors.

## Online translation providers

When the **Smart** or **Online only** engine is used, text that is not translated
locally may be sent to third-party web services:

- **MyMemory Translation API** — <https://mymemory.translated.net/> (primary online
  provider). Anonymous usage is subject to MyMemory's own terms, quotas and privacy
  policy.
- **Google Translate** (`translate.googleapis.com/translate_a/single`, the endpoint used
  by the Google Translate web widget) — fallback online provider. This endpoint is not a
  documented public API with a guaranteed quota or stability, and may be unavailable or
  block requests in some regions. Use of it is subject to Google's applicable terms and
  privacy policy.

This project is not affiliated with, endorsed by, or sponsored by MyMemory, Google,
Wikimedia, or the Wiktionary community. You are responsible for how you use the online
providers and for the content you send to them. Use the **Dictionary only (offline)**
engine or disable auto-translation if you do not want text sent to online services.

## Software

The userscript (`anylanguage-to-english.user.js`), build scripts (`tools/`) and tests
(`tests/`) are provided as-is without warranty of any kind. No separate license file is
included in this folder; consult the repository owner before redistributing the code.
