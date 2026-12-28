// ==UserScript==
// @name         AnyLanguage to English
// @namespace    https://github.com/kijnreyyca-bot/DarkMode
// @version      1.0.3
// @description  Automatically detects foreign-language text on webpages and translates it to English using Wiktionary-derived language databases loaded on demand, with optional online translation for arbitrary sentences.
// @author       kijnreyyca-bot
// @match        *://*/*
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        unsafeWindow
// @connect      raw.githubusercontent.com
// @connect      api.mymemory.translated.net
// @connect      translate.googleapis.com
// @run-at       document-idle
// @noframes
// @downloadURL  https://raw.githubusercontent.com/kijnreyyca-bot/DarkMode/main/Anylanguage%20to%20English/anylanguage-to-english.user.js
// @updateURL    https://raw.githubusercontent.com/kijnreyyca-bot/DarkMode/main/Anylanguage%20to%20English/anylanguage-to-english.user.js
// ==/UserScript==

(function () {
  'use strict';

  // Keep this in sync with the @version header using tools/bump-version.mjs.
  // The repository workflow auto-bumps the patch version when needed.
  const VERSION = '1.0.3';
  const SETTINGS_KEY = 'anylang-settings-v1';
  const DB_BASE_KEY = 'anylang-db-base-v1';
  const DEFAULT_DB_BASE = 'https://raw.githubusercontent.com/kijnreyyca-bot/DarkMode/main/Anylanguage%20to%20English/';
  const DEFAULT_ENDPOINTS = {
    mymemory: 'https://api.mymemory.translated.net/get',
    google: 'https://translate.googleapis.com/translate_a/single'
  };
  const ENGINE_VALUES = ['smart', 'dictionary', 'online'];
  const ENGINE_LABELS = {
    smart: 'Smart (dictionary + online)',
    dictionary: 'Dictionary only (offline)',
    online: 'Online only'
  };
  const DEFAULT_SETTINGS = { enabled: true, engine: 'smart', disabledHosts: [] };
  const PAGE = (typeof unsafeWindow !== 'undefined' && unsafeWindow) || window;
  const HOOKS = (PAGE && PAGE.__ANYLANG_CONFIG__) || {};
  const MAX_ERRORS = 60;
  const MAX_CACHE = 1500;
  const REQUEST_TIMEOUT_MS = 20000;

  // ---------------------------------------------------------------------------
  // Small utilities and storage wrappers
  // ---------------------------------------------------------------------------
  function normalizeBase(url) {
    const value = String(url || '').trim();
    return value ? value.replace(/\/+$/, '') + '/' : '';
  }

  const DB_BASE = normalizeBase(HOOKS.dbBase || storeGet(DB_BASE_KEY, '') || DEFAULT_DB_BASE);
  const ENDPOINTS = {
    mymemory: HOOKS.mymemoryEndpoint || DEFAULT_ENDPOINTS.mymemory,
    google: HOOKS.googleEndpoint || DEFAULT_ENDPOINTS.google
  };

  function storeGet(key, fallback) {
    try {
      if (typeof GM_getValue === 'function') {
        const value = GM_getValue(key, undefined);
        return value === undefined ? fallback : value;
      }
      const raw = localStorage.getItem(key);
      if (raw == null) return fallback;
      try { return JSON.parse(raw); } catch (_) { return raw; }
    } catch (_) { return fallback; }
  }

  function storeSet(key, value) {
    try {
      if (typeof GM_setValue === 'function') { GM_setValue(key, value); return; }
    } catch (_) { /* fall through */ }
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (_) { /* ignore quota */ }
  }

  function normalizeHost(value) {
    let host = String(value == null ? '' : value).trim().toLowerCase();
    if (!host) return '';
    host = host.replace(/^[a-z]+:\/\//, '').replace(/\/.*$/, '').replace(/:\d+$/, '').replace(/\.+$/, '');
    if (!/^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(host)) return '';
    // Allow hostnames (letters) and dotted IPv4 addresses, but not stray numbers.
    if (!/[a-z]/.test(host) && !host.includes('.')) return '';
    return host;
  }

  function hostMatches(pattern, host) {
    const p = normalizeHost(pattern);
    const h = normalizeHost(host);
    if (!p || !h) return false;
    if (p.startsWith('*.')) {
      const base = p.slice(2);
      return h === base || h.endsWith('.' + base);
    }
    return h === p || h.endsWith('.' + p);
  }

  function isHostDisabled(settings, host) {
    return (settings.disabledHosts || []).some(pattern => hostMatches(pattern, host || location.hostname));
  }

  function normalizeSettings(raw) {
    const source = raw && typeof raw === 'object' ? raw : {};
    let engine = typeof source.engine === 'string' ? source.engine.toLowerCase() : 'smart';
    if (!ENGINE_VALUES.includes(engine)) engine = 'smart';
    const hosts = Array.isArray(source.disabledHosts) ? source.disabledHosts : [];
    const disabledHosts = [];
    for (const host of hosts) {
      const normalized = normalizeHost(host);
      if (normalized && !disabledHosts.includes(normalized)) disabledHosts.push(normalized);
    }
    return { enabled: source.enabled !== false, engine, disabledHosts };
  }

  function loadSettings() {
    return normalizeSettings(storeGet(SETTINGS_KEY, null));
  }

  function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }
  function asciiLower(value) { return String(value || '').toLowerCase(); }

  function decodeEntities(value) {
    return String(value || '')
      .replace(/&#x([0-9a-f]+);/gi, (_, hex) => { try { return String.fromCodePoint(parseInt(hex, 16)); } catch (_) { return ''; } })
      .replace(/&#(\d+);/g, (_, dec) => { try { return String.fromCodePoint(Number(dec)); } catch (_) { return ''; } })
      .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
  }

  function normalizeKey(value) {
    return String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();
  }

  // Folding removes optional diacritics (Russian stress marks, Arabic/Hebrew
  // vowel points, Latin accents) for matching. Scripts where combining marks
  // are essential letters (Indic, Thai, Japanese kana, etc.) are left intact.
  const MARK_SENSITIVE_RE = /[\u0900-\u0dff\u0e00-\u0eff\u1000-\u109f\u1780-\u17ff\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af\u3130-\u318f]/;

  function foldText(value) {
    let text = String(value || '');
    if (!MARK_SENSITIVE_RE.test(text)) {
      text = text.normalize('NFD').replace(/\p{M}+/gu, '');
    }
    return text.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
  }

  function foldWithMap(text) {
    const lower = String(text || '').toLowerCase();
    if (MARK_SENSITIVE_RE.test(lower)) return { folded: lower, map: null };
    let folded = '';
    const map = [];
    let offset = 0;
    for (const ch of lower) {
      const start = offset;
      offset += ch.length;
      const base = ch.normalize('NFD').replace(/\p{M}+/gu, '');
      for (let i = 0; i < base.length; i++) map.push(start);
      folded += base;
    }
    map.push(lower.length);
    return { folded, map };
  }

  function capitalizeFirst(value) {
    const text = String(value || '');
    const match = text.match(/^(\s*)(\p{L})/u);
    if (!match) return text;
    return match[1] + match[2].toUpperCase() + text.slice(match[1].length + match[2].length);
  }

  function utf8Length(text) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(text).length;
    let bytes = 0;
    for (const ch of text) {
      const cp = ch.codePointAt(0);
      bytes += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
    }
    return bytes;
  }

  // ---------------------------------------------------------------------------
  // HTTP layer (GM_xmlhttpRequest in Tampermonkey, fetch in plain pages/tests)
  // ---------------------------------------------------------------------------
  function gmRequestText(url) {
    return new Promise((resolve, reject) => {
      try {
        GM_xmlhttpRequest({
          method: 'GET',
          url,
          timeout: REQUEST_TIMEOUT_MS,
          anonymous: true,
          headers: { Accept: 'application/json, text/plain, */*' },
          onload(res) {
            if (res.status >= 200 && res.status < 300) resolve(String(res.responseText || ''));
            else reject(new Error('HTTP ' + res.status));
          },
          onerror() { reject(new Error('Network request failed')); },
          ontimeout() { reject(new Error('Request timed out')); }
        });
      } catch (err) { reject(err); }
    });
  }

  async function fetchRequestText(url) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS) : null;
    try {
      const response = await fetch(url, {
        method: 'GET',
        credentials: 'omit',
        signal: controller ? controller.signal : undefined
      });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return await response.text();
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function httpGetText(url) {
    if (!HOOKS.forceFetch && typeof GM_xmlhttpRequest === 'function') return gmRequestText(url);
    return fetchRequestText(url);
  }

  // ---------------------------------------------------------------------------
  // Language index and dictionary parsers
  // ---------------------------------------------------------------------------
  function parseIndex(text) {
    const languages = [];
    for (const rawLine of String(text || '').split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const parts = line.split('|').map(part => part.trim());
      if (parts.length < 4) continue;
      const code = parts[0].toLowerCase();
      const markers = Array.from(new Set((parts[5] || '').split(',').map(m => foldText(m)).filter(Boolean)));
      const signals = (parts[6] || '').trim();
      const direction = parts[4] === 'rtl' ? 'rtl' : 'ltr';
      if (!code || !parts[1] || !parts[3]) continue;
      if (languages.some(meta => meta.code === code)) continue;
      languages.push({
        code,
        name: parts[1],
        native: parts[2] || parts[1],
        file: parts[3],
        direction,
        markers,
        signals
      });
    }
    return languages;
  }

  function parseDatabase(text, fallbackMeta) {
    const meta = Object.assign({ code: '', name: '', native: '', direction: 'ltr', markers: [], signals: '' }, fallbackMeta || {});
    const entries = new Map();
    const list = [];
    for (const rawLine of String(text || '').split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      if (line.startsWith('@')) {
        const space = line.indexOf(' ');
        const key = (space === -1 ? line.slice(1) : line.slice(1, space)).toLowerCase();
        const value = space === -1 ? '' : line.slice(space + 1).trim();
        if (key === 'code') meta.code = value.toLowerCase();
        else if (key === 'name') meta.name = value;
        else if (key === 'native') meta.native = value;
        else if (key === 'direction') meta.direction = value === 'rtl' ? 'rtl' : 'ltr';
        else if (key === 'signals') { if (!meta.signals) meta.signals = value; }
        else if (key === 'markers') {
          if (!meta.markers || !meta.markers.length) {
            meta.markers = Array.from(new Set(value.split(',').map(m => foldText(m)).filter(Boolean)));
          }
        }
        continue;
      }
      if (line.startsWith('#')) continue;
      const split = line.indexOf('=>');
      if (split === -1) continue;
      const source = line.slice(0, split).replace(/\s+/g, ' ').trim();
      const target = line.slice(split + 2).replace(/\s+/g, ' ').trim();
      if (!source || !target) continue;
      const key = foldText(source);
      if (!key || entries.has(key)) continue;
      entries.set(key, target);
      list.push([key, target]);
    }
    const keys = Array.from(entries.keys()).sort((a, b) => b.length - a.length || (a < b ? -1 : a > b ? 1 : 0));
    return { meta, entries, list, keys };
  }

  class DatabaseManager {
    constructor(onChange) {
      this.index = null;
      this.indexPromise = null;
      this.databases = new Map();
      this.loading = new Map();
      this.fetchLog = [];
      this.onChange = onChange || function () {};
    }

    async ensureIndex() {
      if (this.index) return this.index;
      if (!this.indexPromise) {
        const url = DB_BASE + 'index.txt';
        this.indexPromise = (async () => {
          try {
            this.fetchLog.push(url);
            const text = await httpGetText(url);
            const parsed = parseIndex(text);
            if (!parsed.length) throw new Error('Language index is empty');
            this.index = parsed;
            this.onChange();
            return parsed;
          } catch (err) {
            this.indexPromise = null;
            throw err;
          }
        })();
      }
      return this.indexPromise;
    }

    hasLanguage(code) {
      return !!(this.index && this.index.some(meta => meta.code === normalizeKey(code)));
    }

    getMeta(code) {
      const normalized = normalizeKey(code);
      return this.index ? this.index.find(meta => meta.code === normalized) || null : null;
    }

    async load(code) {
      const normalized = normalizeKey(code);
      if (this.databases.has(normalized)) return this.databases.get(normalized);
      if (this.loading.has(normalized)) return this.loading.get(normalized);
      const promise = (async () => {
        const index = await this.ensureIndex();
        const meta = index.find(item => item.code === normalized);
        if (!meta) throw new Error('Unsupported language: ' + normalized);
        const url = DB_BASE + meta.file;
        this.fetchLog.push(url);
        const text = await httpGetText(url);
        const database = parseDatabase(text, meta);
        if (!database.entries.size) throw new Error('Dictionary is empty: ' + normalized);
        this.databases.set(normalized, database);
        this.onChange();
        return database;
      })();
      this.loading.set(normalized, promise);
      try {
        const database = await promise;
        this.loading.delete(normalized);
        return database;
      } catch (err) {
        this.loading.delete(normalized);
        throw err;
      }
    }

    loadedCodes() {
      return Array.from(this.databases.keys());
    }
  }

  // ---------------------------------------------------------------------------
  // Language detection: Unicode scripts + manifest markers/signals
  // ---------------------------------------------------------------------------
  const UNIQUE_SCRIPT_RULES = [
    { code: 'ja', re: /[\u3040-\u30ff\u31f0-\u31ff\uff66-\uff9f]/g },
    { code: 'ko', re: /[\uac00-\ud7af\u1100-\u11ff\u3130-\u318f]/g },
    { code: 'zh', re: /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g },
    { code: 'he', re: /[\u0590-\u05ff]/g },
    { code: 'bn', re: /[\u0980-\u09ff]/g },
    { code: 'gu', re: /[\u0a80-\u0aff]/g },
    { code: 'ta', re: /[\u0b80-\u0bff]/g },
    { code: 'te', re: /[\u0c00-\u0c7f]/g },
    { code: 'kn', re: /[\u0c80-\u0cff]/g },
    { code: 'ml', re: /[\u0d00-\u0d7f]/g },
    { code: 'si', re: /[\u0d80-\u0dff]/g },
    { code: 'th', re: /[\u0e00-\u0e7f]/g },
    { code: 'lo', re: /[\u0e80-\u0eff]/g },
    { code: 'my', re: /[\u1000-\u109f]/g },
    { code: 'km', re: /[\u1780-\u17ff]/g },
    { code: 'hy', re: /[\u0530-\u058f]/g },
    { code: 'ka', re: /[\u10a0-\u10ff\u1c90-\u1cbf]/g },
    { code: 'el', re: /[\u0370-\u03ff\u1f00-\u1fff]/g }
  ];

  const SCRIPT_GROUPS = [
    { codes: ['ru', 'uk', 'bg', 'kk'], fallback: 'ru', re: /[\u0400-\u04ff]/g },
    { codes: ['ar', 'fa', 'ur'], fallback: 'ar', re: /[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff\ufb50-\ufdff\ufe70-\ufeff]/g },
    { codes: ['hi', 'mr', 'ne'], fallback: 'hi', re: /[\u0900-\u097f]/g }
  ];

  // Distinctive characters that are strong evidence of a Latin-script language.
  const STRONG_LATIN_SIGNALS = [
    [/[ñ¿¡]/, 'es'], [/ß/, 'de'], [/[ãõ]/, 'pt'], [/œ/, 'fr'], [/ł/, 'pl'],
    [/[őű]/, 'hu'], [/[řěů]/, 'cs'], [/[ľĺŕ]/, 'sk'], [/[șț]/, 'ro'],
    [/[ơư]/, 'vi'], [/[ðþ]/, 'is'], [/ə/, 'az'], [/[ĉĝĥĵŝŭ]/, 'eo'],
    [/[ŵŷ]/, 'cy'], [/[ģķļņ]/, 'lv'], [/[ėįų]/, 'lt'], [/æ|ø/, 'da']
  ];

  function tokenSetOf(text) {
    const tokens = foldText(text).match(/[\p{L}\p{M}]+/gu);
    return tokens ? new Set(tokens) : new Set();
  }

  function countRegex(text, re) {
    const flags = re.flags.includes('g') ? re.flags : re.flags + 'g';
    const matcher = new RegExp(re.source, flags);
    const matches = text.match(matcher);
    return matches ? matches.length : 0;
  }

  function normalizeLangHint(hint) {
    return String(hint || '').toLowerCase().split(/[-_]/)[0].trim();
  }

  function signalCount(text, signals) {
    if (!signals) return 0;
    const seen = new Set();
    for (const ch of String(text).toLowerCase()) if (signals.includes(ch)) seen.add(ch);
    return seen.size;
  }

  // High-frequency English words used to avoid "translating" English text that
  // happens to share a few short function words with Dutch, Afrikaans, etc.
  const ENGLISH_COMMON_WORDS = new Set((
    'a an the and or but if then than so because as of to in on at by for from with without into onto about after before ' +
    'between through during under over above below again further once here there when where why how all any both each few more ' +
    'most other some such no nor not only own same too very can will just should now would could might must shall may ' +
    'i me my myself we our ours ourselves you your yours yourself yourselves he him his himself she her hers herself it its ' +
    'itself they them their theirs themselves what which who whom whose this that these those am is are was were be been ' +
    'being have has had having do does did doing done get got make made go going come came take took see saw know knew ' +
    'think thought want wanted use used find found give gave tell told work works call called try tried ask asked need ' +
    'feel felt become became leave left put mean keep let begin seem help talk turn start show hear play run move like ' +
    'live believe hold bring happen write provide sit stand lose pay meet include continue set learn change lead ' +
    'understand watch follow stop create speak read allow add spend grow open walk win offer remember love consider ' +
    'appear buy wait serve die send expect build stay fall cut reach kill remain suggest raise pass sell require report ' +
    'decide pull return explain hope develop carry break receive agree support hit produce eat cover catch draw choose ' +
    'cause point listen realize place close involve increase reduce describe case company system program question work ' +
    'government number night point home water room mother area money story fact month lot right study book eye job word ' +
    'business issue side kind head house service friend father power hour game line end member law car city community name ' +
    'president team minute idea kid body information back parent face others level office door health person art war ' +
    'history party result change morning reason research girl guy moment air teacher force education foot boy age policy ' +
    'process music market sense nation plan college interest death experience effect class control care field development ' +
    'role effort rate heart drug show leader light voice wife whole police mind finally pull return free military price ' +
    'report less according decision explain son hope even develop view relationship carry town road drive arm true ' +
    'federal break better difference thank receive value international building action full model join season society ' +
    'tax director position player record paper space ground form event official matter center couple site project hit ' +
    'base activity star table need court produce eat teach oil half situation easy cost industry figure street image ' +
    'itself phone either data cover quite picture clear practice piece land recent describe product doctor wall patient ' +
    'worker news test movie certain north love personal open support simply third technology step baby computer type ' +
    'attention draw film tree source red nearly organization choose cause hair look century evidence window difficult ' +
    'listen soon culture billion chance brother energy period course summer realize hundred available plant likely ' +
    'opportunity term letter condition choice single rule daughter administration south husband floor campaign ' +
    'material population economy hospital difficult treatment news hello goodbye please sorry yes welcome today tomorrow ' +
    'yesterday good bad new old menu send cancel save delete download video photo comment share follow login logout next ' +
    'previous weather account profile subscribe article breakfast lunch dinner coffee tea beer day child man woman ' +
    'loading error search language translate settings help read'
  ).split(/\s+/).filter(Boolean));

  function scoreCandidates(text, metas, hint, useSignals) {
    const tokens = tokenSetOf(text);
    let best = null;
    metas.forEach((meta, order) => {
      let hits = 0;
      if (meta.markers && meta.markers.length) {
        for (const marker of meta.markers) if (tokens.has(marker)) hits++;
      }
      const sig = useSignals ? signalCount(text, meta.signals || '') : 0;
      let score = hits * 2 + Math.min(sig, 3);
      if (hint && meta.code === hint) score += 1;
      if (hits === 0 && sig < 2) return;
      if (score < 2) return;
      if (!best || score > best.score) best = { code: meta.code, score, order, hits, sig };
    });
    return best;
  }

  class LanguageDetector {
    constructor(databaseManager) {
      this.db = databaseManager;
    }

    detect(text, hint) {
      const input = typeof text === 'string' ? text : '';
      const clean = input.trim();
      if (!clean) return null;
      const normalizedHint = normalizeLangHint(hint);
      const script = this.detectScript(clean, normalizedHint);
      if (script) return script;
      const index = this.db.index;
      if (!index) return null;
      const supported = new Set(index.map(meta => meta.code));
      const strong = this.detectStrongLatin(clean, supported);
      if (strong) return strong;
      const candidates = index.filter(meta => !UNIQUE_SCRIPT_RULES.some(rule => rule.code === meta.code)
        && !SCRIPT_GROUPS.some(group => group.codes.includes(meta.code)));
      const best = scoreCandidates(clean, candidates, normalizedHint, true);
      if (!best) return null;
      const tokens = tokenSetOf(clean);
      let englishHits = 0;
      for (const token of tokens) if (ENGLISH_COMMON_WORDS.has(token)) englishHits++;
      if (englishHits > 0) {
        // A single shared function word (e.g. "is" or "of") is not enough
        // evidence when the surrounding text is English.
        if (best.hits < 2 || best.hits <= englishHits) return null;
      }
      return best.code;
    }

    detectStrongLatin(text, supported) {
      for (const [re, code] of STRONG_LATIN_SIGNALS) {
        if (supported.has(code) && re.test(text)) return code;
      }
      return null;
    }

    detectScript(text, hint) {
      const kana = countRegex(text, UNIQUE_SCRIPT_RULES[0].re);
      if (kana > 0) return 'ja';
      const hangul = countRegex(text, UNIQUE_SCRIPT_RULES[1].re);
      if (hangul > 0) return 'ko';

      const findings = [];
      for (const group of SCRIPT_GROUPS) {
        const count = countRegex(text, group.re);
        if (count > 0) findings.push({ count, group });
      }
      for (let i = 2; i < UNIQUE_SCRIPT_RULES.length; i++) {
        const rule = UNIQUE_SCRIPT_RULES[i];
        const count = countRegex(text, rule.re);
        if (count > 0) findings.push({ count, code: rule.code });
      }
      if (!findings.length) return null;
      findings.sort((a, b) => b.count - a.count);
      const top = findings[0];
      if (top.code) {
        // Kanji-only Japanese (no kana) shares Han characters with Chinese;
        // trust a Japanese document language hint in that case.
        if (top.code === 'zh' && hint === 'ja') return 'ja';
        return top.code;
      }
      const group = top.group;
      const metas = this.db.index
        ? top.group.codes.map(code => this.db.index.find(meta => meta.code === code)).filter(Boolean)
        : [];
      if (metas.length) {
        const best = scoreCandidates(text, metas, hint, false);
        if (best) return best.code;
        if (hint && group.codes.includes(hint) && metas.some(meta => meta.code === hint)) return hint;
      }
      if (hint && group.codes.includes(hint)) return hint;
      return group.fallback;
    }
  }

  // ---------------------------------------------------------------------------
  // Diagnostics collection and live settings reference
  // ---------------------------------------------------------------------------
  let settings = loadSettings();
  let uiController = null;
  const diagnostics = {
    errors: [],
    record(scope, message) {
      const text = String(message || 'Unknown error');
      this.errors.push({ scope, message: text, at: new Date().toISOString() });
      if (this.errors.length > MAX_ERRORS) this.errors.splice(0, this.errors.length - MAX_ERRORS);
      if (uiController) uiController.scheduleRefresh();
    },
    clear() { this.errors.length = 0; }
  };
  function notifyUI() { if (uiController) uiController.scheduleRefresh(); }

  // ---------------------------------------------------------------------------
  // Offline dictionary translator
  // ---------------------------------------------------------------------------
  const WORD_CHAR_RE = /[\p{L}\p{N}]/u;
  const SPACELESS_SCRIPT_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\u0e00-\u0e7f\u0e80-\u0eff\u1000-\u109f\u1780-\u17ff]/;

  function isWordChar(ch) { return !!ch && WORD_CHAR_RE.test(ch); }

  const DictionaryTranslator = {
    translate(text, database) {
      if (!database || !database.entries || !database.entries.size) return null;
      const match = String(text || '').match(/^(\s*)([\s\S]*?)(\s*)$/);
      if (!match) return null;
      const lead = match[1] || '';
      const trail = match[3] || '';
      const core = (match[2] || '').replace(/\s+/g, ' ').trim();
      if (!core) return null;
      const folded = foldWithMap(core);
      const lower = folded.folded;
      const map = folded.map;
      const exact = database.entries.get(lower);
      if (exact) {
        return { text: lead + capitalizeFirst(exact) + trail, exact: true, coverage: 1, matches: 1 };
      }

      let output = '';
      let index = 0;
      let matchedChars = 0;
      let matches = 0;
      while (index < lower.length) {
        let foundKey = null;
        for (const key of database.keys) {
          if (!lower.startsWith(key, index)) continue;
          if (!SPACELESS_SCRIPT_RE.test(key)) {
            if (index > 0 && isWordChar(lower[index - 1])) continue;
            const after = lower[index + key.length];
            if (after && isWordChar(after)) continue;
          }
          foundKey = key;
          break;
        }
        if (foundKey) {
          let piece = database.entries.get(foundKey);
          if (!/^I(?:'|’|\b)/.test(piece)) piece = piece.charAt(0).toLowerCase() + piece.slice(1);
          if (output && /[\p{L}\p{N}]$/u.test(output) && /^[\p{L}\p{N}]/u.test(piece)) output += ' ';
          output += piece;
          matchedChars += foundKey.length;
          matches++;
          index += foundKey.length;
        } else {
          if (map) {
            const from = map[index];
            const to = map[index + 1] != null ? map[index + 1] : core.length;
            output += core.slice(from, to > from ? to : from + 1);
          } else {
            output += core[index];
          }
          index++;
        }
      }
      if (!matches) return null;
      const coverage = matchedChars / Math.max(1, lower.length);
      let result = lead + output + trail;
      if (!lead) result = capitalizeFirst(result);
      return { text: result, exact: false, coverage, matches };
    }
  };

  // ---------------------------------------------------------------------------
  // Online translation fallback (MyMemory primary, Google translate_a secondary)
  // ---------------------------------------------------------------------------
  function splitTextByBytes(text, maxBytes) {
    const source = String(text || '');
    if (utf8Length(source) <= maxBytes) return [source];
    const chunks = [];
    let start = 0;
    while (start < source.length) {
      let end = start;
      let bytes = 0;
      let lastBreak = -1;
      while (end < source.length) {
        const cp = source.codePointAt(end);
        const len = cp > 0xffff ? 2 : 1;
        const ch = source.slice(end, end + len);
        const size = utf8Length(ch);
        if (bytes + size > maxBytes && end > start) break;
        bytes += size;
        end += len;
        if (/[.!?。！？\n]/.test(ch) || /\s/.test(ch)) lastBreak = end;
        if (bytes >= maxBytes) break;
      }
      if (end <= start) end = start + (source.codePointAt(start) > 0xffff ? 2 : 1);
      let cut = end;
      if (end < source.length && lastBreak > start + Math.floor((end - start) / 2)) cut = lastBreak;
      chunks.push(source.slice(start, cut));
      start = cut;
    }
    return chunks.filter(chunk => chunk.length > 0);
  }

  function withQuery(url, params) {
    const query = Object.keys(params).map(key => encodeURIComponent(key) + '=' + encodeURIComponent(params[key])).join('&');
    return url + (url.indexOf('?') === -1 ? '?' : '&') + query;
  }

  class OnlineTranslator {
    constructor() {
      this.maxChunkBytes = 450;
    }

    async translate(text, lang) {
      const chunks = splitTextByBytes(text, this.maxChunkBytes);
      const translated = [];
      for (const chunk of chunks) translated.push(await this.translateChunk(chunk, lang));
      return translated.join('');
    }

    async translateChunk(text, lang) {
      const failures = [];
      const providers = [];
      if (ENDPOINTS.mymemory) providers.push({ name: 'mymemory', method: this.myMemory });
      if (ENDPOINTS.google) providers.push({ name: 'google', method: this.google });
      for (const provider of providers) {
        try {
          const translated = await provider.method.call(this, text, lang);
          if (translated && translated.trim()) return translated;
          failures.push(provider.name + ': empty translation');
        } catch (err) {
          failures.push(provider.name + ': ' + (err && err.message ? err.message : String(err)));
        }
      }
      const error = new Error('Online translation failed (' + (failures.join('; ') || 'no providers configured') + ')');
      error.code = 'ONLINE_FAILED';
      throw error;
    }

    async myMemory(text, lang) {
      const url = withQuery(ENDPOINTS.mymemory, { q: text, langpair: lang + '|en' });
      const raw = await httpGetText(url);
      let data;
      try { data = JSON.parse(raw); } catch (_) { throw new Error('Invalid JSON response'); }
      if (!data || Number(data.responseStatus) !== 200) {
        throw new Error('response status ' + (data && data.responseStatus));
      }
      if (data.quotaFinished) throw new Error('quota finished');
      const translated = data.responseData && data.responseData.translatedText;
      if (typeof translated !== 'string' || !translated.trim()) throw new Error('empty response');
      if (/^(MYMEMORY WARNING|QUERY LENGTH LIMIT|INVALID LANGUAGE PAIR|PLEASE SELECT)/i.test(translated.trim())) {
        throw new Error(translated.trim().slice(0, 80));
      }
      return decodeEntities(translated);
    }

    async google(text, lang) {
      const url = withQuery(ENDPOINTS.google, { client: 'gtx', sl: lang, tl: 'en', dt: 't', q: text });
      const raw = await httpGetText(url);
      let data;
      try { data = JSON.parse(raw); } catch (_) { throw new Error('Invalid JSON response'); }
      if (!Array.isArray(data) || !Array.isArray(data[0])) throw new Error('Unexpected response shape');
      const translated = data[0].map(part => (Array.isArray(part) && typeof part[0] === 'string' ? part[0] : '')).join('');
      if (!translated.trim()) throw new Error('empty response');
      return decodeEntities(translated);
    }
  }

  // ---------------------------------------------------------------------------
  // Translation service: caching, request deduplication and engine selection
  // ---------------------------------------------------------------------------
  class TaskQueue {
    constructor(limit) {
      this.limit = limit;
      this.active = 0;
      this.items = [];
    }

    add(task) {
      return new Promise((resolve, reject) => {
        this.items.push({ task, resolve, reject });
        this.drain();
      });
    }

    drain() {
      while (this.active < this.limit && this.items.length) {
        const item = this.items.shift();
        this.active++;
        Promise.resolve().then(item.task).then(item.resolve, item.reject).finally(() => {
          this.active--;
          this.drain();
        });
      }
    }
  }

  function normalizeEngine(value) {
    const engine = String(value || '').toLowerCase();
    return ENGINE_VALUES.includes(engine) ? engine : 'smart';
  }

  class TranslationService {
    constructor(databaseManager, engineGetter) {
      this.db = databaseManager;
      this.getEngine = engineGetter || (() => 'smart');
      this.online = new OnlineTranslator();
      this.queue = new TaskQueue(3);
      this.cache = new Map();
      this.pending = new Map();
      this.stats = {
        cacheHits: 0,
        dictionaryHits: 0,
        dictionaryFallbacks: 0,
        onlineRequests: 0,
        onlineHits: 0,
        onlineFailures: 0
      };
    }

    cacheGet(key) {
      if (!this.cache.has(key)) return undefined;
      const value = this.cache.get(key);
      this.cache.delete(key);
      this.cache.set(key, value);
      return value;
    }

    cacheSet(key, value) {
      if (this.cache.has(key)) this.cache.delete(key);
      this.cache.set(key, value);
      if (this.cache.size > MAX_CACHE) {
        const oldest = this.cache.keys().next().value;
        this.cache.delete(oldest);
      }
    }

    async translate(text, lang, overrides) {
      const engine = normalizeEngine((overrides && overrides.engine) || this.getEngine());
      const source = String(text || '');
      const cacheKey = (engine === 'dictionary' ? 'd' : 'o') + ':' + lang + '\u0000' + source;
      const cached = this.cacheGet(cacheKey);
      if (cached) {
        this.stats.cacheHits++;
        notifyUI();
        return cached;
      }
      if (this.pending.has(cacheKey)) return this.pending.get(cacheKey);
      const promise = this.queue.add(() => this.run(source, lang, engine, cacheKey));
      this.pending.set(cacheKey, promise);
      try {
        return await promise;
      } finally {
        this.pending.delete(cacheKey);
      }
    }

    async run(text, lang, engine, cacheKey) {
      let database = null;
      let dbError = null;
      if (engine !== 'online') {
        try {
          database = await this.db.load(lang);
        } catch (err) {
          dbError = err;
          diagnostics.record('database', 'Failed to load ' + lang + ' dictionary: ' + (err && err.message ? err.message : String(err)));
        }
      }

      let dict = null;
      if (database) dict = DictionaryTranslator.translate(text, database);

      if (engine === 'dictionary') {
        if (dict) {
          this.stats.dictionaryHits++;
          return this.finish(cacheKey, dict.text, 'dictionary', lang);
        }
        throw new Error(dbError ? 'Dictionary unavailable for ' + lang : 'No dictionary match for "' + text.slice(0, 60) + '"');
      }

      if (engine === 'smart' && dict && dict.exact) {
        this.stats.dictionaryHits++;
        return this.finish(cacheKey, dict.text, 'dictionary', lang);
      }

      try {
        this.stats.onlineRequests++;
        const translated = await this.online.translate(text, lang);
        this.stats.onlineHits++;
        if (!translated.trim()) throw new Error('Online translation returned empty text');
        return this.finish(cacheKey, translated, 'online', lang);
      } catch (err) {
        this.stats.onlineFailures++;
        diagnostics.record('online', 'Online translation (' + lang + ') failed: ' + (err && err.message ? err.message : String(err)));
        if (database) {
          const fallback = dict || DictionaryTranslator.translate(text, database);
          if (fallback) {
            this.stats.dictionaryFallbacks++;
            return this.finish(cacheKey, fallback.text, 'dictionary-fallback', lang);
          }
        }
        // The online diagnostic above already describes this failure; avoid a
        // second, redundant DOM-scoped copy for the same text node.
        err.recorded = true;
        throw err;
      }
    }

    finish(cacheKey, text, engine, lang) {
      const result = { text, engine, lang };
      this.cacheSet(cacheKey, result);
      notifyUI();
      return result;
    }
  }

  // ---------------------------------------------------------------------------
  // DOM text discovery, mutation observation and reversible translation
  // ---------------------------------------------------------------------------
  const SKIP_SELECTOR = [
    'script', 'style', 'noscript', 'template', 'textarea', 'code', 'pre', 'kbd', 'samp', 'var',
    'svg', 'math', 'canvas', 'iframe', 'object', 'embed', 'video', 'audio', 'head',
    '[translate="no"]', '.notranslate',
    '[contenteditable]:not([contenteditable="false"])',
    // Caption overlays must keep their original timing, styling and text.
    // YouTube renders captions in .ytp-caption-* elements and may update them
    // at any time while a video plays.
    '.ytp-caption-window-container', '[class*="ytp-caption"]', '.caption-window', '.captions-text',
    // Keep YouTube video titles in their original language across watch pages,
    // feed/search/playlist lockups, Shorts, and the player/embed title overlay.
    // These selectors are scoped to YouTube markup so generic page titles still work.
    'ytd-watch-metadata #title', 'ytd-watch-metadata h1',
    'ytd-video-primary-info-renderer #title', 'ytd-video-primary-info-renderer h1',
    'ytd-app #video-title', 'ytd-app #video-title-link',
    'ytm-app #video-title', 'ytm-app #video-title-link', 'yt-formatted-string#video-title',
    '.yt-lockup-metadata-view-model__title', '.yt-lockup-metadata-view-model__title-link',
    '.yt-lockup-metadata-view-model__title-text',
    '[class*="shortsLockupViewModelHostMetadataTitle"]',
    '.ytp-title', '.ytp-title-link', '.ytp-title-text',
    '[data-anylang-ui]', '[data-anylang-ignore]', '#anylang-root'
  ].join(',');

  class DOMProcessor {
    constructor(databaseManager, detector, translator) {
      this.db = databaseManager;
      this.detector = detector;
      this.translator = translator;
      this.nodeState = new WeakMap();
      this.tracked = new Set();
      this.pendingNodes = new Set();
      this.inFlight = new Map();
      this.observedRoots = new Map();
      this.pendingTimer = null;
      this.activeTasks = 0;
      this.idleWaiters = [];
      this.viewMode = 'translated';
      this.generation = 0;
      this.observing = false;
      this.stats = { scanned: 0, detected: 0, translated: 0, skipped: 0, failed: 0, lastLang: null };
    }

    active() {
      return settings.enabled && this.viewMode === 'translated' && !isHostDisabled(settings, location.hostname);
    }

    canTranslate() { return this.active(); }

    notify() { notifyUI(); }

    async init() {
      try {
        await this.db.ensureIndex();
      } catch (err) {
        diagnostics.record('database', 'Failed to load language index: ' + (err && err.message ? err.message : String(err)));
      }
      if (!this.observing && document.documentElement) {
        this.observeRoot(document.documentElement);
        this.observing = true;
      }
      return this.scanDocument();
    }

    observeRoot(root) {
      if (!root) return;
      const target = root === document ? document.documentElement : root;
      if (!target || this.observedRoots.has(target)) return;
      try {
        const observer = new MutationObserver(records => this.handleMutations(records));
        observer.observe(target, { childList: true, subtree: true, characterData: true });
        this.observedRoots.set(target, observer);
      } catch (_) { /* cross-origin or detached root */ }
    }

    shouldSkipSubtree(element) {
      if (!element || element.nodeType !== 1) return false;
      try { return element.matches(SKIP_SELECTOR); } catch (_) { return false; }
    }

    isSkippedTextNode(node) {
      const parent = node.parentElement || (node.parentNode && node.parentNode.nodeType === 1 ? node.parentNode : null);
      if (!parent) {
        const root = node.getRootNode ? node.getRootNode() : null;
        return !(root && root.nodeType === 11); // allow direct text in a shadow root
      }
      try { return !!parent.closest(SKIP_SELECTOR); } catch (_) { return false; }
    }

    isTranslatableText(text) {
      const trimmed = String(text || '').trim();
      if (!trimmed || !/\p{L}/u.test(trimmed)) return false;
      if (/^(?:https?:\/\/|www\.)\S+$/i.test(trimmed)) return false;
      if (/^\S+@\S+\.\S+$/.test(trimmed)) return false;
      return true;
    }

    walkTree(root) {
      if (!root) return;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
        acceptNode: node => {
          if (node.nodeType === 3) return node.nodeValue && node.nodeValue.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
          if (this.shouldSkipSubtree(node)) return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_ACCEPT;
        }
      });
      let node;
      while ((node = walker.nextNode())) {
        if (node.nodeType === 3) {
          this.queueNode(node);
        } else if (node.shadowRoot) {
          this.observeRoot(node.shadowRoot);
          this.walkTree(node.shadowRoot);
        }
      }
    }

    collectAdded(node) {
      if (!node) return;
      if (node.nodeType === 3) { this.queueNode(node); return; }
      if (node.nodeType !== 1) return;
      if (this.shouldSkipSubtree(node)) return;
      if (node.shadowRoot) {
        this.observeRoot(node.shadowRoot);
        this.walkTree(node.shadowRoot);
      }
      this.walkTree(node);
    }

    queueNode(node) {
      if (!this.canTranslate() || !node || node.nodeType !== 3 || !node.isConnected) return;
      this.pendingNodes.add(node);
      if (!this.pendingTimer) {
        this.pendingTimer = setTimeout(() => {
          this.pendingTimer = null;
          const batch = Array.from(this.pendingNodes);
          this.pendingNodes.clear();
          for (const queued of batch) this.processNode(queued);
          this.checkIdle();
        }, 25);
      }
    }

    handleMutations(records) {
      if (!this.canTranslate()) return;
      for (const record of records) {
        if (record.type === 'characterData') {
          if (record.target && record.target.nodeType === 3) this.queueNode(record.target);
        } else if (record.type === 'childList') {
          for (const added of record.addedNodes) {
            if (added.nodeType === 3) this.queueNode(added);
            else if (added.nodeType === 1) this.collectAdded(added);
          }
        }
      }
    }

    langHintFor(node) {
      let element = node.parentElement;
      if (!element && node.parentNode && node.parentNode.host) element = node.parentNode.host;
      try {
        const holder = element && element.closest ? element.closest('[lang]') : null;
        if (holder) return holder.getAttribute('lang') || '';
      } catch (_) { /* ignore */ }
      return document.documentElement ? document.documentElement.lang || '' : '';
    }

    processNode(node) {
      if (!this.canTranslate() || !node.isConnected) return;
      const current = node.nodeValue;
      if (!current || !current.trim()) return;
      if (this.isSkippedTextNode(node) || !this.isTranslatableText(current)) {
        this.stats.skipped++;
        return;
      }
      const previous = this.nodeState.get(node);
      if (previous) {
        if (current === previous.translated) return;
        if (current === previous.original) {
          if (previous.translated && this.canTranslate()) this.applyNode(node, previous);
          return;
        }
        // The page replaced the text: treat the new value as a fresh string.
      }
      const token = this.generation + '\u0000' + current;
      if (this.inFlight.get(node) === token) { this.stats.skipped++; return; }

      this.stats.scanned++;
      const lang = this.detector.detect(current, this.langHintFor(node));
      if (!lang) {
        this.nodeState.set(node, { original: current, translated: null, lang: null });
        this.stats.skipped++;
        return;
      }
      this.stats.detected++;
      this.stats.lastLang = lang;
      this.inFlight.set(node, token);
      this.activeTasks++;
      const generation = this.generation;

      Promise.resolve().then(async () => {
        try {
          const result = await this.translator.translate(current, lang);
          if (generation !== this.generation) return;
          const state = { original: current, translated: result.text, lang, engine: result.engine };
          this.nodeState.set(node, state);
          this.tracked.add(node);
          if (this.canTranslate() && node.isConnected && node.nodeValue === current) {
            node.nodeValue = state.translated;
            this.stats.translated++;
          }
        } catch (err) {
          this.stats.failed++;
          if (!(err && err.recorded)) {
            diagnostics.record('dom', 'Could not translate ' + lang + ' text: ' + (err && err.message ? err.message : String(err)));
          }
        } finally {
          if (this.inFlight.get(node) === token) this.inFlight.delete(node);
          this.activeTasks--;
          this.checkIdle();
          this.notify();
        }
      });
    }

    applyNode(node, state) {
      if (!state || !state.translated || !node.isConnected) return false;
      if (node.nodeValue !== state.original) return false;
      node.nodeValue = state.translated;
      return true;
    }

    restoreAll() {
      for (const node of Array.from(this.tracked)) {
        if (!node.isConnected) { this.tracked.delete(node); continue; }
        const state = this.nodeState.get(node);
        if (state && state.translated && node.nodeValue === state.translated) node.nodeValue = state.original;
      }
    }

    reapplyAll() {
      for (const node of Array.from(this.tracked)) {
        if (!node.isConnected) { this.tracked.delete(node); continue; }
        const state = this.nodeState.get(node);
        if (state && state.translated && node.nodeValue === state.original) node.nodeValue = state.translated;
      }
    }

    showOriginal() {
      this.viewMode = 'original';
      this.restoreAll();
      this.notify();
    }

    showTranslated() {
      this.viewMode = 'translated';
      if (this.canTranslate()) {
        this.reapplyAll();
        this.scanDocument();
      }
      this.notify();
    }

    scanDocument() {
      if (!this.canTranslate()) {
        this.restoreAll();
        this.checkIdle();
        return this.whenIdle();
      }
      if (document.documentElement) this.walkTree(document.documentElement);
      this.checkIdle();
      return this.whenIdle();
    }

    resetForEngineChange() {
      this.generation++;
      this.restoreAll();
      this.tracked.clear();
      this.nodeState = new WeakMap();
      this.pendingNodes.clear();
      this.stats = { scanned: 0, detected: 0, translated: 0, skipped: 0, failed: 0, lastLang: null };
      this.scanDocument();
      this.notify();
    }

    whenIdle() {
      if (!this.pendingTimer && this.pendingNodes.size === 0 && this.activeTasks === 0) return Promise.resolve();
      return new Promise(resolve => this.idleWaiters.push(resolve));
    }

    checkIdle() {
      if (this.pendingTimer || this.pendingNodes.size > 0 || this.activeTasks > 0) return;
      if (this.idleWaiters.length) {
        const waiters = this.idleWaiters.splice(0);
        for (const resolve of waiters) resolve();
      }
      // A debounced dashboard refresh may have rendered while the node queue
      // was still draining; make sure the final idle state is reflected too.
      this.notify();
    }

    getStats() {
      return Object.assign({}, this.stats, this.translator.stats);
    }
  }

  // ---------------------------------------------------------------------------
  // Settings actions and status summary
  // ---------------------------------------------------------------------------
  function getSettingsSnapshot() {
    return { enabled: settings.enabled, engine: settings.engine, disabledHosts: settings.disabledHosts.slice() };
  }

  function applySettingsPatch(patch) {
    const before = getSettingsSnapshot();
    const merged = Object.assign({}, settings, patch || {});
    if (patch && Array.isArray(patch.disabledHosts)) merged.disabledHosts = patch.disabledHosts;
    settings = normalizeSettings(merged);
    storeSet(SETTINGS_KEY, getSettingsSnapshot());
    if (before.engine !== settings.engine) {
      processor.resetForEngineChange();
    } else if (!processor.canTranslate()) {
      processor.restoreAll();
    } else {
      processor.scanDocument();
    }
    notifyUI();
    return getSettingsSnapshot();
  }

  function setSiteDisabled(disabled) {
    const host = normalizeHost(location.hostname);
    const current = settings.disabledHosts.slice();
    let next;
    if (disabled) {
      const already = current.some(pattern => hostMatches(pattern, host));
      next = already ? current : current.concat(host);
    } else {
      next = current.filter(pattern => !hostMatches(pattern, host));
    }
    return applySettingsPatch({ disabledHosts: next });
  }

  function buildStatus() {
    const stats = processor.getStats();
    const siteDisabled = isHostDisabled(settings, location.hostname);
    const loaded = db.loadedCodes();
    const names = loaded.map(code => { const meta = db.getMeta(code); return meta ? meta.name : code; });
    const lastMeta = stats.lastLang ? db.getMeta(stats.lastLang) : null;
    let code, text;
    if (!settings.enabled) { code = 'paused'; text = 'Auto-translation paused'; }
    else if (siteDisabled) { code = 'site-disabled'; text = 'Disabled on ' + location.hostname; }
    else if (processor.viewMode === 'original') { code = 'original'; text = 'Showing original text'; }
    else if (processor.activeTasks > 0 || processor.pendingTimer || processor.pendingNodes.size > 0) { code = 'working'; text = 'Translating…'; }
    else if (stats.failed > 0 && stats.translated === 0) { code = 'error'; text = 'Translation failed'; }
    else if (stats.translated > 0) { code = 'translated'; text = stats.translated + (stats.translated === 1 ? ' text' : ' texts') + ' translated'; }
    else { code = 'idle'; text = 'No foreign text detected'; }
    const detailParts = [];
    if (lastMeta && stats.detected > 0) detailParts.push('Detected: ' + lastMeta.name);
    if (loaded.length) detailParts.push('Dictionaries: ' + names.join(', '));
    else detailParts.push('No dictionary loaded yet');
    if (stats.failed > 0) detailParts.push(stats.failed + ' failed');
    return {
      code, text, detail: detailParts.join(' · '),
      loadedDictionaries: loaded, lastLanguage: stats.lastLang || null,
      translated: stats.translated, detected: stats.detected, failed: stats.failed,
      viewMode: processor.viewMode, siteDisabled
    };
  }

  // ---------------------------------------------------------------------------
  // Compact settings dashboard (open Shadow DOM, Trusted Types safe)
  // ---------------------------------------------------------------------------
  const UI_CSS = [
    ':host{all:initial;}',
    '*,*::before,*::after{box-sizing:border-box;}',
    '.al-fab{position:fixed;right:18px;bottom:18px;z-index:2147483646;display:flex;align-items:center;justify-content:center;height:42px;min-width:52px;padding:0 14px;border:1px solid #33415c;border-radius:999px;background:#111826;color:#e8eefc;font:700 14px/1 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;letter-spacing:.02em;cursor:pointer;box-shadow:0 8px 28px rgba(0,0,0,.42);transition:background .15s,transform .15s;}',
    '.al-fab:hover{background:#1b2940;transform:translateY(-1px);}',
    '.al-fab:focus-visible,.al-btn:focus-visible,.al-close:focus-visible,.al-panel:focus-visible{outline:2px solid #6ea8fe;outline-offset:2px;}',
    '.al-panel{position:fixed;right:18px;bottom:68px;z-index:2147483646;width:min(336px,calc(100vw - 24px));max-height:calc(100vh - 96px);overflow:auto;padding:14px;border:1px solid #2c3a52;border-radius:16px;background:#0f1624;color:#e8eefc;font:13px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;box-shadow:0 18px 55px rgba(0,0,0,.55);display:flex;flex-direction:column;gap:10px;}',
    '.al-panel[hidden]{display:none;}',
    '.al-header{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;}',
    '.al-title{font-size:14px;font-weight:700;letter-spacing:.01em;}',
    '.al-sub{font-size:11px;color:#8fa1bf;margin-top:2px;}',
    '.al-close{appearance:none;border:1px solid transparent;background:transparent;color:#8fa1bf;width:28px;height:28px;border-radius:8px;cursor:pointer;font:600 13px/1 system-ui,sans-serif;}',
    '.al-close:hover{background:#1a2539;color:#e8eefc;}',
    '.al-status{display:flex;align-items:flex-start;gap:9px;padding:10px 11px;border:1px solid #24324a;border-radius:11px;background:#131d2f;}',
    '.al-dot{flex:0 0 auto;width:8px;height:8px;margin-top:5px;border-radius:50%;background:#64748b;box-shadow:0 0 0 3px rgba(100,116,139,.18);}',
    '.al-status[data-code="translated"] .al-dot{background:#4ade80;box-shadow:0 0 0 3px rgba(74,222,128,.16);}',
    '.al-status[data-code="working"] .al-dot{background:#60a5fa;box-shadow:0 0 0 3px rgba(96,165,250,.18);}',
    '.al-status[data-code="error"] .al-dot{background:#f87171;box-shadow:0 0 0 3px rgba(248,113,113,.18);}',
    '.al-status[data-code="paused"] .al-dot,.al-status[data-code="site-disabled"] .al-dot{background:#fbbf24;box-shadow:0 0 0 3px rgba(251,191,36,.16);}',
    '.al-status-text{font-weight:650;font-size:12.5px;}',
    '.al-detail{font-size:11px;color:#8fa1bf;margin-top:2px;overflow-wrap:anywhere;}',
    '.al-actions{display:flex;gap:8px;}',
    '.al-btn{appearance:none;flex:1;padding:8px 10px;border:1px solid #33415c;border-radius:9px;background:#182338;color:#e8eefc;font:600 12px/1.2 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;cursor:pointer;}',
    '.al-btn:hover:not(:disabled){background:#22314d;}',
    '.al-btn:disabled{opacity:.45;cursor:not-allowed;}',
    '.al-btn-primary{border-color:#3b82f6;background:#2563eb;}',
    '.al-btn-primary:hover:not(:disabled){background:#1d4ed8;}',
    '.al-check{display:flex;align-items:center;gap:8px;cursor:pointer;font-size:12.5px;}',
    '.al-check input{accent-color:#3b82f6;width:15px;height:15px;margin:0;}',
    '.al-row{display:flex;align-items:center;justify-content:space-between;gap:12px;font-size:12.5px;}',
    '.al-row select{max-width:210px;padding:6px 8px;border:1px solid #33415c;border-radius:8px;background:#182338;color:#e8eefc;font:12px/1.2 system-ui,sans-serif;}',
    '.al-meta{font-size:11px;color:#8fa1bf;overflow-wrap:anywhere;}',
    '.al-meta[hidden]{display:none;}',
    '.al-errors{color:#fca5a5;border-top:1px solid #24324a;padding-top:8px;}',
    '.al-note{margin:0;font-size:10.5px;line-height:1.45;color:#7385a3;}'
  ].join('');

  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    if (attrs) {
      for (const name in attrs) {
        const value = attrs[name];
        if (value == null || value === false) continue;
        if (name === 'text') el.textContent = String(value);
        else if (name === 'className') el.className = String(value);
        else el.setAttribute(name, value === true ? '' : String(value));
      }
    }
    for (const child of children) {
      if (child == null || child === false) continue;
      if (Array.isArray(child)) {
        for (const item of child) if (item != null && item !== false) el.append(item.nodeType ? item : String(item));
      } else el.append(child.nodeType ? child : String(child));
    }
    return el;
  }

  class UIManager {
    constructor(processorInstance, actions) {
      this.processor = processorInstance;
      this.actions = actions;
      this.host = null;
      this.root = null;
      this.panelOpen = false;
      this.refreshTimer = null;
      this.onKeydown = event => this.handleKeydown(event);
    }

    mount() {
      if (this.host) return;
      const host = document.createElement('div');
      host.id = 'anylang-root';
      host.setAttribute('data-anylang-ui', 'true');
      const root = host.attachShadow({ mode: 'open' });
      const style = h('style', { text: UI_CSS });

      this.fab = h('button', {
        type: 'button', className: 'al-fab', 'data-al-action': 'open',
        'aria-label': 'Open AnyLanguage to English settings',
        title: 'AnyLanguage to English (Alt+Shift+T)',
        'aria-expanded': 'false', text: '文A'
      });
      this.statusEl = h('div', { className: 'al-status', 'data-al-role': 'status-box' },
        h('span', { className: 'al-dot', 'aria-hidden': 'true' }),
        h('div', null,
          h('div', { className: 'al-status-text', 'data-al-role': 'status' }),
          h('div', { className: 'al-detail', 'data-al-role': 'detail' })
        )
      );
      this.viewBtn = h('button', { type: 'button', className: 'al-btn al-btn-primary', 'data-al-action': 'toggle-view', text: 'Show original' });
      const retranslateBtn = h('button', { type: 'button', className: 'al-btn', 'data-al-action': 'retranslate', text: 'Retranslate' });
      this.autoInput = h('input', { type: 'checkbox', 'data-al-field': 'enabled' });
      this.engineSelect = h('select', { 'data-al-field': 'engine', 'aria-label': 'Translation engine' });
      for (const engine of ENGINE_VALUES) this.engineSelect.append(h('option', { value: engine, text: ENGINE_LABELS[engine] }));
      this.siteInput = h('input', { type: 'checkbox', 'data-al-field': 'site-disabled' });
      this.dbMeta = h('div', { className: 'al-meta', 'data-al-role': 'databases' });
      this.errorMeta = h('div', { className: 'al-meta al-errors', 'data-al-role': 'errors', hidden: true });

      const closeBtn = h('button', { type: 'button', className: 'al-close', 'data-al-action': 'close', 'aria-label': 'Close settings', title: 'Close (Escape)', text: '\u2715' });
      this.panel = h('section', {
        className: 'al-panel', role: 'dialog', 'aria-label': 'AnyLanguage to English settings', tabindex: '-1', hidden: true
      },
        h('header', { className: 'al-header' },
          h('div', null, h('div', { className: 'al-title', text: 'AnyLanguage → English' }), h('div', { className: 'al-sub', text: 'Automatic page translation' })),
          closeBtn
        ),
        this.statusEl,
        h('div', { className: 'al-actions' }, this.viewBtn, retranslateBtn),
        h('label', { className: 'al-check' }, this.autoInput, h('span', { text: 'Auto-translate this page' })),
        h('label', { className: 'al-row' }, h('span', { text: 'Engine' }), this.engineSelect),
        h('label', { className: 'al-check' }, this.siteInput, h('span', { text: 'Disable on this website' })),
        this.dbMeta,
        this.errorMeta,
        h('p', { className: 'al-note', text: 'Dictionaries load on demand from the DarkMode repository. Smart mode sends sentences not found in the dictionary to an online translator.' })
      );
      this.rootWrap = h('div', { className: 'al-root' }, this.fab, this.panel);
      root.append(style, this.rootWrap);
      const mountPoint = document.body || document.documentElement;
      mountPoint.appendChild(host);
      this.host = host;
      this.root = root;

      this.fab.addEventListener('click', () => this.togglePanel());
      closeBtn.addEventListener('click', () => this.closePanel());
      this.viewBtn.addEventListener('click', () => {
        if (this.processor.viewMode === 'translated') this.processor.showOriginal();
        else this.processor.showTranslated();
        this.scheduleRefresh();
      });
      retranslateBtn.addEventListener('click', () => { this.processor.resetForEngineChange(); this.scheduleRefresh(); });
      this.autoInput.addEventListener('change', () => this.actions.setEnabled(this.autoInput.checked));
      this.engineSelect.addEventListener('change', () => this.actions.setEngine(this.engineSelect.value));
      this.siteInput.addEventListener('change', () => this.actions.setSiteDisabled(this.siteInput.checked));
      document.addEventListener('keydown', this.onKeydown, true);
      this.refresh();
    }

    handleKeydown(event) {
      if (event.key === 'Escape' && this.panelOpen) {
        event.preventDefault();
        this.closePanel();
        return;
      }
      const isT = event.code === 'KeyT' || String(event.key || '').toLowerCase() === 't';
      if (event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey && isT) {
        event.preventDefault();
        this.togglePanel();
      }
    }

    togglePanel() { if (this.panelOpen) this.closePanel(); else this.openPanel(); }

    openPanel() {
      if (!this.panel) return;
      this.panelOpen = true;
      this.panel.hidden = false;
      this.fab.setAttribute('aria-expanded', 'true');
      this.refresh();
      try { this.panel.focus({ preventScroll: true }); } catch (_) { /* ignore */ }
    }

    closePanel() {
      if (!this.panel) return;
      this.panelOpen = false;
      this.panel.hidden = true;
      this.fab.setAttribute('aria-expanded', 'false');
    }

    scheduleRefresh() {
      if (this.refreshTimer) return;
      this.refreshTimer = setTimeout(() => { this.refreshTimer = null; this.refresh(); }, 40);
    }

    refresh() {
      if (!this.panel) return;
      const status = buildStatus();
      this.statusEl.setAttribute('data-code', status.code);
      this.statusEl.querySelector('[data-al-role="status"]').textContent = status.text;
      this.statusEl.querySelector('[data-al-role="detail"]').textContent = status.detail;
      const siteDisabled = isHostDisabled(settings, location.hostname);
      const canView = this.processor.tracked.size > 0 && settings.enabled && !siteDisabled;
      const showingOriginal = this.processor.viewMode === 'original';
      this.viewBtn.textContent = showingOriginal ? 'Show English' : 'Show original';
      this.viewBtn.disabled = !canView;
      this.autoInput.checked = settings.enabled;
      this.engineSelect.value = settings.engine;
      this.siteInput.checked = siteDisabled;
      const loadedNames = status.loadedDictionaries.map(code => { const meta = db.getMeta(code); return meta ? meta.name + ' (' + code + ')' : code; });
      this.dbMeta.textContent = loadedNames.length ? 'Loaded dictionaries: ' + loadedNames.join(', ') : 'No dictionaries loaded yet.';
      const errors = diagnostics.errors;
      if (errors.length) {
        const latest = errors[errors.length - 1];
        this.errorMeta.hidden = false;
        this.errorMeta.textContent = 'Recent issues (' + errors.length + '): ' + latest.scope + ' — ' + latest.message;
      } else {
        this.errorMeta.hidden = true;
        this.errorMeta.textContent = '';
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Assemble modules, public API and bootstrap
  // ---------------------------------------------------------------------------
  const db = new DatabaseManager(notifyUI);
  const detector = new LanguageDetector(db);
  const translator = new TranslationService(db, () => settings.engine);
  const processor = new DOMProcessor(db, detector, translator);
  const uiActions = {
    setEnabled(value) { applySettingsPatch({ enabled: !!value }); },
    setEngine(value) { applySettingsPatch({ engine: normalizeEngine(value) }); },
    setSiteDisabled(value) { setSiteDisabled(!!value); }
  };
  const ui = new UIManager(processor, uiActions);
  uiController = ui;

  let resolveReady;
  const readyPromise = new Promise(resolve => { resolveReady = resolve; });

  function getReport() {
    const stats = processor.getStats();
    return {
      script: 'AnyLanguage to English',
      version: VERSION,
      hostname: location.hostname,
      url: location.href,
      timestamp: new Date().toISOString(),
      settings: getSettingsSnapshot(),
      viewMode: processor.viewMode,
      status: buildStatus(),
      stats: Object.assign({}, stats, {
        loadedDictionaries: db.loadedCodes(),
        fetchedUrls: db.fetchLog.slice()
      }),
      availableLanguages: db.index ? db.index.map(meta => meta.code) : [],
      errors: diagnostics.errors.slice()
    };
  }

  const api = {
    version: VERSION,
    dbBase: DB_BASE,
    ready: readyPromise,
    DatabaseManager: db,
    LanguageDetector: detector,
    DictionaryTranslator,
    OnlineTranslator: translator.online,
    TranslationService: translator,
    DOMProcessor: processor,
    UIManager: ui,
    Diagnostics: diagnostics,
    helpers: { parseIndex, parseDatabase, splitTextByBytes, utf8Length, normalizeSettings, hostMatches },
    detectLanguage(text) {
      return detector.detect(String(text == null ? '' : text), document.documentElement ? document.documentElement.lang : '');
    },
    loadLanguage(code) { return db.load(normalizeKey(code)); },
    translateText(text, lang, options) { return translator.translate(String(text == null ? '' : text), normalizeKey(lang), options); },
    translatePage() { return processor.scanDocument(); },
    reprocess() {
      processor.resetForEngineChange();
      return processor.whenIdle();
    },
    whenIdle() { return processor.whenIdle(); },
    showOriginal() { processor.showOriginal(); return buildStatus(); },
    showTranslation() { processor.showTranslated(); return processor.whenIdle(); },
    showEnglish() { processor.showTranslated(); return processor.whenIdle(); },
    getSettings: getSettingsSnapshot,
    updateSettings(patch) { return applySettingsPatch(patch); },
    setEnabled(value) { return applySettingsPatch({ enabled: !!value }); },
    setEngine(value) { return applySettingsPatch({ engine: normalizeEngine(value) }); },
    setSiteDisabled(value) { return setSiteDisabled(!!value); },
    getStatus: buildStatus,
    getStats() {
      const stats = processor.getStats();
      stats.loadedDictionaries = db.loadedCodes();
      stats.fetchedUrls = db.fetchLog.slice();
      return stats;
    },
    getReport,
    getErrors() { return diagnostics.errors.slice(); }
  };

  try { PAGE.__anyLang = api; } catch (_) { /* ignore */ }
  try { if (PAGE !== window) window.__anyLang = api; } catch (_) { /* ignore */ }

  function boot() {
    try { ui.mount(); } catch (err) { diagnostics.record('ui', 'Dashboard failed to mount: ' + (err && err.message ? err.message : String(err))); }
    Promise.resolve()
      .then(() => processor.init())
      .catch(err => diagnostics.record('init', 'Initialization failed: ' + (err && err.message ? err.message : String(err))))
      .finally(() => { resolveReady(getReport()); });
  }

  if (document.readyState === 'loading' || !document.documentElement) {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
