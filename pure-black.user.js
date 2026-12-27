// ==UserScript==
// @name         Pure Black — Adaptive Dark Theme
// @namespace    https://pure-black.local/
// @version      2.0.1
// @description  Dynamically converts unwanted page colors to a dark palette (pure #000000 by default) while preserving media, brand accents, native dark themes, and controls.
// @author       Pure Black
// @license      MIT
// @match        *://*/*
// @run-at       document-start
// @noframes
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_unregisterMenuCommand
// @grant        unsafeWindow
// @downloadURL  https://raw.githubusercontent.com/kijnreyyca-bot/DarkMode/main/pure-black.user.js
// @updateURL    https://raw.githubusercontent.com/kijnreyyca-bot/DarkMode/main/pure-black.user.js
// ==/UserScript==

// Updates are published from:
// https://raw.githubusercontent.com/kijnreyyca-bot/DarkMode/main/pure-black.user.js

/*
 * Pure Black works in layers:
 *   1. detect the page's native theme (light, dark, or blackout override);
 *   2. inspect rendered colors with getComputedStyle (inline CSS, CSSOM,
 *      variables and cross-origin stylesheets are already resolved);
 *   3. attach data-pb-* flags interpreted by one static, high-specificity
 *      stylesheet; arbitrary accent values use --pb-* custom properties;
 *   4. watch the DOM, open shadow roots, stylesheets, pseudo-classes and
 *      transitions, re-evaluating only what changed.
 *
 * It never applies filter()/invert()/opacity tricks and never edits media:
 * IMG, PICTURE, VIDEO, CANVAS, SVG, IFRAME and CSS url() backgrounds are left
 * alone. @noframes keeps embedded players and third-party frames untouched.
 */
(function () {
  'use strict';

  const pageWindow = (() => {
    try { return typeof unsafeWindow !== 'undefined' ? unsafeWindow : window; }
    catch (_) { return window; }
  })();

  const VERSION = '2.0.1'; // Kept in sync with the @version header by the update workflow.
  const PREFIX = 'data-pb-';
  const STYLE_ID = 'pure-black-theme-style';
  const LEGACY_CONFIG_KEY = 'pure-black-config-v1';
  const CONFIG_KEY = 'pure-black-settings-v2';
  const DEFAULT_SHORTCUT = 'Alt+Shift+B';
  const BLACK = { r: 0, g: 0, b: 0, a: 1 };
  const WHITE = { r: 1, g: 1, b: 1, a: 1 };
  const LIGHT_TEXT = '#f2f2f2';
  const MUTED_BORDER = 'rgba(255,255,255,0.16)';

  // ---------------------------------------------------------------------------
  // Settings, presets and storage
  // ---------------------------------------------------------------------------
  const PRESET_DEFINITIONS = {
    'pure-black': {
      label: 'Pure Black', tagline: 'Absolute #000 surfaces with crisp contrast.',
      colors: { bg: '#000000', surface: '#000000', text: '#f2f2f2', secondaryText: '#b0b0b0', border: MUTED_BORDER, accent: '#0d6efd' },
      derived: { soft: '#d9d9d9', dim: '#969696' }
    },
    'amoled': {
      label: 'AMOLED', tagline: 'True black dominance for OLED panels with carefully tuned contrast.',
      colors: { bg: '#000000', surface: '#060606', text: '#f5f5f5', secondaryText: '#bdbdbd', border: 'rgba(255,255,255,0.2)', accent: '#4d8dff' }
    },
    'midnight': {
      label: 'Midnight', tagline: 'Deep navy-ink surfaces with calm blue-tinted neutrals.',
      colors: { bg: '#0b1220', surface: '#111b30', text: '#e8eefc', secondaryText: '#aebdd8', border: '#2b3a57', accent: '#6ea8fe' }
    },
    'dim': {
      label: 'Dim', tagline: 'Low-glare charcoal surfaces for long sessions.',
      colors: { bg: '#121212', surface: '#1b1b1b', text: '#e8e8e8', secondaryText: '#b8b8b8', border: '#343434', accent: '#7aa2f7' }
    }
  };
  const COLOR_FIELDS = ['bg', 'surface', 'text', 'secondaryText', 'border', 'accent'];
  const DEFAULT_CUSTOM_COLORS = {
    bg: '#000000', surface: '#000000', text: '#f2f2f2', secondaryText: '#b0b0b0', border: MUTED_BORDER, accent: '#0d6efd'
  };
  const DEFAULT_CONFIG = {
    version: 2, enabled: true, mode: 'auto', disabledHosts: [], preset: 'pure-black',
    customColors: DEFAULT_CUSTOM_COLORS, excludedSelectors: [], shortcut: DEFAULT_SHORTCUT,
    floatingButton: true, debug: false
  };
  let colorProbe = null;
  let config = loadConfig();
  let activePalette = resolvePalette(config);

  function cloneJson(value) {
    try { return JSON.parse(JSON.stringify(value)); } catch (_) { return null; }
  }
  function uniqueStrings(list) {
    const seen = new Set(), out = [];
    for (const value of list) { const text = String(value == null ? '' : value).trim(); if (text && !seen.has(text)) { seen.add(text); out.push(text); } }
    return out;
  }
  function storageGet(key, fallback) {
    try {
      if (typeof GM_getValue === 'function') { const v = GM_getValue(key, fallback); return v == null ? fallback : v; }
      const v = pageWindow.localStorage.getItem(key);
      return v == null ? fallback : v;
    } catch (_) { return fallback; }
  }
  function storageSet(key, raw) {
    if (typeof GM_setValue === 'function') GM_setValue(key, raw);
    else pageWindow.localStorage.setItem(key, raw);
  }
  function readStoredJson(key) {
    let raw = storageGet(key, null);
    if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch (_) { return null; } }
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
  }

  function loadConfig() {
    const storedV2 = readStoredJson(CONFIG_KEY);
    const legacy = storedV2 ? null : readStoredJson(LEGACY_CONFIG_KEY);
    const normalized = normalizeSettings(storedV2 || legacy || {});
    if (!storedV2 && legacy) {
      // Migrate once from the v1 key; all future writes use the v2 schema.
      try { storageSet(CONFIG_KEY, JSON.stringify(normalized)); } catch (_) { /* storage may be unavailable */ }
    }
    return normalized;
  }
  function saveConfig() {
    try { storageSet(CONFIG_KEY, JSON.stringify(config)); } catch (err) { recordDiagError('settings', err); }
  }

  function isValidColorValue(value) {
    if (typeof value !== 'string') return false;
    const s = value.trim();
    if (/^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(s)) return true;
    if (s === 'black' || s === 'white' || s === 'transparent') return true;
    return /^(?:rgb|rgba|hsl|hsla|hwb|oklch|oklab|lab|lch|color)\([^)]+\)$/i.test(s) && !!parseColor(s);
  }
  function isValidSelectorText(selector) {
    if (typeof selector !== 'string' || !selector.trim()) return false;
    const s = selector.trim();
    try {
      if (typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && !CSS.supports('selector(' + s + ')')) return false;
    } catch (_) { return false; }
    try { document.createDocumentFragment().querySelector(s); return true; } catch (_) { return false; }
  }
  function normalizeHostPattern(value) {
    let text = String(value == null ? '' : value).trim().toLowerCase();
    if (!text) return '';
    if (text === '*') return '*';
    if (/^[a-z][a-z0-9+.-]*:\/\//.test(text)) { try { text = new URL(text).hostname.toLowerCase(); } catch (_) { return ''; } }
    else text = text.split('/')[0].split(':')[0];
    if (text.startsWith('*.')) text = text.slice(2);
    if (!text || !/^[a-z0-9.-]+$/.test(text) || text.includes('..')) return '';
    return text;
  }
  function parseShortcut(value) {
    if (typeof value !== 'string' || !value.trim()) return null;
    const parts = value.split('+').map(part => part.trim()).filter(Boolean);
    if (parts.length < 2) return null;
    const keyRaw = parts.pop();
    const mods = { ctrl: false, alt: false, shift: false, meta: false };
    for (const raw of parts) {
      const token = raw.toLowerCase();
      if (token === 'ctrl' || token === 'control') mods.ctrl = true;
      else if (token === 'alt' || token === 'option') mods.alt = true;
      else if (token === 'shift') mods.shift = true;
      else if (token === 'meta' || token === 'cmd' || token === 'command') mods.meta = true;
      else return null;
    }
    const key = keyRaw.toLowerCase();
    if (!key || !/^(?:[a-z0-9]|f(?:[1-9]|1[0-2])|space|enter|escape|tab|arrow(?:up|down|left|right)|home|end|pageup|pagedown|insert|delete|backspace)$/.test(key)) return null;
    if (!mods.ctrl && !mods.alt && !mods.meta) return null;
    mods.key = key;
    return mods;
  }
  function normalizeShortcut(value) {
    const mods = parseShortcut(value);
    if (!mods) return '';
    const parts = value.split('+').map(part => part.trim()).filter(Boolean);
    const key = parts.pop().toLowerCase();
    const tokens = [];
    if (mods.ctrl) tokens.push('Ctrl');
    if (mods.alt) tokens.push('Alt');
    if (mods.shift) tokens.push('Shift');
    if (mods.meta) tokens.push('Meta');
    tokens.push(key.length === 1 ? key.toUpperCase() : key[0].toUpperCase() + key.slice(1));
    return tokens.join('+');
  }
  function normalizeSettings(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const out = cloneJson(DEFAULT_CONFIG);
    out.enabled = src.enabled !== false;
    out.mode = typeof src.mode === 'string' && /^(auto|blackout|off)$/.test(src.mode) ? src.mode : 'auto';
    out.disabledHosts = Array.isArray(src.disabledHosts) ? uniqueStrings(src.disabledHosts.map(normalizeHostPattern).filter(Boolean)) : [];
    out.preset = src.preset === 'custom' || Object.prototype.hasOwnProperty.call(PRESET_DEFINITIONS, src.preset) ? src.preset : 'pure-black';
    const custom = src.customColors && typeof src.customColors === 'object' ? src.customColors : {};
    for (const field of COLOR_FIELDS) {
      if (isValidColorValue(custom[field])) out.customColors[field] = String(custom[field]).trim();
    }
    out.excludedSelectors = Array.isArray(src.excludedSelectors) ? uniqueStrings(src.excludedSelectors).filter(isValidSelectorText) : [];
    out.shortcut = normalizeShortcut(src.shortcut) || DEFAULT_SHORTCUT;
    out.floatingButton = src.floatingButton !== false;
    out.debug = src.debug === true;
    out.version = 2;
    return out;
  }
  function resolvePalette(settings) {
    const custom = settings.preset === 'custom';
    const def = PRESET_DEFINITIONS[settings.preset] || PRESET_DEFINITIONS['pure-black'];
    const base = custom ? Object.assign({}, DEFAULT_CUSTOM_COLORS, settings.customColors || {}) : def.colors;
    const colors = {};
    for (const field of COLOR_FIELDS) colors[field] = isValidColorValue(base[field]) ? base[field] : DEFAULT_CUSTOM_COLORS[field];
    let soft = def.derived && def.derived.soft, dim = def.derived && def.derived.dim;
    if (custom || !soft || !dim) {
      const text = parseColor(colors.text) || WHITE, secondary = parseColor(colors.secondaryText) || WHITE, bg = parseColor(colors.bg) || BLACK;
      soft = cssColor(mix(text, secondary, 0.35));
      dim = cssColor(mix(secondary, bg, 0.3));
    }
    return {
      id: settings.preset, custom, label: custom ? 'Custom' : def.label,
      bg: colors.bg, surface: colors.surface, text: colors.text, soft, secondaryText: colors.secondaryText,
      dim, border: colors.border, accent: colors.accent
    };
  }
  function paletteSignature(palette) {
    return [palette.id, palette.bg, palette.surface, palette.text, palette.soft, palette.secondaryText, palette.dim, palette.border, palette.accent].join('|');
  }

  const hostname = (() => { try { return location.hostname.toLowerCase(); } catch (_) { return ''; } })();

  function hostMatches(pattern, host) {
    const target = host == null ? hostname : String(host).toLowerCase();
    pattern = String(pattern).trim().toLowerCase();
    if (pattern.startsWith('*.')) pattern = pattern.slice(2);
    return pattern === '*' || pattern === target || (!!pattern && target.endsWith('.' + pattern));
  }
  function isDisabledHere() {
    return !config.enabled || config.mode === 'off' || config.disabledHosts.some(pattern => hostMatches(pattern));
  }

  // ---------------------------------------------------------------------------
  // ExclusionManager: attribute and selector based exclusions
  // ---------------------------------------------------------------------------
  const ExclusionManager = {
    selectors: [], epoch: 0, cache: new WeakMap(),
    setSelectors(list) {
      const next = uniqueStrings(Array.isArray(list) ? list : []).filter(isValidSelectorText);
      const changed = next.join('\n') !== this.selectors.join('\n');
      if (changed) { this.selectors = next; this.epoch++; this.cache = new WeakMap(); }
      return changed;
    },
    matches(el) {
      if (!this.selectors.length || !el || el.nodeType !== 1) return false;
      const cached = this.cache.get(el);
      if (cached && cached.epoch === this.epoch) return cached.value;
      let value = false;
      for (const selector of this.selectors) {
        try { if (el.matches(selector)) { value = true; break; } } catch (_) { /* ignore invalid runtime selector */ }
      }
      this.cache.set(el, { epoch: this.epoch, value });
      return value;
    },
    allRoots() {
      const roots = [document];
      for (const record of rootRecords.values()) {
        if (record.root && record.root.nodeType === 9) { if (!roots.includes(record.root)) roots.push(record.root); }
        else if (record.root) roots.push(record.root);
      }
      return roots;
    },
    releaseMatches() {
      if (!this.selectors.length) return 0;
      let released = 0;
      for (const root of this.allRoots()) {
        for (const selector of this.selectors) {
          let matches;
          try { matches = root.querySelectorAll(selector); } catch (_) { continue; }
          for (const el of matches) {
            if (el && el.isConnected) { releaseSubtree(el); released++; }
          }
        }
      }
      return released;
    }
  };

  // ---------------------------------------------------------------------------
  // SiteCompatibility: host rules, frame discovery and compatibility notes
  // ---------------------------------------------------------------------------
  const SiteCompatibility = {
    issues: new Map(), frames: { sameOrigin: 0, crossOrigin: 0, restricted: 0 },
    noteIssue(key, message) {
      let issue = this.issues.get(key);
      if (!issue) {
        issue = { id: key, message, count: 0, firstSeen: new Date().toISOString(), lastSeen: null };
        this.issues.set(key, issue);
        debugLog('compatibility', message);
      }
      issue.count++;
      issue.lastSeen = new Date().toISOString();
    },
    getIssues() {
      return Array.from(this.issues.values()).map(issue => Object.assign({}, issue));
    },
    hostMatches(pattern, host) { return hostMatches(pattern, host); },
    normalizeHostPattern(value) { return normalizeHostPattern(value); },
    isCurrentHostDisabled() { return config.disabledHosts.some(pattern => hostMatches(pattern)); },
    setHostEnabled(host, enabled) {
      const target = normalizeHostPattern(host) || hostname;
      if (!target) return false;
      let next = config.disabledHosts.slice();
      if (enabled) next = next.filter(pattern => !hostMatches(pattern, target));
      else if (!next.some(pattern => hostMatches(pattern, target))) next.push(target);
      SettingsManager.update({ disabledHosts: next });
      return true;
    }
  };

  // ---------------------------------------------------------------------------
  // PerformanceMonitor / DiagnosticsManager
  // ---------------------------------------------------------------------------
  const PerformanceMonitor = {
    startedAt: Date.now(), processingPasses: 0, visits: 0, totalProcessingMs: 0, lastProcessingMs: 0,
    maxProcessingMs: 0, themeChecks: 0, fullRescans: 0, observerCallbacks: 0, mutations: 0,
    addedNodes: 0, removedNodes: 0, attributeMutations: 0, characterDataMutations: 0,
    queued: 0, styleRecoveries: 0, transitionsTracked: 0,
    beginPass() { return nowMs(); },
    endPass(start, visited) {
      const ms = Math.max(0, nowMs() - start);
      this.processingPasses++; this.visits += visited || 0; this.totalProcessingMs += ms;
      this.lastProcessingMs = ms; if (ms > this.maxProcessingMs) this.maxProcessingMs = ms;
    },
    snapshot() {
      return {
        uptimeMs: Math.max(0, Date.now() - this.startedAt),
        processingPasses: this.processingPasses, elementsVisited: this.visits,
        totalProcessingMs: roundMs(this.totalProcessingMs), lastProcessingMs: roundMs(this.lastProcessingMs),
        maxProcessingMs: roundMs(this.maxProcessingMs), averagePassMs: this.processingPasses ? roundMs(this.totalProcessingMs / this.processingPasses) : 0,
        themeChecks: this.themeChecks, fullRescans: this.fullRescans, styleRecoveries: this.styleRecoveries,
        observerCallbacks: this.observerCallbacks, mutationsObserved: this.mutations,
        queuedElements: this.queued,
        queues: { dirty: dirty.size, rootDirty: rootDirty.size, pendingWork: work.length },
        trackedRoots: rootRecords.size, activeTransitions: transitioningCount
      };
    }
  };
  function nowMs() { try { return performance.now(); } catch (_) { return Date.now(); } }
  function roundMs(value) { return Math.round(value * 100) / 100; }
  const diagCounters = { processed: 0, skipped: { excluded: 0, media: 0, hidden: 0, transitioning: 0 }, invalidSelectors: 0 };
  const diagErrors = [];

  function errorMessage(error) {
    if (!error) return 'Unknown error';
    return String(error && error.message ? error.message : error);
  }
  function recordDiagError(scope, error) {
    const entry = { time: new Date().toISOString(), scope: String(scope || 'script'), message: errorMessage(error) };
    if (error && error.stack) entry.stack = String(error.stack).split('\n').slice(0, 4).join('\n');
    const dup = diagErrors.find(item => item.scope === entry.scope && item.message === entry.message);
    if (dup) { dup.count = (dup.count || 1) + 1; dup.lastTime = entry.time; }
    else { entry.count = 1; diagErrors.push(entry); if (diagErrors.length > 40) diagErrors.shift(); }
    if (config.debug) { try { console.warn('[Pure Black]', entry.scope + ':', entry.message); } catch (_) { /* ignore */ } }
    return entry;
  }
  function debugLog(scope, ...args) {
    if (!config.debug) return;
    try { console.info('[Pure Black]', scope, ...args); } catch (_) { /* ignore */ }
  }
  function recordSkip(kind) { if (kind in diagCounters.skipped) diagCounters.skipped[kind]++; }
  function elementDisplayLabel(el) {
    const tag = (el.tagName || 'node').toLowerCase();
    const id = el.getAttribute && el.getAttribute('id');
    const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 2) : [];
    return tag + (id ? '#' + id : '') + (cls.length ? '.' + cls.join('.') : '');
  }

  const DiagnosticsManager = {
    errors() { return diagErrors.map(entry => Object.assign({}, entry)); },
    inspector(filterText, limit) {
      const query = String(filterText || '').trim().toLowerCase();
      const max = limit || 60, out = [];
      for (const el of processed) {
        if (!el || !el.isConnected) continue;
        const st = states.get(el);
        if (!st) continue;
        const label = elementDisplayLabel(el);
        const text = (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 48);
        if (query && !(label.toLowerCase().includes(query) || text.toLowerCase().includes(query))) continue;
        const cs = computedStyleOf(el), orig = st.original || {};
        out.push({
          label, text, flags: Object.keys(st.attrs).map(key => PREFIX + key + '="' + st.attrs[key] + '"'),
          custom: Object.keys(st.custom).map(key => key + ': ' + st.custom[key]),
          original: { background: orig.backgroundColor || '', color: orig.color || '', border: orig.borderTopColor || '' },
          current: {
            background: cs ? cs.backgroundColor : '', color: cs ? cs.color : '', border: cs ? cs.borderTopColor : ''
          }
        });
        if (out.length >= max) break;
      }
      return out;
    },
    report() {
      const skipped = Object.assign({}, diagCounters.skipped);
      const skippedTotal = skipped.excluded + skipped.media + skipped.hidden + skipped.transitioning;
      const issues = SiteCompatibility.getIssues();
      return {
        generatedAt: new Date().toISOString(),
        hostname, page: { url: (() => { try { return location.href; } catch (_) { return ''; } })(), title: document.title || '' },
        version: VERSION,
        theme: { detected: lastNativeTheme === 'nativeDark' ? 'native-dark' : 'light', policy: policy.kind, appliedTheme: policy.themeAttr, palette: activePalette.id },
        counts: {
          processed: diagCounters.processed, modified: processed.size, currentlyProcessed: processed.size,
          skipped: skippedTotal, skippedBreakdown: skipped,
          excludedSelectors: ExclusionManager.selectors.length, disabledHosts: config.disabledHosts.length
        },
        settings: {
          enabled: config.enabled, mode: config.mode, preset: config.preset, debug: config.debug,
          siteEnabled: !isDisabledHere(), disabledHosts: config.disabledHosts.slice(),
          excludedSelectors: config.excludedSelectors.slice(), shortcut: config.shortcut, floatingButton: config.floatingButton
        },
        observer: {
          callbacks: PerformanceMonitor.observerCallbacks, mutations: PerformanceMonitor.mutations,
          addedNodes: PerformanceMonitor.addedNodes, removedNodes: PerformanceMonitor.removedNodes,
          attributeMutations: PerformanceMonitor.attributeMutations, characterDataMutations: PerformanceMonitor.characterDataMutations
        },
        performance: PerformanceMonitor.snapshot(),
        compatibility: { issues, frames: Object.assign({}, SiteCompatibility.frames) },
        errors: this.errors()
      };
    },
    exportReport() { return JSON.stringify(this.report(), null, 2); }
  };

  // ---------------------------------------------------------------------------
  // ExportManager helpers
  // ---------------------------------------------------------------------------
  const ExportManager = {
    download(filename, text, mime) {
      try {
        const blob = new Blob([text], { type: mime || 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.setAttribute(PREFIX + 'own', 'export');
        a.href = url; a.download = filename; a.style.display = 'none';
        document.documentElement.appendChild(a); a.click(); a.remove();
        setTimeout(() => { try { URL.revokeObjectURL(url); } catch (_) { /* ignore */ } }, 1500);
        return true;
      } catch (err) { recordDiagError('export', err); return false; }
    }
  };

  // ---------------------------------------------------------------------------
  // Color math (all colors are sRGB components in 0..1 plus alpha)
  // ---------------------------------------------------------------------------
  function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }

  function canvasColor(input) {
    try {
      if (!colorProbe) {
        colorProbe = document.createElement('canvas');
        colorProbe.width = colorProbe.height = 1;
      }
      const ctx = colorProbe.getContext('2d', { willReadFrequently: true });
      if (!ctx) return null;
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = 'rgba(0,0,0,0)';
      ctx.fillStyle = input;
      ctx.fillRect(0, 0, 1, 1);
      const d = ctx.getImageData(0, 0, 1, 1).data;
      return { r: d[0] / 255, g: d[1] / 255, b: d[2] / 255, a: d[3] / 255 };
    } catch (_) { return null; }
  }

  function parseChannels(inner) {
    const parts = inner.split('/');
    const main = parts[0].trim().split(/[\s,]+/).filter(Boolean);
    let alphaRaw = parts[1];
    if (alphaRaw == null && main.length >= 4 && inner.includes(',')) alphaRaw = main.pop();
    let alpha = 1;
    if (alphaRaw != null) alpha = String(alphaRaw).trim().endsWith('%') ? parseFloat(alphaRaw) / 100 : parseFloat(alphaRaw);
    return { main, alpha: Number.isFinite(alpha) ? clamp01(alpha) : 1 };
  }

  function parseColor(input) {
    if (!input || typeof input !== 'string') return null;
    const s = input.trim().toLowerCase();
    if (s === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
    if (s === 'black') return { r: 0, g: 0, b: 0, a: 1 };
    if (s === 'white') return { r: 1, g: 1, b: 1, a: 1 };
    let m = /^#([0-9a-f]{3,8})$/.exec(s);
    if (m) {
      let h = m[1];
      if (h.length === 3 || h.length === 4) h = h.split('').map(c => c + c).join('');
      if (h.length === 6 || h.length === 8) {
        return {
          r: parseInt(h.slice(0, 2), 16) / 255, g: parseInt(h.slice(2, 4), 16) / 255,
          b: parseInt(h.slice(4, 6), 16) / 255, a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1
        };
      }
      return null;
    }
    m = /^(rgba?|hsla?|hwb|color|oklch|oklab|lab|lch)\((.*)\)$/.exec(s);
    if (!m) return canvasColor(s);
    const fn = m[1], body = parseChannels(m[2]);
    if (fn === 'rgb' || fn === 'rgba') {
      if (body.main.length < 3) return canvasColor(s);
      const ch = body.main.slice(0, 3).map(v => v.endsWith('%') ? parseFloat(v) / 100 : parseFloat(v) / 255);
      if (ch.some(v => !Number.isFinite(v))) return canvasColor(s);
      return { r: clamp01(ch[0]), g: clamp01(ch[1]), b: clamp01(ch[2]), a: body.alpha };
    }
    if (fn === 'hsl' || fn === 'hsla') {
      if (body.main.length < 3) return canvasColor(s);
      const h = parseAngle(body.main[0]), sat = parseFloat(body.main[1]) / 100, lig = parseFloat(body.main[2]) / 100;
      if (![h, sat, lig].every(Number.isFinite)) return canvasColor(s);
      const c = (1 - Math.abs(2 * lig - 1)) * sat, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m0 = lig - c / 2;
      const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
      return { r: clamp01(r + m0), g: clamp01(g + m0), b: clamp01(b + m0), a: body.alpha };
    }
    if (fn === 'hwb') {
      if (body.main.length < 3) return canvasColor(s);
      const h = parseAngle(body.main[0]), w = parseFloat(body.main[1]) / 100, bl = parseFloat(body.main[2]) / 100;
      if (![h, w, bl].every(Number.isFinite)) return canvasColor(s);
      if (w + bl >= 1) { const g = w / (w + bl); return { r: g, g, b: g, a: body.alpha }; }
      const rgb = parseColor('hsl(' + h + ' 100% 50%)');
      return { r: rgb.r * (1 - w - bl) + w, g: rgb.g * (1 - w - bl) + w, b: rgb.b * (1 - w - bl) + w, a: body.alpha };
    }
    if (fn === 'color') {
      const space = body.main.shift();
      if (space === 'srgb' && body.main.length >= 3) {
        const ch = body.main.slice(0, 3).map(v => v.endsWith('%') ? parseFloat(v) / 100 : parseFloat(v));
        if (ch.every(Number.isFinite)) return { r: clamp01(ch[0]), g: clamp01(ch[1]), b: clamp01(ch[2]), a: body.alpha };
      }
    }
    return canvasColor(s);
  }

  function parseAngle(v) {
    const n = parseFloat(v);
    if (v.endsWith('rad')) return n * 180 / Math.PI;
    if (v.endsWith('grad')) return n * 0.9;
    if (v.endsWith('turn')) return n * 360;
    return n;
  }

  function alphaOf(c) { return c && Number.isFinite(c.a) ? clamp01(c.a) : 1; }

  function composite(fg, bg) {
    if (!fg) return bg;
    const fa = alphaOf(fg), ba = alphaOf(bg);
    const a = fa + ba * (1 - fa);
    if (a <= 0) return { r: 0, g: 0, b: 0, a: 0 };
    return {
      r: (fg.r * fa + bg.r * ba * (1 - fa)) / a,
      g: (fg.g * fa + bg.g * ba * (1 - fa)) / a,
      b: (fg.b * fa + bg.b * ba * (1 - fa)) / a, a
    };
  }

  function linear(c) { return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }

  function luminance(c) {
    if (!c) return 0;
    return 0.2126 * linear(c.r) + 0.7152 * linear(c.g) + 0.0722 * linear(c.b);
  }

  function contrast(a, b) {
    const l1 = luminance(a), l2 = luminance(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }

  function chroma(c) {
    if (!c) return 0;
    return Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b);
  }

  function mix(a, b, t) {
    return { r: a.r + (b.r - a.r) * t, g: a.g + (b.g - a.g) * t, b: a.b + (b.b - a.b) * t, a: 1 };
  }

  function cssColor(c) {
    const r = Math.round(clamp01(c.r) * 255), g = Math.round(clamp01(c.g) * 255), b = Math.round(clamp01(c.b) * 255);
    const a = Math.round(clamp01(alphaOf(c)) * 1000) / 1000;
    return a >= 0.999 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${a})`;
  }

  function sameColor(a, b, tolerance) {
    const t = tolerance == null ? 0.5 / 255 : tolerance;
    return Math.abs(a.r - b.r) <= t && Math.abs(a.g - b.g) <= t && Math.abs(a.b - b.b) <= t && Math.abs(alphaOf(a) - alphaOf(b)) <= 0.002;
  }

  // Move a foreground toward white/black until it reaches the contrast target.
  function ensureContrast(fg, bg, target) {
    if (contrast(fg, bg) >= target) return fg;
    const towardWhite = contrast(WHITE, bg) >= contrast(BLACK, bg);
    const anchor = towardWhite ? WHITE : BLACK;
    if (contrast(anchor, bg) < target) return anchor;
    let lo = 0, hi = 1;
    for (let i = 0; i < 14; i++) {
      const mid = (lo + hi) / 2;
      if (contrast(mix(fg, anchor, mid), bg) >= target) hi = mid; else lo = mid;
    }
    return mix(fg, anchor, hi);
  }

  // ---------------------------------------------------------------------------
  // Static override stylesheet. Every rule has two dummy :not(#id) guards for
  // specificity and !important; arbitrary values live in --pb-* properties.
  // ---------------------------------------------------------------------------
  const SPEC = ':not(#__pb_spec_a__):not(#__pb_spec_b__)';
  function sel(attr) { return SPEC + '[' + PREFIX + attr + ']'; }
  function prefixed(prop, value) { return prop + ':' + value + ' !important;'; }

  function buildBaseCss() {
    const r = [];
    r.push('html[' + PREFIX + 'boot]{background-color:var(--pb-palette-bg,#000000) !important;}');
    r.push(sel('bg="black"') + '{background-color:var(--pb-palette-bg,#000000) !important;}');
    r.push(sel('bg="surface"') + '{background-color:var(--pb-palette-surface,var(--pb-palette-bg,#000000)) !important;}');
    r.push(sel('bg="custom"') + '{background-color:var(--pb-bg) !important;}');
    r.push(sel('bg="muted"') + '{background-color:var(--pb-palette-border,' + MUTED_BORDER + ') !important;}');
    r.push(sel('bgi="none"') + '{background-image:none !important;}');
    r.push(sel('bgi="custom"') + '{background-image:var(--pb-bgi) !important;}');
    const FG_VARS = [['light', 'fg', '#f2f2f2'], ['soft', 'fg-soft', '#d9d9d9'], ['muted', 'fg2', '#b0b0b0'], ['dim', 'fg-dim', '#969696']];
    for (const [cat, varName, fallback] of FG_VARS) {
      r.push(sel('fg="' + cat + '"') + '{color:var(--pb-palette-' + varName + ',' + fallback + ') !important;}');
      r.push(sel('fill="' + cat + '"') + '{-webkit-text-fill-color:var(--pb-palette-' + varName + ',' + fallback + ') !important;}');
    }
    r.push(sel('fg="custom"') + '{color:var(--pb-fg) !important;}');
    r.push(sel('fill="custom"') + '{-webkit-text-fill-color:var(--pb-fg) !important;}');
    r.push(sel('shadow="none"') + '{box-shadow:none !important;}');
    r.push(sel('tshadow="none"') + '{text-shadow:none !important;}');
    r.push(sel('bimage="none"') + '{border-image-source:none !important;}');
    const sides = [['bt', 'border-top-color', '--pb-bt'], ['br', 'border-right-color', '--pb-br'],
      ['bb', 'border-bottom-color', '--pb-bb'], ['bl', 'border-left-color', '--pb-bl']];
    for (const [key, prop, v] of sides) {
      r.push(sel(key + '="black"') + '{' + prefixed(prop, '#000000') + '}');
      r.push(sel(key + '="muted"') + '{' + prefixed(prop, 'var(--pb-palette-border,' + MUTED_BORDER + ')') + '}');
      r.push(sel(key + '="custom"') + '{' + prefixed(prop, 'var(' + v + ')') + '}');
    }
    for (const [key, prop] of [['outline', 'outline-color'], ['caret', 'caret-color'], ['deco', 'text-decoration-color'], ['accent', 'accent-color'], ['colrule', 'column-rule-color']]) {
      const lightVar = key === 'outline' || key === 'accent' ? 'var(--pb-palette-accent,#0d6efd)' : 'var(--pb-palette-fg,#f2f2f2)';
      r.push(sel(key + '="light"') + '{' + prefixed(prop, lightVar) + '}');
      r.push(sel(key + '="custom"') + '{' + prefixed(prop, 'var(--pb-' + key + ')') + '}');
    }
    r.push(sel('notrans') + '{transition:none !important;}');
    for (const pseudo of ['before', 'after']) {
      const p = '::' + pseudo;
      const a = pseudo + '-';
      r.push(sel(a + 'bg="black"') + p + '{background-color:var(--pb-palette-bg,#000000) !important;}');
      r.push(sel(a + 'bg="surface"') + p + '{background-color:var(--pb-palette-surface,var(--pb-palette-bg,#000000)) !important;}');
      r.push(sel(a + 'bg="custom"') + p + '{background-color:var(--pb-' + a + 'bg) !important;}');
      r.push(sel(a + 'bgi="none"') + p + '{background-image:none !important;}');
      r.push(sel(a + 'bgi="custom"') + p + '{background-image:var(--pb-' + a + 'bgi) !important;}');
      for (const [cat, varName, fallback] of FG_VARS) {
        const value = 'var(--pb-palette-' + varName + ',' + fallback + ')';
        r.push(sel(a + 'fg="' + cat + '"') + p + '{color:' + value + ' !important;}');
        r.push(sel(a + 'fill="' + cat + '"') + p + '{-webkit-text-fill-color:' + value + ' !important;}');
      }
      r.push(sel(a + 'fg="custom"') + p + '{color:var(--pb-' + a + 'fg) !important;}');
      r.push(sel(a + 'fill="custom"') + p + '{-webkit-text-fill-color:var(--pb-' + a + 'fg) !important;}');
      r.push(sel(a + 'shadow="none"') + p + '{box-shadow:none !important;}');
      r.push(sel(a + 'tshadow="none"') + p + '{text-shadow:none !important;}');
      r.push(sel(a + 'bimage="none"') + p + '{border-image-source:none !important;}');
      for (const [key, prop] of [['bt', 'border-top-color'], ['br', 'border-right-color'], ['bb', 'border-bottom-color'], ['bl', 'border-left-color'], ['outline', 'outline-color'], ['deco', 'text-decoration-color']]) {
        r.push(sel(a + key + '="black"') + p + '{' + prefixed(prop, '#000000') + '}');
        const lightValue = key === 'outline' ? 'var(--pb-palette-accent,#0d6efd)' : 'var(--pb-palette-fg,#f2f2f2)';
        r.push(sel(a + key + '="light"') + p + '{' + prefixed(prop, lightValue) + '}');
        r.push(sel(a + key + '="muted"') + p + '{' + prefixed(prop, 'var(--pb-palette-border,' + MUTED_BORDER + ')') + '}');
        r.push(sel(a + key + '="custom"') + p + '{' + prefixed(prop, 'var(--pb-' + a + key + ')') + '}');
      }
    }
    r.push('html[data-pb-theme="light"],html[data-pb-theme="blackout"]{background-color:var(--pb-palette-bg,#000000) !important;color-scheme:dark !important;scrollbar-color:var(--pb-palette-border,rgba(255,255,255,0.38)) var(--pb-palette-bg,#000000);}');
    // YouTube player progress bar (played portion, hover preview, scrubber dot).
    // ytp-* classes are specific to YouTube's player; kept independent of the
    // blackout policy so the bar stays a readable reddish gray in every mode.
    const YT_SPEC = SPEC + ':not(#__pb_yt_a__):not(#__pb_yt_b__)';
    r.push(YT_SPEC + ' .ytp-play-progress,' + YT_SPEC + ' .ytp-chapter-hover-progress,' +
      YT_SPEC + ' .ytp-scrubber-button{background-color:#997570 !important;background-image:none !important;}');
    return r.join('\n');
  }

  // Shared by the document and every open shadow root only while a light-like
  // theme is active, so native dark pages keep their own placeholder colors.
  // Exceptions and our own fallback styles are excluded so they stay untouched.
  const EXCEPTION_TOKENS = ['[data-pure-black]:not([data-pure-black="on"])', '[data-pb-ignore]', '[data-pb-own]'];
  const NOT_EXCEPTION = EXCEPTION_TOKENS.concat(EXCEPTION_TOKENS.map(t => t + ' *')).join(', ');
  const ROOT_LIGHT_CSS = [
    ':not(' + NOT_EXCEPTION + ')::selection{background-color:rgba(255,255,255,0.24) !important;}',
    'input:not(' + NOT_EXCEPTION + ')::placeholder,textarea:not(' + NOT_EXCEPTION + ')::placeholder{color:rgba(255,255,255,0.55) !important;-webkit-text-fill-color:rgba(255,255,255,0.55) !important;opacity:1 !important;}'
  ].join('\n');

  const BASE_CSS = buildBaseCss();

  const PSEUDO_KEYS = ['bg', 'bgi', 'fg', 'fill', 'shadow', 'tshadow', 'bimage', 'bt', 'br', 'bb', 'bl', 'outline', 'deco'];
  const HOST_ATTRS = ['bg', 'bgi', 'fg', 'fill', 'shadow', 'tshadow', 'bimage', 'bt', 'br', 'bb', 'bl', 'outline', 'caret', 'deco', 'accent', 'colrule', 'notrans', 'theme', 'boot'];
  for (const p of ['before', 'after']) for (const k of PSEUDO_KEYS) HOST_ATTRS.push(p + '-' + k);

  function attrName(key) { return PREFIX + key; }

  // Parse an inline style string into property -> value using two scratch nodes.
  let scratchA = null, scratchB = null;
  function readStyleMap(text, which) {
    let node = which === 0 ? scratchA : scratchB;
    if (!node) {
      node = document.createElement('div');
      if (which === 0) scratchA = node; else scratchB = node;
    }
    node.style.cssText = text || '';
    const out = Object.create(null);
    for (let i = 0; i < node.style.length; i++) {
      const prop = node.style[i];
      if (prop.startsWith('--pb-')) continue;
      out[prop] = node.style.getPropertyValue(prop) + '|' + node.style.getPropertyPriority(prop);
    }
    return out;
  }

  function styleMutationRelevant(oldText, newText) {
    const a = readStyleMap(oldText, 0), b = readStyleMap(newText, 1);
    const names = new Set(Object.keys(a).concat(Object.keys(b)));
    for (const prop of names) {
      if (a[prop] === b[prop]) continue;
      if (prop === 'display' || prop === 'visibility') return true;
      if (isColorProperty(prop)) return true;
      if (prop.startsWith('--')) return true;
    }
    return false;
  }

  const COLOR_PROP_RE = /^(?:color|background|border|outline|box-shadow|text-shadow|text-decoration|text-emphasis|-webkit-text-(?:fill|stroke)|caret-color|accent-color|column-rule|scrollbar-color|fill|stroke|flood-color|lighting-color|stop-color)/;
  function isColorProperty(prop) {
    return COLOR_PROP_RE.test(prop) || /-(?:color|background|shadow)$/.test(prop);
  }

  // ---------------------------------------------------------------------------
  // Stylesheet attachment (constructable sheets with a <style> fallback)
  // ---------------------------------------------------------------------------
  const supportsConstructed = (() => {
    try {
      if (typeof CSSStyleSheet !== 'function' || !('replaceSync' in CSSStyleSheet.prototype)) return false;
      if (!('adoptedStyleSheets' in Document.prototype)) return false;
      if (typeof ShadowRoot === 'function' && !('adoptedStyleSheets' in ShadowRoot.prototype)) return false;
      const probe = new CSSStyleSheet();
      probe.replaceSync(':root{}');
      return true;
    } catch (_) { return false; }
  })();

  let baseSheet = null, lightSheet = null;
  if (supportsConstructed) {
    try {
      baseSheet = new CSSStyleSheet();
      baseSheet.replaceSync(BASE_CSS);
      lightSheet = new CSSStyleSheet();
      lightSheet.replaceSync(ROOT_LIGHT_CSS);
    } catch (_) { baseSheet = lightSheet = null; }
  }
  const useConstructed = !!(baseSheet && lightSheet);
  const rootRecords = new Map();

  function recordDocument(record) { return record.doc || (record.isDoc ? record.root : null) || document; }

  function appendDomStyle(parent, text, marker, doc) {
    const style = (doc || parent.ownerDocument || document).createElement('style');
    style.setAttribute(PREFIX + 'own', marker);
    style.textContent = text;
    parent.appendChild(style);
    return style;
  }

  function attachBaseStyle(record) {
    if (record.baseMode) return;
    if (useConstructed) {
      try {
        const root = record.root;
        const current = root.adoptedStyleSheets || [];
        if (!current.includes(baseSheet)) root.adoptedStyleSheets = current.concat(baseSheet);
        record.baseMode = 'adopted';
        return;
      } catch (_) { /* fall through to DOM style */ }
    }
    const doc = recordDocument(record);
    const parent = record.isDoc ? (doc.head || doc.documentElement) : record.root;
    if (!parent) return;
    if (record.isDoc && !doc.head) return; // wait for <head>; never inject early siblings into <html>
    record.baseEl = appendDomStyle(parent, BASE_CSS, 'base', doc);
    record.baseMode = 'dom';
  }

  function attachLightStyle(record) {
    if (record.lightAttached) return;
    if (useConstructed) {
      try {
        const root = record.root, current = root.adoptedStyleSheets || [];
        if (!current.includes(lightSheet)) root.adoptedStyleSheets = current.concat(lightSheet);
        record.lightAttached = 'adopted';
        return;
      } catch (_) { /* fallback */ }
    }
    const doc = recordDocument(record);
    const parent = record.isDoc ? doc.head : record.root;
    if (!parent) return;
    if (record.isDoc && !doc.head) return;
    record.lightEl = appendDomStyle(parent, ROOT_LIGHT_CSS, 'light', doc);
    record.lightAttached = 'dom';
  }

  function detachLightStyle(record) {
    if (!record.lightAttached) return;
    if (record.lightAttached === 'adopted') {
      try {
        const root = record.root;
        root.adoptedStyleSheets = (root.adoptedStyleSheets || []).filter(s => s !== lightSheet);
      } catch (_) { /* ignore */ }
    } else if (record.lightEl) {
      try { record.lightEl.remove(); } catch (_) { /* ignore */ }
    }
    record.lightEl = null;
    record.lightAttached = null;
  }

  function syncLightStyles(active) {
    for (const record of rootRecords.values()) {
      if (!record.observed) continue;
      if (active) attachLightStyle(record); else detachLightStyle(record);
    }
  }

  // If a site overwrites adoptedStyleSheets or deletes fallback styles, restore.
  function ensureStyles() {
    for (const record of rootRecords.values()) {
      if (!record.observed) continue;
      if (useConstructed) {
        try {
          const root = record.root, current = root.adoptedStyleSheets || [];
          const want = [baseSheet].concat(themeKind() === 'nativeDark' ? [] : [lightSheet]);
          const missing = want.filter(s => !current.includes(s));
          const extra = themeKind() === 'nativeDark' && current.includes(lightSheet) ? [lightSheet] : [];
          if (missing.length || extra.length) {
            root.adoptedStyleSheets = current.filter(s => !extra.includes(s)).concat(missing);
          }
        } catch (_) { /* ignore */ }
      } else {
        const doc = recordDocument(record);
        const parent = record.isDoc ? doc.head : record.root;
        if (parent && (!record.baseEl || !record.baseEl.isConnected)) {
          record.baseMode = null; record.baseEl = null; attachBaseStyle(record);
        }
        if (themeKind() !== 'nativeDark' && parent && (!record.lightEl || !record.lightEl.isConnected)) {
          record.lightAttached = null; record.lightEl = null; attachLightStyle(record);
        }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Element classification
  // ---------------------------------------------------------------------------
  const NEVER_TRAVERSE = new Set(['SCRIPT', 'STYLE', 'LINK', 'META', 'TITLE', 'BASE', 'NOSCRIPT', 'TEMPLATE',
    'IMG', 'PICTURE', 'VIDEO', 'AUDIO', 'CANVAS', 'SVG', 'IFRAME', 'FRAME', 'FRAMESET', 'OBJECT', 'EMBED', 'MATH',
    'OPTION', 'OPTGROUP', 'DATALIST', 'SOURCE', 'TRACK', 'MAP', 'AREA', 'PROGRESS', 'METER', 'HEAD']);
  const STRUCTURAL_TAGS = new Set(['HTML', 'BODY', 'MAIN', 'HEADER', 'FOOTER', 'NAV', 'SECTION', 'ARTICLE', 'ASIDE', 'FORM',
    'FIELDSET', 'DIALOG', 'TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TR', 'TD', 'TH', 'UL', 'OL', 'LI', 'DL', 'DT', 'DD', 'FIGURE']);
  const INTERACTIVE_ROLES = new Set(['button', 'link', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'switch', 'checkbox', 'radio', 'slider', 'spinbutton', 'combobox', 'textbox', 'searchbox']);
  const CONTROL_SKIN_RE = /^(?:.*[-_])?(switch|toggle|slider|knob|thumb|checkbox|radio|stepper|rating|swatch|segmented|control)(?:[-_].*)?$/i;
  const ACCENT_CLASS_RE = /^(?:.*[-_])?(badge|tag|chip|pill|token|counter|status|dot|indicator|avatar|icon|marker|highlight)(?:[-_].*)?$/i;
  const STRUCTURAL_CLASS_RE = /^(?:.*[-_])?(hero|banner|jumbotron|section|page|wrapper|container|layout|card|modal|dialog|navbar|nav|header|footer|sidebar|drawer|overlay|backdrop|menu|dropdown|popover|toast|alert|panel|well|callout|tile|table|grid|main|content|article|widget|shell|canvas)(?:[-_].*)?$/i;

  function hasClassMatching(el, re) {
    const list = el.classList;
    if (!list) return false;
    for (let i = 0; i < list.length; i++) if (re.test(list[i])) return true;
    return false;
  }

  function isDirectInteractive(el, tag, style) {
    if (tag === 'BUTTON' || tag === 'SELECT' || tag === 'TEXTAREA' || tag === 'SUMMARY') return true;
    if (tag === 'INPUT') return (el.getAttribute('type') || '').toLowerCase() !== 'hidden';
    if (tag === 'A') return el.hasAttribute('href');
    if (tag === 'LABEL') {
      if (el.control) return true;
      try { if (el.querySelector('input,select,textarea,button')) return true; } catch (_) { /* ignore */ }
    }
    if (el.isContentEditable) return true;
    const role = (el.getAttribute('role') || '').toLowerCase();
    if (INTERACTIVE_ROLES.has(role)) return true;
    const ti = el.getAttribute('tabindex');
    if (ti !== null && Number(ti) >= 0 && style.cursor === 'pointer') return true;
    return false;
  }

  function isControlLike(el, tag, interactive) {
    if (interactive) return true;
    const role = (el.getAttribute('role') || '').toLowerCase();
    if (INTERACTIVE_ROLES.has(role)) return true;
    if (tag === 'LABEL') {
      if (el.control) return true;
      try { if (el.querySelector('input,select,textarea,button')) return true; } catch (_) { /* ignore */ }
    }
    const type = (el.getAttribute('type') || '').toLowerCase();
    if (tag === 'INPUT' && (type === 'checkbox' || type === 'radio')) return true;
    return hasClassMatching(el, CONTROL_SKIN_RE);
  }

  function isStructural(el, tag, interactive) {
    if (tag === 'HTML' || tag === 'BODY') return true;
    if (interactive && (tag === 'A' || tag === 'BUTTON' || tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || tag === 'SUMMARY')) return false;
    if (STRUCTURAL_TAGS.has(tag)) return true;
    return hasClassMatching(el, STRUCTURAL_CLASS_RE);
  }

  // ---------------------------------------------------------------------------
  // Palette application (CSS variables are inherited by open shadow roots)
  // ---------------------------------------------------------------------------
  let paletteBgColor = parseColor(activePalette.bg) || BLACK;
  let paletteSurfaceColor = parseColor(activePalette.surface) || paletteBgColor;
  let ROOT_CTX = { bg: paletteBgColor, onMedia: false, gradientText: false };

  function paletteVariables(palette) {
    return {
      '--pb-palette-bg': palette.bg, '--pb-palette-surface': palette.surface, '--pb-palette-fg': palette.text,
      '--pb-palette-fg-soft': palette.soft, '--pb-palette-fg2': palette.secondaryText,
      '--pb-palette-fg-dim': palette.dim, '--pb-palette-border': palette.border, '--pb-palette-accent': palette.accent
    };
  }
  const PALETTE_VAR_NAMES = ['--pb-palette-bg', '--pb-palette-surface', '--pb-palette-fg', '--pb-palette-fg-soft', '--pb-palette-fg2', '--pb-palette-fg-dim', '--pb-palette-border', '--pb-palette-accent'];
  function applyPaletteVariablesTo(docEl, palette, includeNonPalette) {
    if (!docEl || !docEl.style) return;
    const vars = paletteVariables(palette);
    for (const name in vars) { try { docEl.style.setProperty(name, vars[name], 'important'); } catch (_) { /* ignore */ } }
  }
  function clearPaletteVariablesFrom(docEl) {
    if (!docEl || !docEl.style) return;
    for (const name of PALETTE_VAR_NAMES) { try { docEl.style.removeProperty(name); } catch (_) { /* ignore */ } }
  }
  function ensurePaletteVars() {
    applyPaletteVariablesTo(document.documentElement, activePalette, true);
    for (const record of rootRecords.values()) {
      if (record.isDoc && record.doc && record.doc !== document) applyPaletteVariablesTo(record.doc.documentElement, activePalette, true);
    }
  }
  function setActivePalette(palette) {
    activePalette = palette;
    paletteBgColor = parseColor(palette.bg) || BLACK;
    paletteSurfaceColor = parseColor(palette.surface) || paletteBgColor;
    ROOT_CTX = { bg: paletteBgColor, onMedia: false, gradientText: false };
  }
  function colorForCategory(category) {
    return category === 'surface' ? paletteSurfaceColor : paletteBgColor;
  }

  // ---------------------------------------------------------------------------
  // Theme detection and policy
  // ---------------------------------------------------------------------------
  let policy = { kind: 'light', themeAttr: 'light', version: 0 };
  let lastNativeTheme = 'light';
  function themeKind() { return policy.kind; }
  function lightLike() { return policy.kind !== 'nativeDark'; }
  function darkAttrOf(el) {
    if (!el) return '';
    const parts = [el.className && typeof el.className === 'string' ? el.className : ''];
    for (const name of ['data-theme', 'data-mode', 'data-color-mode', 'data-bs-theme', 'data-appearance', 'data-scheme', 'data-dark-mode', 'theme', 'color-scheme']) {
      const v = el.getAttribute(name);
      if (v) parts.push(name + '-' + v);
    }
    return parts.join(' ');
  }

  function detectNativeTheme() {
    const html = document.documentElement;
    if (!html) return 'light';
    const hs = getComputedStyle(html);
    const body = document.body;
    const bs = body ? getComputedStyle(body) : null;
    const hBg = parseColor(hs.backgroundColor) || { r: 0, g: 0, b: 0, a: 0 };
    const bBg = bs ? (parseColor(bs.backgroundColor) || { r: 0, g: 0, b: 0, a: 0 }) : { r: 0, g: 0, b: 0, a: 0 };
    const isDark = c => alphaOf(c) >= 0.5 && luminance(c) < 0.17;
    const isLight = c => alphaOf(c) >= 0.5 && luminance(c) > 0.55;
    let score = 0;
    if (isDark(hBg)) score += 1; else if (isLight(hBg)) score -= 0.75;
    if (bs) { if (isDark(bBg)) score += 2.5; else if (isLight(bBg)) score -= 4; }
    const scheme = ((hs.colorScheme || '') + ' ' + (bs ? bs.colorScheme || '' : '')).toLowerCase();
    const schemeDark = /\bdark\b/.test(scheme), schemeLight = /\blight\b/.test(scheme);
    if (schemeDark) score += 1.5;
    if (schemeLight && !schemeDark) score -= 1.5;
    const attrs = darkAttrOf(html) + ' ' + darkAttrOf(body);
    const attrDark = /(?:^|[\s_-])(dark|darkmode|night|black)(?:$|[\s_-])/i.test(attrs);
    if (attrDark) score += 1.25;
    else if (/(?:^|[\s_-])(light|lightmode|day)(?:$|[\s_-])/i.test(attrs)) score -= 1.5;
    try {
      const metas = document.querySelectorAll('meta[name]');
      for (let i = 0; i < metas.length; i++) {
        const m = metas[i], name = (m.getAttribute('name') || '').toLowerCase(), content = (m.getAttribute('content') || '').trim();
        if (name === 'color-scheme') {
          if (/\bdark\b/i.test(content)) score += 0.75;
          else if (/\blight\b/i.test(content)) score -= 0.5;
        } else if (name === 'theme-color') {
          const c = parseColor(content);
          if (c && alphaOf(c) > 0.5) { if (luminance(c) < 0.17) score += 0.75; else if (luminance(c) > 0.55) score -= 0.5; }
        }
      }
    } catch (_) { /* ignore */ }
    const text = bs ? parseColor(bs.color) : null;
    const textLight = !!text && alphaOf(text) > 0.5 && luminance(text) > 0.5;
    if (textLight && bs && bs.color && (isDark(bBg) || (alphaOf(bBg) < 0.5 && schemeDark))) score += 1;
    if (bs && alphaOf(bBg) < 0.5 && alphaOf(hBg) < 0.5) score += schemeDark ? 1 : -1;
    return score >= 2.5 ? 'nativeDark' : 'light';
  }

  function computePolicy() {
    const native = detectNativeTheme();
    lastNativeTheme = native;
    const kind = config.mode === 'blackout' ? 'blackout' : (config.mode === 'auto' && native === 'nativeDark' ? 'nativeDark' : 'light');
    return { kind, themeAttr: kind === 'nativeDark' ? 'dark' : kind === 'blackout' ? 'blackout' : 'light', version: policy.version + 1 };
  }

  // ---------------------------------------------------------------------------
  // Element state, flag commits, releases and context lookup
  // ---------------------------------------------------------------------------
  const states = new WeakMap();
  const processed = new Set();
  const ROOT_CTX_LEGACY_UNUSED = null;
  const pendingNoTrans = new Set();
  let noTransTimer = 0;

  function getState(el) {
    let st = states.get(el);
    if (!st) {
      st = {
        attrs: Object.create(null), custom: Object.create(null), customOriginal: Object.create(null),
        lastStyle: el.getAttribute('style'), ctxValid: false, childCtx: null, version: -1,
        accentBg: false, mediaBg: false, sizeSignature: '', observedSize: false
      };
      states.set(el, st);
    }
    return st;
  }

  function cleanupPendingNoTrans() {
    for (const n of pendingNoTrans) {
      try { if (n) n.removeAttribute(attrName('notrans')); } catch (_) { /* ignore */ }
    }
    pendingNoTrans.clear();
  }

  function scheduleNoTransCleanup(el) {
    pendingNoTrans.add(el);
    if (noTransTimer) return;
    noTransTimer = setTimeout(() => {
      noTransTimer = 0;
      cleanupPendingNoTrans();
    }, 60);
  }

  function beginNoTrans(el) {
    if (!el.hasAttribute(attrName('notrans'))) el.setAttribute(attrName('notrans'), '');
    scheduleNoTransCleanup(el);
  }

  function stopObservingSize(el, st) {
    if (st.observedSize && sizeObserver) {
      try { sizeObserver.unobserve(el); } catch (_) { /* ignore */ }
    }
    st.observedSize = false;
  }

  // ---------------------------------------------------------------------------
  // Traversal context: effective background behind an element and whether it
  // sits on a large CSS background image (where text colors must stay untouched).
  // ---------------------------------------------------------------------------
  function composedParent(el) {
    if (el.parentElement) return el.parentElement;
    const p = el.parentNode;
    return p && p.host ? p.host : null;
  }

  function docOf(node) {
    if (!node) return document;
    if (node.nodeType === 9) return node;
    return node.ownerDocument || document;
  }
  function viewOf(node) {
    const doc = docOf(node);
    try { if (doc.defaultView) return doc.defaultView; } catch (_) { /* ignore */ }
    return pageWindow;
  }
  function computedStyleOf(el, pseudo) {
    try { return viewOf(el).getComputedStyle(el, pseudo || null); }
    catch (_) { try { return getComputedStyle(el, pseudo || null); } catch (__) { return null; } }
  }

  function releaseSubtree(rootEl) {
    const stack = [rootEl];
    while (stack.length) {
      const n = stack.pop();
      if (!n || n.nodeType !== 1) continue;
      if (states.has(n)) releaseElement(n);
      const children = n.children;
      for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
      if (n.shadowRoot) {
        const sc = n.shadowRoot.children;
        for (let i = sc.length - 1; i >= 0; i--) stack.push(sc[i]);
      }
    }
  }

  function splitCssLayers(str) {
    if (!str || str === 'none') return [];
    const out = [];
    let depth = 0, quote = '', start = 0;
    for (let i = 0; i < str.length; i++) {
      const c = str[i];
      if (quote) { if (c === '\\') i++; else if (c === quote) quote = ''; continue; }
      if (c === '"' || c === "'") { quote = c; continue; }
      if (c === '(') depth++;
      else if (c === ')') depth--;
      else if (c === ',' && depth === 0) { out.push(str.slice(start, i).trim()); start = i + 1; }
    }
    const last = str.slice(start).trim();
    if (last) out.push(last);
    return out;
  }

  function hasUrlBackground(bgImage) {
    return typeof bgImage === 'string' && /(?:^|[\s,])(?:url|image-set|-webkit-image-set|cross-fade)\(/i.test(bgImage);
  }

  function hasGradient(bgImage) {
    return typeof bgImage === 'string' && /(?:repeating-)?(?:linear|radial|conic)-gradient\(/i.test(bgImage);
  }

  function isLargeMediaSurface(el, style, rect) {
    if (!hasUrlBackground(style.backgroundImage)) return false;
    const r = rect || el.getBoundingClientRect();
    const size = (style.backgroundSize || '').toLowerCase();
    return r.width * r.height >= 20000 || /\b(cover|contain)\b/.test(size);
  }

  function approxContext(el, ctx) {
    const st = states.get(el);
    if (st) {
      if (st.attrs.bg === 'black' || st.attrs.bg === 'surface') return { bg: colorForCategory(st.attrs.bg), onMedia: false, gradientText: false };
      if (st.attrs.bg === 'custom') {
        const c = parseColor(st.custom['--pb-bg']) || BLACK;
        return { bg: composite(c, ctx.bg), onMedia: ctx.onMedia && alphaOf(c) < 0.95, gradientText: false };
      }
      if (st.attrs.bg === 'muted') {
        const border = parseColor(activePalette.border) || { r: 1, g: 1, b: 1, a: 0.16 };
        return { bg: composite(border, ctx.bg), onMedia: ctx.onMedia, gradientText: false };
      }
    }
    let cs;
    try { cs = computedStyleOf(el); } catch (_) { return ctx; }
    if (!cs) return ctx;
    const bg = parseColor(cs.backgroundColor) || { r: 0, g: 0, b: 0, a: 0 };
    if (hasUrlBackground(cs.backgroundImage) && isLargeMediaSurface(el, cs, null)) return { bg: ctx.bg, onMedia: true, gradientText: false };
    return { bg: composite(bg, ctx.bg), onMedia: ctx.onMedia && alphaOf(bg) < 0.95, gradientText: false };
  }

  function getAncestorContext(el) {
    let parent = composedParent(el);
    if (!parent) return ROOT_CTX;
    const chain = [];
    let ctx = null;
    while (parent) {
      const st = states.get(parent);
      if (st && st.ctxValid && st.childCtx && st.version === policy.version) { ctx = st.childCtx; break; }
      chain.push(parent);
      parent = composedParent(parent);
    }
    if (!ctx) ctx = ROOT_CTX;
    for (let i = chain.length - 1; i >= 0; i--) ctx = approxContext(chain[i], ctx);
    return ctx;
  }

  // Use the cached child context of a parent when possible, otherwise walk up.
  function contextForElement(el) {
    const parent = composedParent(el);
    if (!parent) return ROOT_CTX;
    const st = states.get(parent);
    if (st && st.ctxValid && st.childCtx && st.version === policy.version) return st.childCtx;
    return getAncestorContext(el);
  }

  function isProtectedElement(el) {
    return el.hasAttribute('data-pure-black') && el.getAttribute('data-pure-black') !== 'on' ||
      el.hasAttribute(PREFIX + 'ignore') || el.hasAttribute(PREFIX + 'own') || ExclusionManager.matches(el);
  }

  // ---------------------------------------------------------------------------
  // Color policy helpers
  // ---------------------------------------------------------------------------
  const TRANSPARENT = { r: 0, g: 0, b: 0, a: 0 };
  const GRADIENT_COLOR_RE = /(?:rgba?|hsla?|hwb|oklch|oklab|lab|lch|color)\([^)]*\)|#[0-9a-fA-F]{3,8}\b/g;

  function gradientColors(bgImage) {
    if (!hasGradient(bgImage)) return [];
    const out = [], m = String(bgImage).match(GRADIENT_COLOR_RE) || [];
    for (const token of m) { const c = parseColor(token); if (c) out.push(c); }
    return out;
  }

  function isDarkGradient(bgImage) {
    const colors = gradientColors(bgImage);
    if (!colors.length) return false;
    return colors.every(c => luminance(c) <= 0.18);
  }

  function gradientAnchor(bgImage) {
    const colors = gradientColors(bgImage);
    if (!colors.length) return null;
    let best = colors[0], bestC = -1;
    for (const c of colors) {
      const cr = contrast(c, BLACK);
      if (cr > bestC) { bestC = cr; best = c; }
    }
    return best;
  }

  function directTextLength(el) {
    let n = 0;
    const nodes = el.childNodes;
    for (let i = 0; i < nodes.length; i++) {
      if (nodes[i].nodeType === 3) n += nodes[i].nodeValue.replace(/\s+/g, ' ').trim().length;
      if (n > 120) return n;
    }
    return n;
  }

  function canPreserveAccentBg(el, tag, style, rect, bg, parentBg, interactive, accentLike, structural, viewportArea) {
    if (alphaOf(bg) < 0.75) return false;
    const eff = composite(bg, parentBg);
    if (chroma(eff) < 0.18) return false;
    const area = Math.max(0, rect.width) * Math.max(0, rect.height);
    if (tag === 'MARK') return true;
    const fg = parseColor(style.webkitTextFillColor) || parseColor(style.color);
    const textCr = fg ? contrast(composite(fg, eff), eff) : 1;
    if (interactive) {
      if (area > 160000) return false;
      return textCr >= 2 || directTextLength(el) === 0;
    }
    if (!accentLike || structural) return false;
    if (area <= 0 || area > 32000 || area > viewportArea * 0.035) return false;
    if (directTextLength(el) > 120) return false;
    return textCr >= 2.2;
  }

  function neutralBandFor(lum) {
    if (lum <= 0.035) return 'light';
    if (lum <= 0.09) return 'soft';
    if (lum <= 0.135) return 'muted';
    return 'dim';
  }

  function paletteNeutralColor(cat) {
    if (cat === 'light') return parseColor(activePalette.text);
    if (cat === 'soft') return parseColor(activePalette.soft);
    if (cat === 'muted') return parseColor(activePalette.secondaryText);
    if (cat === 'dim') return parseColor(activePalette.dim);
    return null;
  }

  // Returns null when the original color is already readable; otherwise a
  // category + optional concrete color preserving hue where possible.
  function planForeground(color, bg, allowBand) {
    if (!color || alphaOf(color) <= 0.01) return null;
    const eff = composite(color, bg);
    const target = luminance(bg) < 0.03 ? 4.5 : 3.0; // preserve designer accents on colored controls
    if (contrast(eff, bg) >= target) return null;
    const colored = chroma(eff) >= 0.085;
    if (!colored && allowBand) {
      const cat = neutralBandFor(luminance(eff));
      const paletteColor = paletteNeutralColor(cat);
      // Prefer the configured palette tier whenever it remains readable on the
      // active surface (important for custom palettes with lighter surfaces).
      if (paletteColor && contrast(paletteColor, bg) >= target) return { cat };
      if (!activePalette.custom && luminance(bg) < 0.025) return { cat };
    }
    return { cat: 'custom', value: cssColor(ensureContrast(eff, bg, target + 0.08)) };
  }

  function putForeground(attrs, custom, prefix, plan) {
    if (!plan) return;
    attrs[prefix + 'fg'] = plan.cat;
    if (plan.cat === 'custom') custom['--pb-' + prefix + 'fg'] = plan.value;
  }

  // border side category: null (keep), "muted", "black" or "custom".
  function planBorderSide(color, bg, width, borderStyle, flags) {
    if (!color || width <= 0 || !borderStyle || borderStyle === 'none' || borderStyle === 'hidden' || alphaOf(color) <= 0.02) return null;
    if (flags.nativeKeep) return null;
    const eff = composite(color, bg);
    const cr = contrast(eff, bg);
    const colored = chroma(eff) >= 0.14 && alphaOf(color) >= 0.35;
    if (flags.hr) return colored && width <= 3 && cr >= 1.8 ? null : 'muted';
    if (flags.interactive) return colored && cr >= 1.35 ? null : 'muted';
    if (flags.pseudo) {
      if (colored && width <= 1.5 && cr >= 2.2) return null;
      return width >= 2 ? 'black' : 'muted';
    }
    if (colored && width <= 3 && cr >= 1.8 && alphaOf(color) >= 0.5) return null;
    if (width >= 4) return 'black';
    return 'muted';
  }

  function putBorder(attrs, custom, prefix, sideKey, propSuffix, category, value) {
    if (!category) return;
    attrs[prefix + sideKey] = category;
    if (category === 'custom' && value) custom['--pb-' + prefix + sideKey] = value;
  }

  function planReadableColor(color, bg, target) {
    if (!color || alphaOf(color) <= 0.02) return null;
    const eff = composite(color, bg);
    if (contrast(eff, bg) >= target) return null;
    if (chroma(eff) < 0.085) return { cat: 'light' };
    return { cat: 'custom', value: cssColor(ensureContrast(eff, bg, target + 0.08)) };
  }

  function putCategory(attrs, custom, key, plan) {
    if (!plan) return;
    attrs[key] = plan.cat;
    if (plan.cat === 'custom') custom['--pb-' + key] = plan.value;
  }

  function px(value) { const n = parseFloat(value); return Number.isFinite(n) ? n : 0; }
  function bgColorOf(style) { return parseColor(style.backgroundColor) || TRANSPARENT; }
  function textFillOf(style) { return parseColor(style.webkitTextFillColor) || parseColor(style.color) || TRANSPARENT; }
  function isTextClipped(style) { return /text/.test(style.backgroundClip || '') || /text/.test(style.webkitBackgroundClip || ''); }

  // Recolor a background to black while keeping the original translucency.
  // Opaque scrims/overlays must stay see-through (e.g. modal backdrops over
  // photos); otherwise media behind them would look completely blacked out.
  function darkenBackground(attrs, custom, prefix, bg, parentBg, parentOnMedia, category) {
    const a = alphaOf(bg);
    const surface = category || 'black';
    if (a >= 0.999) {
      attrs[prefix + 'bg'] = surface;
      return { bg: colorForCategory(surface), onMedia: false };
    }
    const base = colorForCategory(surface);
    const c = { r: base.r, g: base.g, b: base.b, a };
    attrs[prefix + 'bg'] = 'custom';
    custom['--pb-' + prefix + 'bg'] = cssColor(c);
    return { bg: composite(c, parentBg), onMedia: parentOnMedia && a < 0.95 };
  }

  function processPseudo(el, pseudo, hostStyle, rect, parentBg, parentOnMedia, info, attrs, custom) {
    const prefix = pseudo + '-';
    let ps;
    try { ps = computedStyleOf(el, '::' + pseudo); } catch (_) { return; }
    if (!ps) return;
    const content = ps.content;
    if (!content || content === 'none' || content === 'normal' || content === '-moz-alt-content') return;

    const parentArea = Math.max(0, rect.width) * Math.max(0, rect.height);
    const pw = parseFloat(ps.width), ph = parseFloat(ps.height);
    const partial = Number.isFinite(pw) && Number.isFinite(ph) && pw > 0 && ph > 0 && pw * ph < parentArea * 0.5;
    let curBg = parentBg, onMedia = parentOnMedia, surfaceChanged = false, skipFg = false;
    const bg = bgColorOf(ps), bgImage = ps.backgroundImage || 'none';
    const hasUrl = hasUrlBackground(bgImage), hasGrad = hasGradient(bgImage);

    if (!hasUrl) {
      const gradientText = hasGrad && isTextClipped(ps);
      const gradAllowed = hasGrad && (gradientText || (info.controlLike && parentArea <= 160000) ||
        (policy.kind === 'nativeDark' && !info.surfaceChanged && isDarkGradient(bgImage)));
      if (hasGrad && !gradAllowed) { attrs[prefix + 'bgi'] = 'none'; surfaceChanged = true; }
      if (alphaOf(bg) > 0.01) {
        const eff = composite(bg, curBg);
        let preserve = false;
        if (info.controlLike) {
          if (chroma(eff) >= 0.16) preserve = true;
          else if (info.controlSkin || partial) preserve = true;
          else if (policy.kind === 'nativeDark') preserve = luminance(eff) <= 0.25;
        } else if (policy.kind === 'nativeDark' && !info.surfaceChanged && !surfaceChanged && luminance(eff) <= 0.18) {
          preserve = true;
        }
        if (preserve) {
          curBg = eff;
          if (alphaOf(bg) >= 0.95) onMedia = false;
        } else if (policy.kind === 'nativeDark' && luminance(eff) <= 0.18 && luminance(bg) <= 0.18) {
          curBg = eff;
        } else {
          const dark = darkenBackground(attrs, custom, prefix, bg, curBg, onMedia, info.controlLike ? 'surface' : 'black');
          curBg = dark.bg; onMedia = dark.onMedia; surfaceChanged = true;
        }
      } else if (hasGrad && gradAllowed) {
        const anchor = gradientAnchor(bgImage);
        if (anchor) { curBg = anchor; onMedia = false; }
      }
      if (gradientText) skipFg = true;
    }

    const textContent = content !== '""' && content !== "''" && !/^url\(/i.test(content);
    if (textContent && !onMedia && !skipFg) {
      const pPlan = planForeground(textFillOf(ps), curBg, lightLike());
      putForeground(attrs, custom, prefix, pPlan);
      if (pPlan) {
        const rawFill = parseColor(ps.webkitTextFillColor), rawColor = parseColor(ps.color);
        if (rawFill && rawColor && !sameColor(rawFill, rawColor, 1 / 255)) attrs[prefix + 'fill'] = pPlan.cat;
      }
    }

    const nativeKeep = policy.kind === 'nativeDark' && !info.surfaceChanged && !surfaceChanged;
    if (ps.boxShadow && ps.boxShadow !== 'none' && !info.focus && !nativeKeep) attrs[prefix + 'shadow'] = 'none';
    if (ps.textShadow && ps.textShadow !== 'none' && !nativeKeep) attrs[prefix + 'tshadow'] = 'none';

    const bimg = ps.borderImageSource || 'none';
    if (bimg !== 'none' && hasGradient(bimg) && !nativeKeep && !info.controlLike) attrs[prefix + 'bimage'] = 'none';
    if (!hasUrlBackground(bimg)) {
      const sides = [['bt', 'Top'], ['br', 'Right'], ['bb', 'Bottom'], ['bl', 'Left']];
      for (const [key, side] of sides) {
        const cat = planBorderSide(parseColor(ps['border' + side + 'Color']), curBg, px(ps['border' + side + 'Width']),
          ps['border' + side + 'Style'], { nativeKeep, interactive: info.controlLike, pseudo: !info.controlLike, hr: false });
        putBorder(attrs, custom, prefix, key, side, cat, null);
      }
    }
    if (ps.outlineStyle && ps.outlineStyle !== 'none' && px(ps.outlineWidth) > 0) {
      putCategory(attrs, custom, prefix + 'outline', planReadableColor(parseColor(ps.outlineColor), curBg, 3));
    }
    if (ps.textDecorationLine && ps.textDecorationLine !== 'none') {
      putCategory(attrs, custom, prefix + 'deco', planReadableColor(parseColor(ps.textDecorationColor), curBg, 3));
    }
  }

  const HTML_NS = 'http://www.w3.org/1999/xhtml';
  const SIDES = [['bt', 'Top'], ['br', 'Right'], ['bb', 'Bottom'], ['bl', 'Left']];

  function hasVisibleBorder(style) {
    for (const s of ['Top', 'Right', 'Bottom', 'Left']) {
      if (px(style['border' + s + 'Width']) > 0 && style['border' + s + 'Style'] !== 'none' && style['border' + s + 'Style'] !== 'hidden') return true;
    }
    return false;
  }

  function processElement(el, parentCtx) {
    const tag = el.tagName;
    if (el.namespaceURI !== HTML_NS || NEVER_TRAVERSE.has(tag) || isProtectedElement(el)) {
      if (NEVER_TRAVERSE.has(tag) && tag !== 'HEAD' && tag !== 'TITLE' && tag !== 'BASE' && tag !== 'LINK' && tag !== 'META') recordSkip('media');
      else if (isProtectedElement(el)) recordSkip('excluded');
      return null;
    }
    if (tag === 'INPUT' && (el.getAttribute('type') || '').toLowerCase() === 'image') { recordSkip('media'); return null; }

    const st = getState(el);
    const style = computedStyleOf(el);
    if (!style) return null;
    if (style.display === 'none') { st.ctxValid = false; recordSkip('hidden'); return null; }
    if (style.display === 'contents') {
      st.childCtx = parentCtx; st.ctxValid = true; st.version = policy.version;
      diagCounters.processed++;
      return parentCtx;
    }
    st.original = {
      backgroundColor: style.backgroundColor, color: style.color,
      borderTopColor: style.borderTopColor, boxShadow: style.boxShadow
    };
    diagCounters.processed++;

    const rect = el.getBoundingClientRect();
    const view = viewOf(el);
    const viewportArea = Math.max(1, (view.innerWidth || 1) * (view.innerHeight || 1));
    const interactive = isDirectInteractive(el, tag, style);
    const controlLike = isControlLike(el, tag, interactive);
    const role = (el.getAttribute('role') || '').toLowerCase();
    const inputType = (el.getAttribute('type') || '').toLowerCase();
    const controlSkin = (tag === 'INPUT' && (inputType === 'checkbox' || inputType === 'radio')) ||
      /^(switch|checkbox|radio|slider)$/.test(role) || hasClassMatching(el, CONTROL_SKIN_RE);
    const structural = isStructural(el, tag, interactive);
    const accentLike = tag === 'MARK' || hasClassMatching(el, ACCENT_CLASS_RE) || (style.cursor === 'pointer' && !structural);
    const surfaceCategory = (tag === 'HTML' || tag === 'BODY') ? 'black'
      : (structural || interactive || controlLike) ? 'surface' : 'black';

    const attrs = Object.create(null), custom = Object.create(null);
    const bg = bgColorOf(style);
    const bgImage = style.backgroundImage || 'none';
    const hasUrl = hasUrlBackground(bgImage), hasGrad = hasGradient(bgImage);
    let curBg = parentCtx.bg, onMedia = parentCtx.onMedia, surfaceChanged = false, skipFg = false, gradientText = false;
    let accentBg = false, mediaBg = false;

    if (hasUrl) {
      // CSS url()/image-set() backgrounds are media: never recolor the layer or
      // the color underneath it. Large media surfaces also protect overlay text.
      if (isLargeMediaSurface(el, style, rect)) { onMedia = true; mediaBg = true; }
      else { curBg = composite(bg, parentCtx.bg); onMedia = parentCtx.onMedia && alphaOf(bg) < 0.95; }
    } else {
      gradientText = hasGrad && isTextClipped(style);
      const area = rect.width * rect.height;
      const preserveGradient = hasGrad && (gradientText || (interactive && area <= 160000) ||
        (policy.kind === 'nativeDark' && isDarkGradient(bgImage)));
      if (hasGrad && !preserveGradient) { attrs.bgi = 'none'; surfaceChanged = true; }

      if (alphaOf(bg) > 0.01) {
        const eff = composite(bg, parentCtx.bg);
        const preserveAccent = !gradientText && canPreserveAccentBg(el, tag, style, rect, bg, parentCtx.bg, interactive, accentLike, structural, viewportArea);
        if (preserveAccent) {
          curBg = eff; accentBg = true;
          onMedia = parentCtx.onMedia && alphaOf(bg) < 0.95;
        } else if (policy.kind === 'nativeDark' && luminance(eff) <= 0.18) {
          curBg = eff;
          onMedia = parentCtx.onMedia && alphaOf(bg) < 0.95;
        } else if (policy.kind !== 'nativeDark' && alphaOf(bg) >= 0.999 && luminance(bg) <= 0.0001) {
          curBg = colorForCategory(surfaceCategory); onMedia = false;
          attrs.bg = surfaceCategory;
        } else {
          const dark = darkenBackground(attrs, custom, '', bg, parentCtx.bg, parentCtx.onMedia, surfaceCategory);
          curBg = dark.bg; onMedia = dark.onMedia; surfaceChanged = true;
        }
        if (tag === 'HR' && !hasVisibleBorder(style)) {
          const borderColor = parseColor(activePalette.border) || { r: 1, g: 1, b: 1, a: 0.16 };
          attrs.bg = 'muted'; curBg = composite(borderColor, parentCtx.bg);
          accentBg = false; surfaceChanged = true;
        }
      } else if (hasGrad) {
        if (preserveGradient) {
          const anchor = gradientAnchor(bgImage);
          if (anchor) { curBg = anchor; onMedia = false; }
          accentBg = interactive || gradientText;
        } else {
          curBg = parentCtx.bg; onMedia = parentCtx.onMedia;
        }
      }
      if (gradientText) skipFg = true;
      if (hasGrad && !preserveGradient && alphaOf(bg) <= 0.01 && luminance(parentCtx.bg) < 0.02 && !parentCtx.onMedia) {
        attrs.bg = surfaceCategory; curBg = colorForCategory(surfaceCategory); surfaceChanged = true; onMedia = false;
      }
    }

    const childGradientText = gradientText || (parentCtx.gradientText && !hasUrl && !attrs.bg && alphaOf(bg) < 0.5);
    if (!onMedia && !childGradientText) {
      const fgPlan = planForeground(textFillOf(style), curBg, lightLike());
      putForeground(attrs, custom, '', fgPlan);
      if (fgPlan) {
        const rawFill = parseColor(style.webkitTextFillColor), rawColor = parseColor(style.color);
        if (rawFill && rawColor && !sameColor(rawFill, rawColor, 1 / 255)) attrs.fill = fgPlan.cat;
      }
    }

    let focus = false;
    try { focus = el.matches(':focus'); } catch (_) { /* ignore */ }
    const removeShadow = (lightLike() || surfaceChanged) && !focus;
    if (removeShadow && style.boxShadow && style.boxShadow !== 'none') attrs.shadow = 'none';
    if ((lightLike() || surfaceChanged) && !gradientText && style.textShadow && style.textShadow !== 'none') attrs.tshadow = 'none';

    const nativeKeep = policy.kind === 'nativeDark' && !surfaceChanged;
    const bimg = style.borderImageSource || 'none';
    const borderImageUrl = hasUrlBackground(bimg);
    if (bimg !== 'none' && hasGradient(bimg) && !nativeKeep && !interactive) attrs.bimage = 'none';
    if (!borderImageUrl) {
      for (const [key, side] of SIDES) {
        const color = parseColor(style['border' + side + 'Color']);
        const width = px(style['border' + side + 'Width']);
        const cat = planBorderSide(color, curBg, width, style['border' + side + 'Style'],
          { nativeKeep, interactive, hr: tag === 'HR' });
        if (cat) {
          attrs[key] = cat;
          if (cat === 'custom') custom['--pb-' + key] = cssColor(color);
        }
      }
    }

    try {
      if (style.outlineStyle && style.outlineStyle !== 'none' && px(style.outlineWidth) > 0) {
        putCategory(attrs, custom, 'outline', planReadableColor(parseColor(style.outlineColor), curBg, 3));
      }
      if (style.caretColor) putCategory(attrs, custom, 'caret', planReadableColor(parseColor(style.caretColor), curBg, 3));
      if (style.accentColor && style.accentColor !== 'auto') putCategory(attrs, custom, 'accent', planReadableColor(parseColor(style.accentColor), curBg, 3));
      if (style.textDecorationLine && style.textDecorationLine !== 'none') {
        putCategory(attrs, custom, 'deco', planReadableColor(parseColor(style.textDecorationColor), curBg, 3));
      }
      if (style.columnRuleStyle && style.columnRuleStyle !== 'none' && px(style.columnRuleWidth) > 0) {
        putCategory(attrs, custom, 'colrule', planReadableColor(parseColor(style.columnRuleColor), curBg, 1.8));
      }
    } catch (_) { /* individual optional CSS properties */ }

    const pseudoInfo = { interactive, controlLike, controlSkin, surfaceChanged, focus };
    processPseudo(el, 'before', style, rect, curBg, onMedia, pseudoInfo, attrs, custom);
    processPseudo(el, 'after', style, rect, curBg, onMedia, pseudoInfo, attrs, custom);

    commitElement(el, st, attrs, custom);
    st.accentBg = accentBg;
    st.mediaBg = mediaBg;
    const childCtx = { bg: curBg, onMedia, gradientText: childGradientText };
    st.childCtx = childCtx;
    st.ctxValid = true;
    st.version = policy.version;

    if (accentBg && sizeObserver) {
      const area = Math.max(0, rect.width) * Math.max(0, rect.height);
      st.sizeSignature = sizeSignature(area, viewportArea);
      if (!st.observedSize) { try { sizeObserver.observe(el); st.observedSize = true; } catch (_) { /* ignore */ } }
    } else stopObservingSize(el, st);
    return childCtx;
  }

  // ---------------------------------------------------------------------------
  // Time-sliced scanning queue
  // ---------------------------------------------------------------------------
  let started = false, booted = false;
  let observer = null, sizeObserver = null, bootObserver = null;
  const dirty = new Map();
  const rootDirty = new Set();
  let work = [];
  let flushScheduled = false;
  let flushUsesRAF = false;
  let lastStructuralMutation = 0;
  let lastPrune = 0;

  function docRecord(doc) { return rootRecords.get(doc || document) || null; }
  function ensureRoot(rootNode, host) {
    let record = rootRecords.get(rootNode);
    if (record) return record;
    const isDoc = rootNode.nodeType === 9;
    const doc = isDoc ? rootNode : (rootNode.ownerDocument || document);
    let frame = null;
    if (isDoc && doc !== document) { try { frame = doc.defaultView && doc.defaultView.frameElement || null; } catch (_) { frame = null; } }
    record = { root: rootNode, doc, isDoc, isTop: isDoc && doc === document, frame, host: host || frame || null, observed: false,
      baseMode: null, baseEl: null, lightAttached: null, lightEl: null, shadowListeners: false };
    rootRecords.set(rootNode, record);
    if (!started) return record;
    applyPaletteVariablesTo(doc.documentElement, activePalette, true);
    applyPolicyToDoc(doc);
    installPageHooks(viewOf(rootNode));
    observeRecord(record);
    attachBaseStyle(record);
    if (!record.isDoc && !record.host && host) record.host = host;
    if (lightLike()) attachLightStyle(record);
    if (!record.isDoc && !record.shadowListeners) {
      record.shadowListeners = true;
      attachRootEvents(rootNode);
    }
    if (isDoc) {
      attachRootEvents(rootNode);
      if (!record.isTop) {
        try { doc.addEventListener('load', onStylesheetLoad, true); } catch (_) { /* ignore */ }
        try {
          doc.addEventListener('pointerover', handlePointerState, true);
          doc.addEventListener('pointerout', handlePointerState, true);
          doc.addEventListener('focusin', handleFocusState, true);
          doc.addEventListener('focusout', handleFocusState, true);
          doc.addEventListener('pointerdown', handlePress, true);
          doc.addEventListener('pointerup', handlePress, true);
        } catch (_) { /* ignore */ }
      }
    }
    return record;
  }

  function observeRecord(record) {
    if (!observer || record.observed) return;
    try {
      observer.observe(record.root, { childList: true, subtree: true, attributes: true, attributeOldValue: true, characterData: true });
      record.observed = true;
    } catch (_) { record.observed = false; }
  }

  function topElementsOfRecord(record) {
    const rootEl = record.isDoc ? record.doc.documentElement : null;
    if (record.isDoc) return rootEl ? [rootEl] : [];
    const out = [];
    const children = record.root.children;
    for (let i = 0; i < children.length; i++) if (!children[i].hasAttribute(PREFIX + 'own')) out.push(children[i]);
    return out;
  }

  function scheduleFlush() {
    if (flushScheduled || !started) return;
    flushScheduled = true;
    flushUsesRAF = typeof pageWindow.requestAnimationFrame === 'function';
    const run = () => { flushScheduled = false; flushWork(); };
    if (flushUsesRAF) { try { pageWindow.requestAnimationFrame(run); return; } catch (_) { /* fallback */ } }
    setTimeout(run, 16);
  }

  function depthOf(el) {
    let d = 0, p = composedParent(el);
    while (p) { d++; p = composedParent(p); }
    return d;
  }

  function hasDirtyAncestor(el) {
    let p = composedParent(el);
    while (p) { if (dirty.get(p) === true) return true; p = composedParent(p); }
    return false;
  }

  function buildWork() {
    if (!started) return;
    if (rootDirty.size) {
      for (const record of rootDirty) {
        if (!record.observed) continue;
        const tops = topElementsOfRecord(record);
        for (let i = tops.length - 1; i >= 0; i--) work.push({ el: tops[i], rescan: true, ownerRoot: record.root });
      }
      rootDirty.clear();
      dirty.clear();
      return;
    }
    if (!dirty.size) return;
    const entries = [];
    for (const [el, rescan] of dirty) {
      if (el.isConnected && !hasDirtyAncestor(el)) entries.push({ el, rescan });
    }
    dirty.clear();
    entries.sort((a, b) => depthOf(a.el) - depthOf(b.el));
    for (let i = entries.length - 1; i >= 0; i--) work.push({ el: entries[i].el, rescan: entries[i].rescan });
  }

  function pushElementChildren(el, stack) {
    const sr = el.shadowRoot;
    if (sr) {
      ensureRoot(sr, el);
      const sc = sr.children;
      for (let i = sc.length - 1; i >= 0; i--) if (!sc[i].hasAttribute(PREFIX + 'own')) stack.push({ el: sc[i], rescan: false });
    }
    const children = el.children;
    for (let i = children.length - 1; i >= 0; i--) stack.push({ el: children[i], rescan: false });
  }

  function flushWork() {
    if (!started) return;
    if (!work.length) buildWork();
    if (!work.length) { maybePrune(); return; }
    const start = PerformanceMonitor.beginPass();
    const wallStart = nowMs();
    let count = 0;
    while (work.length) {
      if (count > 0 && nowMs() - wallStart > 7) break;
      const item = work.pop();
      count++;
      const el = item.el;
      try {
        if (!el || !el.isConnected) continue;
        if (insideProtected(el)) { recordSkip('excluded'); continue; }
        if (transitioningCount > 0 && hasTransitioningSelfOrAncestor(el)) { recordSkip('transitioning'); continue; }
        const ctx = contextForElement(el);
        if (states.has(el)) {
          // Repaint this element atomically: disable its transitions, release its
          // own flags so computed styles reflect the site again, then re-apply
          // before yielding. Never strip a whole subtree up front, because slow
          // time-sliced scans would leave parts of the page unstyled for frames.
          beginNoTrans(el);
          releaseElement(el, true);
        }
        const childCtx = processElement(el, ctx);
        if (childCtx) pushElementChildren(el, work);
      } catch (err) { recordDiagError('processElement', err); }
    }
    PerformanceMonitor.endPass(start, count);
    if (work.length) scheduleFlush();
    else { maybePrune(); if (dirty.size || rootDirty.size) scheduleFlush(); }
  }

  function queueDirty(el, rescan) {
    if (!started || !booted || !el || el.nodeType !== 1 || !el.isConnected) return;
    if (insideProtected(el) || isProtectedElement(el)) return;
    const prev = dirty.get(el);
    dirty.set(el, rescan === true || prev === true);
    PerformanceMonitor.queued++;
    scheduleFlush();
  }

  function releaseAndQueue(el) {
    if (!started || !booted || !el || el.nodeType !== 1 || !el.isConnected) return;
    if (insideProtected(el)) return;
    // Do not remove flags synchronously here: the browser may paint before
    // the next animation frame. A queued rescan releases/reapplies each
    // element atomically inside one task instead.
    queueDirty(el, true);
  }

  function queueFullRescan(onlyDoc) {
    if (!started) return;
    PerformanceMonitor.fullRescans++;
    for (const record of rootRecords.values()) {
      if (!record.observed || !record.isDoc) continue;
      if (onlyDoc && record.doc !== onlyDoc) continue;
      rootDirty.add(record);
    }
    scheduleFlush();
  }

  function insideProtected(el) {
    let cur = el;
    while (cur && cur.nodeType === 1) {
      if (isProtectedElement(cur)) return true;
      cur = composedParent(cur);
    }
    return false;
  }

  function maybePrune() {
    if (!started || work.length || dirty.size || rootDirty.size) return;
    const now = Date.now();
    if (now - lastPrune < 4000) return;
    lastPrune = now;
    for (const el of Array.from(processed)) if (!el.isConnected) releaseElement(el);
    for (const [rootNode, record] of Array.from(rootRecords)) {
      if (record.isDoc && !record.isTop) {
        let stale = !record.frame || !record.frame.isConnected;
        try { if (!stale && record.frame.contentDocument !== record.doc) stale = true; } catch (_) { stale = true; }
        if (stale) {
          try { observer.unobserve(rootNode); } catch (_) { /* ignore */ }
          detachLightStyle(record);
          if (record.baseMode === 'adopted' && baseSheet) { try { rootNode.adoptedStyleSheets = (rootNode.adoptedStyleSheets || []).filter(s => s !== baseSheet); } catch (_) { /* ignore */ } }
          else if (record.baseEl) { try { record.baseEl.remove(); } catch (_) { /* ignore */ } }
          rootRecords.delete(rootNode);
        }
      } else if (!record.isDoc && record.host && !record.host.isConnected) {
        try { observer.unobserve(rootNode); } catch (_) { /* ignore */ }
        rootRecords.delete(rootNode);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Transitions, pseudo-class changes and user-state refreshes
  // ---------------------------------------------------------------------------
  let transitionProps = new WeakMap();
  let transitioningCount = 0;

  function isTrackedTransition(prop) {
    return prop.startsWith('--') || isColorProperty(prop) || /color$/.test(prop) || prop === 'fill' || prop === 'stroke';
  }

  function hasTransitioningSelfOrAncestor(el) {
    let cur = el;
    while (cur && cur.nodeType === 1) {
      if (transitionProps.has(cur)) return true;
      cur = composedParent(cur);
    }
    return false;
  }

  function onTransitionRun(e) {
    if (!started || !e.target || e.target.nodeType !== 1) return;
    const prop = e.propertyName || '';
    if (!isTrackedTransition(prop)) return;
    let set = transitionProps.get(e.target);
    if (!set) { set = new Set(); transitionProps.set(e.target, set); transitioningCount++; }
    set.add(prop);
  }

  function onTransitionFinish(e) {
    if (!e.target || e.target.nodeType !== 1) return;
    const set = transitionProps.get(e.target);
    if (!set) return;
    const prop = e.propertyName || '';
    if (prop) set.delete(prop); else set.clear();
    if (set.size) return;
    transitionProps.delete(e.target);
    transitioningCount = Math.max(0, transitioningCount - 1);
    if (started && booted && e.target.isConnected) queueDirty(e.target, true);
  }

  function pathFrom(node) {
    const out = [];
    let n = node;
    if (n && n.nodeType === 3) n = n.parentElement;
    while (n && n.nodeType === 1) { out.push(n); n = composedParent(n); }
    return out;
  }

  function eventPath(e) {
    if (typeof e.composedPath === 'function') {
      const p = e.composedPath();
      const out = [];
      for (let i = 0; i < p.length; i++) if (p[i] && p[i].nodeType === 1) out.push(p[i]);
      return out;
    }
    return pathFrom(e.target);
  }

  const PICK_INTERACTIVE_TAG_RE = /^(?:A|BUTTON|INPUT|SELECT|TEXTAREA|LABEL|SUMMARY|OPTION)$/;
  function hasOwnSurfaceStyle(el) {
    let s;
    try { s = computedStyleOf(el); } catch (_) { return false; }
    if (!s) return false;
    const bg = parseColor(s.backgroundColor);
    if (bg && alphaOf(bg) > 0.05) return true;
    if (s.backgroundImage && s.backgroundImage !== 'none') return true;
    if (s.boxShadow && s.boxShadow !== 'none') return true;
    for (const side of ['Top', 'Right', 'Bottom', 'Left']) {
      if (px(s['border' + side + 'Width']) > 0 && s['border' + side + 'Style'] !== 'none' && s['border' + side + 'Style'] !== 'hidden') return true;
    }
    return false;
  }

  function pickChangedGroup(changed) {
    let fallback = null, surfaced = null, seen = 0;
    for (const el of changed) {
      if (!el || !el.isConnected) continue;
      const doc = el.ownerDocument || document, body = doc.body, html = doc.documentElement;
      if (el === body || el === html || el.tagName === 'MAIN') continue;
      const view = viewOf(el);
      const vp = Math.max(1, (view.innerWidth || 1) * (view.innerHeight || 1));
      const r = el.getBoundingClientRect();
      const area = r.width * r.height;
      if (!(area > 0 && area <= vp * 0.45)) continue;
      if (!fallback) fallback = el;
      const tag = el.tagName;
      const role = (el.getAttribute('role') || '').toLowerCase();
      // Prefer the closest real control instead of a huge header/section
      // ancestor: rescanning only that control keeps hover/focus updates local.
      if (PICK_INTERACTIVE_TAG_RE.test(tag) || INTERACTIVE_ROLES.has(role) || role === 'treeitem') return el;
      if (seen < 6) {
        seen++;
        if (hasOwnSurfaceStyle(el)) surfaced = el;
      }
    }
    return surfaced || fallback;
  }

  function handlePointerState(e) {
    if (!started || !booted) return;
    const enter = e.type === 'pointerover';
    // composedPath() exposes the real target inside open shadow roots, while
    // relatedTarget is retargeted to the host at the document listener.
    const targetPath = eventPath(e);
    const otherPath = pathFrom(e.relatedTarget);
    const nextPath = enter ? targetPath : otherPath;
    const prevPath = enter ? otherPath : targetPath;
    if (!nextPath.length && !prevPath.length) return;
    const nextSet = new Set(nextPath), prevSet = new Set(prevPath);
    const newly = nextPath.filter(el => !prevSet.has(el));
    const lost = prevPath.filter(el => !nextSet.has(el));
    const a = pickChangedGroup(newly); if (a) releaseAndQueue(a);
    const b = pickChangedGroup(lost); if (b) releaseAndQueue(b);
  }

  function groupFor(el, maxLevels) {
    const doc = el.ownerDocument || document, body = doc.body, html = doc.documentElement;
    const view = viewOf(el);
    const vp = Math.max(1, (view.innerWidth || 1) * (view.innerHeight || 1));
    let best = null, cur = el;
    for (let i = 0; i < maxLevels && cur && cur !== body && cur !== html; i++) {
      const r = cur.getBoundingClientRect();
      const area = r.width * r.height;
      if (area > 0 && area <= vp * 0.45 && cur.tagName !== 'MAIN') best = cur;
      cur = composedParent(cur);
    }
    return best || el;
  }

  function handleFocusState(e) {
    if (!started || !booted) return;
    const enter = e.type === 'focusin';
    const targetPath = eventPath(e);
    const otherPath = pathFrom(e.relatedTarget);
    const nextPath = enter ? targetPath : otherPath;
    const prevPath = enter ? otherPath : targetPath;
    const nextSet = new Set(nextPath), prevSet = new Set(prevPath);
    const newly = nextPath.filter(el => !prevSet.has(el));
    const lost = prevPath.filter(el => !nextSet.has(el));
    const a = pickChangedGroup(newly); if (a) releaseAndQueue(a);
    const b = pickChangedGroup(lost); if (b) releaseAndQueue(b);
  }

  function handlePress(e) {
    if (!started || !booted) return;
    const path = eventPath(e);
    let el = path.length ? path[0] : e.target;
    if (!el || el.nodeType !== 1) return;
    if (typeof el.closest === 'function') {
      const hit = el.closest('button,a,label,summary,input,select,textarea,[role="button"],[role="tab"],[role="menuitem"]');
      if (hit) el = hit;
    }
    releaseAndQueue(el);
  }

  function handleControlChange(e) {
    if (!started || !booted) return;
    const el = e.target;
    if (!el || el.nodeType !== 1) return;
    if (e.type !== 'change' && e.type !== 'input') return;
    const levels = e.type === 'change' ? 4 : 1;
    const group = groupFor(el, levels);
    const doc = el.ownerDocument || document;
    if (group && group !== doc.body && group !== doc.documentElement) releaseAndQueue(group);
  }

  const eventRootsAttached = new WeakSet();
  function attachRootEvents(root) {
    if (!root || eventRootsAttached.has(root)) return;
    eventRootsAttached.add(root);
    root.addEventListener('transitionrun', onTransitionRun, true);
    root.addEventListener('transitionend', onTransitionFinish, true);
    root.addEventListener('transitioncancel', onTransitionFinish, true);
    root.addEventListener('change', handleControlChange, true);
    root.addEventListener('input', handleControlChange, true);
  }

  // ---------------------------------------------------------------------------
  // Mutation handling
  // ---------------------------------------------------------------------------
  const RECHECK_ATTRS = /^(?:class|id|hidden|open|disabled|checked|selected|readonly|required|multiple|media|type|role|href|target|inert)$/i;

  function onMutations(mutations) {
    if (!started || !booted) return;
    PerformanceMonitor.observerCallbacks++;
    PerformanceMonitor.mutations += mutations.length;
    let needCssTop = false, needRecheck = false, queued = false, framesTouched = false;
    const frameRescanDocs = new Set();
    for (let i = 0; i < mutations.length; i++) {
      const m = mutations[i];
      const targetDoc = docOf(m.target);
      const topDoc = targetDoc === document;
      if (m.type === 'characterData') {
        PerformanceMonitor.characterDataMutations++;
        const parent = m.target && m.target.parentElement;
        if (parent && parent.tagName === 'STYLE') { if (topDoc) needCssTop = true; else frameRescanDocs.add(targetDoc); }
        else if (parent && parent.isConnected && parent.nodeType === 1 && !NEVER_TRAVERSE.has(parent.tagName)) {
          queueDirty(parent, false); queued = true;
        }
        continue;
      }
      if (m.type === 'childList') {
        const target = m.target;
        PerformanceMonitor.addedNodes += m.addedNodes.length; PerformanceMonitor.removedNodes += m.removedNodes.length;
        if (target && target.nodeType === 1 && target.tagName === 'STYLE') { if (topDoc) needCssTop = true; else frameRescanDocs.add(targetDoc); continue; }
        const added = m.addedNodes, removed = m.removedNodes;
        let textChanged = false;
        for (let j = 0; j < added.length; j++) {
          const n = added[j];
          if (!n) continue;
          if (n.nodeType === 3) { textChanged = true; continue; }
          if (n.nodeType !== 1) continue;
          const tag = n.tagName;
          if (tag === 'STYLE' || tag === 'LINK') { if (topDoc) needCssTop = true; else frameRescanDocs.add(targetDoc); continue; }
          if (tag === 'META') { if (/color-scheme|theme-color/i.test(n.getAttribute('name') || '')) needRecheck = true; continue; }
          if (tag === 'IFRAME' || tag === 'FRAME') { framesTouched = true; continue; }
          if (NEVER_TRAVERSE.has(tag) || insideProtected(n)) continue;
          queueDirty(n, false); queued = true;
        }
        for (let j = 0; j < removed.length; j++) {
          const n = removed[j];
          if (!n) continue;
          if (n.nodeType === 3) { textChanged = true; continue; }
          if (n.nodeType !== 1) continue;
          const tag = n.tagName;
          if (tag === 'STYLE' || tag === 'LINK') { if (topDoc) needCssTop = true; else frameRescanDocs.add(targetDoc); continue; }
          if (tag === 'IFRAME' || tag === 'FRAME') {
            if (!n.isConnected) releaseFrameDocsUnder(n);
            else framesTouched = true;
            continue;
          }
          // A node moved or removed-then-reinserted in the same batch is still
          // connected: reprocess it in place instead of stripping its flags.
          if (!n.isConnected) { releaseSubtree(n); releaseFrameDocsUnder(n); }
          else { queueDirty(n, false); queued = true; }
        }
        if (textChanged && target && target.nodeType === 1 && target.tagName !== 'STYLE' &&
            !NEVER_TRAVERSE.has(target.tagName) && target.isConnected && !insideProtected(target)) {
          queueDirty(target, false); queued = true;
        }
        lastStructuralMutation = Date.now();
      } else if (m.type === 'attributes') {
        PerformanceMonitor.attributeMutations++;
        const el = m.target, name = m.attributeName || '';
        if (!el || el.nodeType !== 1 || name.startsWith(PREFIX)) continue;
        if (el.namespaceURI !== HTML_NS) continue;
        if (insideProtected(el)) { releaseSubtree(el); continue; }
        if (el.tagName === 'STYLE' || (el.tagName === 'LINK' && /^(media|disabled|rel|href)$/i.test(name))) {
          if (topDoc) needCssTop = true; else frameRescanDocs.add(targetDoc); continue;
        }
        if (name === 'style') {
          const st = states.get(el);
          const now = el.getAttribute('style');
          if (st && st.lastStyle === now) continue; // our own --pb-* write
          if (el === targetDoc.documentElement) {
            // A site style write can wipe our palette variables; restore them
            // before deciding whether the mutation matters for colors.
            applyPaletteVariablesTo(targetDoc.documentElement, activePalette, true);
          }
          const old = m.oldValue == null ? '' : m.oldValue;
          if (!styleMutationRelevant(old, now || '')) continue;
        } else if (!RECHECK_ATTRS.test(name) && !name.startsWith('data-') && !name.startsWith('aria-')) {
          continue;
        }
        if (topDoc && (el === document.documentElement || el === document.body)) { needRecheck = true; continue; }
        if (el === targetDoc.documentElement || el === targetDoc.body) { queueDirty(el, true); queued = true; continue; }
        if (name === 'src' && (el.tagName === 'IFRAME' || el.tagName === 'FRAME')) { framesTouched = true; continue; }
        queueDirty(el, true); queued = true;
      }
    }
    if (needCssTop) scheduleThemeCheck(true, 180);
    if (needRecheck) scheduleThemeCheck(false, 35);
    for (const doc of frameRescanDocs) queueFrameRescan(doc);
    if (framesTouched) scheduleFrameScan();
    if (queued && !work.length && !flushScheduled) scheduleFlush();
  }

  // ---------------------------------------------------------------------------
  // Theme re-checks, full resets, sizing and stylesheet recovery
  // ---------------------------------------------------------------------------
  let themeTimer = 0, pendingForceRescan = false;

  function scheduleThemeCheck(force, delay) {
    if (!started) return;
    if (force) pendingForceRescan = true;
    if (themeTimer) clearTimeout(themeTimer);
    themeTimer = setTimeout(runThemeCheck, Math.max(0, delay || 0));
  }

  function applyPolicyToDoc(doc) {
    try { if (doc && doc.documentElement) doc.documentElement.setAttribute(attrName('theme'), policy.themeAttr); } catch (_) { /* ignore */ }
  }

  function applyPolicy(next) {
    policy = next;
    for (const record of rootRecords.values()) if (record.isDoc) applyPolicyToDoc(record.doc);
    applyPolicyToDoc(document);
    syncLightStyles(next.kind !== 'nativeDark');
  }

  function resetForPolicyChange() {
    if (work.length) work.length = 0;
    dirty.clear(); rootDirty.clear();
    for (const el of Array.from(processed)) releaseElement(el);
    processed.clear();
    transitionProps = new WeakMap();
    transitioningCount = 0;
    cleanupPendingNoTrans();
    ensurePaletteVars();
    for (const record of rootRecords.values()) {
      if (record.observed && record.isDoc) rootDirty.add(record);
    }
    const rec = docRecord();
    if (rec && !rootDirty.has(rec)) rootDirty.add(rec);
    scheduleFlush();
  }

  function runThemeCheck() {
    themeTimer = 0;
    const checkStart = nowMs();
    const force = pendingForceRescan; pendingForceRescan = false;
    if (!started || !booted || !document.documentElement) return false;
    PerformanceMonitor.themeChecks++;
    const html = document.documentElement, body = document.body;
    // Briefly expose the site's own root/body colors for accurate signals, then
    // re-style both synchronously in this same task so nothing can paint with
    // the site's original light surfaces in between.
    if (html.hasAttribute(attrName('theme'))) html.removeAttribute(attrName('theme'));
    if (!insideProtected(html) && states.has(html)) { beginNoTrans(html); releaseElement(html, true); }
    if (body && !insideProtected(body) && states.has(body)) { beginNoTrans(body); releaseElement(body, true); }
    const next = computePolicy();
    if (next.kind !== policy.kind) {
      applyPolicy(next);
      resetForPolicyChange();
      return true;
    }
    applyPolicyToDoc(document);
    ensurePaletteVars();
    if (!insideProtected(html)) processElement(html, ROOT_CTX);
    if (body && !insideProtected(body)) processElement(body, contextForElement(body));
    if (force) {
      queueFullRescan();
      ensureStyles();
    }
    debugLog('themeCheck', 'policy=' + policy.kind, 'ms=' + roundMs(nowMs() - checkStart));
    return false;
  }

  function attachSizeObserver() {
    if (sizeObserver || typeof pageWindow.ResizeObserver !== 'function') return;
    try {
      sizeObserver = new pageWindow.ResizeObserver(entries => {
        if (!started || !booted) return;
        const vp = Math.max(1, (pageWindow.innerWidth || 1) * (pageWindow.innerHeight || 1));
        for (const entry of entries) {
          const el = entry.target;
          const st = states.get(el);
          if (!st || !st.observedSize || !el.isConnected) continue;
          const r = el.getBoundingClientRect();
          const sig = sizeSignature(Math.max(0, r.width) * Math.max(0, r.height), vp);
          if (sig !== st.sizeSignature) queueDirty(el, true);
        }
      });
    } catch (_) { sizeObserver = null; }
  }

  function sizeSignature(area, viewportArea) {
    return (area > 160000 ? 1 : 0) + '' + (area > 32000 ? 1 : 0) + '' + (area > 20000 ? 1 : 0) + '' + (area > viewportArea * 0.035 ? 1 : 0);
  }

  // ---------------------------------------------------------------------------
  // Page hooks (shadow roots, dynamic CSSOM) and global listeners
  // ---------------------------------------------------------------------------
  function onShadowAttached(host, root) {
    if (!started || !booted || !host || !host.isConnected || !root || root.mode === 'closed') return;
    if (insideProtected(host)) return;
    ensureRoot(root, host);
    const children = root.children;
    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      if (!child.hasAttribute(PREFIX + 'own')) dirty.set(child, false);
    }
    scheduleFlush();
  }

  function onStylesheetChanged() {
    if (!started || !booted) return;
    if (Date.now() - lastStructuralMutation < 160) return;
    scheduleThemeCheck(true, 220);
  }
  const frameRescanTimers = new WeakMap();
  function queueFrameRescan(doc, delay) {
    if (!started || !booted || !doc || doc === document) { if (started && booted) scheduleThemeCheck(true, delay || 180); return; }
    if (frameRescanTimers.has(doc)) clearTimeout(frameRescanTimers.get(doc));
    frameRescanTimers.set(doc, setTimeout(() => {
      frameRescanTimers.delete(doc);
      if (!started || !booted) return;
      let rec = rootRecords.get(doc);
      if (!rec) rec = ensureFrameRecord(doc);
      if (!rec) return;
      ensurePaletteVars();
      attachBaseStyle(rec); if (lightLike()) attachLightStyle(rec);
      rootDirty.add(rec); scheduleFlush();
    }, delay || 180));
  }

  function onFrameStylesheetChanged(doc) {
    if (!started || !booted) return;
    if (Date.now() - lastStructuralMutation < 160) return;
    queueFrameRescan(doc, 200);
  }

  function installPageHooks(targetWin, doc) {
    targetWin = targetWin || pageWindow;
    doc = doc || (targetWin.document || document);
    try {
      const key = '__pureBlackHooks_v1__';
      let hub = targetWin[key];
      if (!hub || !(hub.shadow instanceof Set) || !(hub.css instanceof Set)) {
        hub = { shadow: new Set(), css: new Set() };
        try { Object.defineProperty(targetWin, key, { value: hub, configurable: true }); }
        catch (_) { targetWin[key] = hub; }
        const ElementProto = targetWin.Element && targetWin.Element.prototype;
        if (ElementProto && typeof ElementProto.attachShadow === 'function') {
          const original = ElementProto.attachShadow;
          ElementProto.attachShadow = function (init) {
            const root = original.apply(this, arguments);
            if (root && init) {
              if (init.mode === 'closed') SiteCompatibility.noteIssue('closed-shadow', 'Closed shadow roots cannot be inspected or themed (browser security boundary).');
              else for (const fn of hub.shadow) { try { fn(this, root); } catch (err) { recordDiagError('shadowHook', err); } }
            }
            return root;
          };
        }
        const SheetProto = targetWin.CSSStyleSheet && targetWin.CSSStyleSheet.prototype;
        if (SheetProto) {
          for (const method of ['insertRule', 'deleteRule', 'replaceSync', 'replace']) {
            const original = SheetProto[method];
            if (typeof original !== 'function') continue;
            SheetProto[method] = function () {
              const result = original.apply(this, arguments);
              for (const fn of hub.css) { try { fn(); } catch (err) { recordDiagError('cssomHook', err); } }
              return result;
            };
          }
        }
      }
      hub.shadow.add(onShadowAttached);
      if (targetWin === pageWindow && doc === document) hub.css.add(onStylesheetChanged);
      else hub.css.add(() => onFrameStylesheetChanged(doc));
    } catch (err) { recordDiagError('hooks', err); /* discovery via DOM scans remains available */ }
  }

  const notedFrameIssues = new WeakSet();
  const seenSameOriginFrames = new WeakSet();
  let frameScanTimer = 0;

  function scheduleFrameScan(delay) {
    if (frameScanTimer || !started || !booted) return;
    frameScanTimer = setTimeout(() => {
      frameScanTimer = 0;
      if (started && booted) scanFrames(document, 0);
    }, delay || 70);
  }

  function ensureFrameRecord(doc) {
    if (!started || !booted || !doc || doc === document) return null;
    let rec = rootRecords.get(doc);
    if (rec) return rec;
    let frame = null;
    try { frame = doc.defaultView && doc.defaultView.frameElement || null; } catch (_) { frame = null; }
    if (!frame || !frame.isConnected) return null;
    // A navigated frame gets a new document; drop its previous record/styles.
    for (const [rootNode, old] of Array.from(rootRecords)) {
      if (old.isDoc && !old.isTop && old.frame === frame && old.doc !== doc) forgetFrameDoc(rootNode);
    }
    rec = ensureRoot(doc, frame);
    if (rec) { rec.frame = frame; rec.host = frame; }
    return rec;
  }

  function forgetFrameDoc(doc) {
    if (!doc || doc === document) return;
    const rec = rootRecords.get(doc);
    if (!rec) return;
    for (const el of Array.from(processed)) if (docOf(el) === doc) releaseElement(el);
    detachLightStyle(rec);
    if (rec.baseMode === 'adopted' && baseSheet) {
      try { doc.adoptedStyleSheets = (doc.adoptedStyleSheets || []).filter(s => s !== baseSheet); } catch (_) { /* ignore */ }
    } else if (rec.baseEl) { try { rec.baseEl.remove(); } catch (_) { /* ignore */ } }
    try { if (observer) observer.unobserve(doc); } catch (_) { /* ignore */ }
    rootRecords.delete(doc);
    rootDirty.delete(rec);
  }

  function releaseFrameDocsUnder(node) {
    if (!node || !started) return;
    for (const [rootNode, rec] of Array.from(rootRecords)) {
      if (!rec.isDoc || rec.isTop) continue;
      const frame = rec.frame;
      if (frame && (frame === node || (node.contains && node.contains(frame)) || !frame.isConnected)) forgetFrameDoc(rootNode);
    }
  }

  function scanFrames(rootDoc, depth) {
    if (!started || !booted || depth > 8) return;
    const root = rootDoc || document;
    let frames;
    try { frames = root.querySelectorAll('iframe,frame'); } catch (_) { return; }
    for (const frame of frames) {
      if (!frame.isConnected) continue;
      let doc = null;
      try { doc = frame.contentDocument; } catch (_) { doc = null; }
      if (!doc) {
        if (!notedFrameIssues.has(frame)) {
          notedFrameIssues.add(frame);
          const sandbox = frame.getAttribute('sandbox');
          if (sandbox != null && !/allow-same-origin/i.test(sandbox)) {
            SiteCompatibility.frames.restricted++;
            SiteCompatibility.noteIssue('restricted-frame', 'Sandboxed frames without allow-same-origin cannot be themed (browser security boundary).');
          } else {
            let cross = true;
            const src = frame.getAttribute('src');
            if (src) { try { cross = new URL(src, root.baseURI || location.href).origin !== location.origin; } catch (_) { cross = true; } }
            if (cross) {
              SiteCompatibility.frames.crossOrigin++;
              SiteCompatibility.noteIssue('cross-origin-frame', 'Cross-origin iframes are left untouched (browser security boundary).');
            }
          }
        }
        continue;
      }
      if (!doc.documentElement) continue;
      let rec = ensureFrameRecord(doc);
      if (!rec) continue;
      rec.frame = frame; rec.host = frame;
      rootDirty.add(rec); scheduleFlush();
      if (!seenSameOriginFrames.has(frame)) {
        seenSameOriginFrames.add(frame);
        SiteCompatibility.frames.sameOrigin++;
      }
      scanFrames(doc, depth + 1);
    }
  }

  function onFrameLoad(frame) {
    if (!started || !booted || !frame) return;
    let doc = null;
    try { doc = frame.contentDocument; } catch (_) { doc = null; }
    if (!doc) { scheduleFrameScan(30); return; }
    if (doc.documentElement) {
      const rec = ensureFrameRecord(doc);
      if (rec) queueFrameRescan(doc, 0);
      scanFrames(doc, 1);
    } else scheduleFrameScan(30);
  }

  function isFrameElement(node) {
    return !!node && node.nodeType === 1 && (node.tagName === 'IFRAME' || node.tagName === 'FRAME');
  }

  let globalListenersInstalled = false;
  let resizeTimer = 0;

  function onWindowResize() {
    if (!started || !booted) return;
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { resizeTimer = 0; if (started && booted) queueFullRescan(); }, 220);
  }

  function onStylesheetLoad(e) {
    const t = e.target;
    if (!t || t.nodeType !== 1) return;
    if (isFrameElement(t)) { onFrameLoad(t); return; }
    if (t.tagName === 'LINK') {
      const doc = docOf(t);
      if (doc === document) scheduleThemeCheck(true, 60); else queueFrameRescan(doc, 80);
    }
  }

  function onDomReady() {
    if (!started) return;
    if (!booted) boot(); else scheduleThemeCheck(false, 25);
  }

  function onPageShow() {
    if (started && booted) scheduleThemeCheck(true, 60);
  }

  function installGlobalListeners() {
    if (globalListenersInstalled) return;
    globalListenersInstalled = true;
    const cap = true;
    document.addEventListener('pointerover', handlePointerState, cap);
    document.addEventListener('pointerout', handlePointerState, cap);
    document.addEventListener('focusin', handleFocusState, cap);
    document.addEventListener('focusout', handleFocusState, cap);
    document.addEventListener('pointerdown', handlePress, cap);
    document.addEventListener('pointerup', handlePress, cap);
    document.addEventListener('load', onStylesheetLoad, true);
    document.addEventListener('DOMContentLoaded', onDomReady, false);
    pageWindow.addEventListener('load', onDomReady, false);
    pageWindow.addEventListener('pageshow', onPageShow, false);
    pageWindow.addEventListener('resize', onWindowResize, { passive: true });
    pageWindow.addEventListener('orientationchange', onWindowResize, { passive: true });
    try {
      const mq = pageWindow.matchMedia && pageWindow.matchMedia('(prefers-color-scheme: dark)');
      if (mq) {
        const handler = () => scheduleThemeCheck(true, 60);
        if (typeof mq.addEventListener === 'function') mq.addEventListener('change', handler);
        else if (typeof mq.addListener === 'function') mq.addListener(handler);
      }
    } catch (_) { /* optional */ }
  }

  // ---------------------------------------------------------------------------
  // SettingsManager: persistence, migration, import/export and live apply
  // ---------------------------------------------------------------------------
  const settingsSubscribers = new Set();
  function notifySettingsChanged(prev, next) {
    for (const fn of Array.from(settingsSubscribers)) { try { fn(prev, next); } catch (err) { recordDiagError('settingsSubscriber', err); } }
  }
  function applySettingsChange(prev, next) {
    const prevPalette = resolvePalette(prev), nextPalette = resolvePalette(next);
    const paletteChanged = paletteSignature(prevPalette) !== paletteSignature(nextPalette);
    const selectorsChanged = prev.excludedSelectors.join('\n') !== next.excludedSelectors.join('\n');
    const modeChanged = prev.mode !== next.mode;
    if (selectorsChanged) ExclusionManager.setSelectors(next.excludedSelectors);
    if (paletteChanged) {
      setActivePalette(nextPalette);
      ensurePaletteVars();
    }
    if (selectorsChanged && started) ExclusionManager.releaseMatches();
    const enabledNow = !isDisabledHere();
    if (!enabledNow) {
      if (started) shutdown();
      debugLog('settings', 'theming paused for', hostname || 'this page');
      return;
    }
    if (!started) { start(); return; }
    if (!booted) {
      // The initial boot will compute policy and perform a full rescan.
      return;
    }
    if (modeChanged || paletteChanged) {
      if (paletteChanged) policy = Object.assign({}, policy, { version: policy.version + 1 });
      const resetHappened = runThemeCheck();
      if (!resetHappened) resetForPolicyChange();
    } else if (selectorsChanged) {
      queueFullRescan();
    }
  }
  function commitSettings(rawNext) {
    const prev = config;
    const next = normalizeSettings(rawNext);
    if (JSON.stringify(prev) === JSON.stringify(next)) return false;
    config = next;
    saveConfig();
    try { applySettingsChange(prev, next); } catch (err) { recordDiagError('applySettings', err); }
    notifySettingsChanged(prev, next);
    try { registerMenus(); } catch (_) { /* optional */ }
    debugLog('settings', 'updated', JSON.stringify({ mode: next.mode, preset: next.preset, enabled: next.enabled, siteDisabled: isDisabledHere() }));
    return true;
  }
  const SettingsManager = {
    get() { return cloneJson(config); },
    activePalette() { return Object.assign({}, activePalette); },
    update(patch) {
      const merged = Object.assign({}, config, patch || {});
      if (patch && patch.customColors) merged.customColors = Object.assign({}, config.customColors, patch.customColors);
      return commitSettings(merged);
    },
    replace(raw) { return commitSettings(raw); },
    reset() { return commitSettings(cloneJson(DEFAULT_CONFIG)); },
    subscribe(fn) { settingsSubscribers.add(fn); return () => settingsSubscribers.delete(fn); },
    exportSettings() { return JSON.stringify(config, null, 2); },
    importSettings(text) {
      try {
        const parsed = typeof text === 'string' ? JSON.parse(text) : text;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Settings JSON must be an object.');
        const before = config;
        const next = normalizeSettings(parsed);
        commitSettings(next);
        return { ok: true, changed: JSON.stringify(before) !== JSON.stringify(config), settings: cloneJson(config) };
      } catch (err) { recordDiagError('import', err); return { ok: false, error: errorMessage(err) }; }
    }
  };

  // ---------------------------------------------------------------------------
  // Lifecycle
  // ---------------------------------------------------------------------------
  let startAttempts = 0;

  function start() {
    if (started || isDisabledHere()) return;
    started = true;
    ExclusionManager.setSelectors(config.excludedSelectors);
    setActivePalette(resolvePalette(config));
    ensurePaletteVars();
    installPageHooks(pageWindow, document);
    installGlobalListeners();
    try { observer = new MutationObserver(batchedMutations); } catch (err) { observer = null; recordDiagError('observer', err); }
    attachSizeObserver();
    for (const record of rootRecords.values()) {
      if (record.isDoc && record.doc && record.doc.documentElement) {
        applyPaletteVariablesTo(record.doc.documentElement, activePalette, true);
        applyPolicyToDoc(record.doc);
      }
      record.observed = false;
      observeRecord(record);
      attachBaseStyle(record);
      if (lightLike()) attachLightStyle(record);
    }
    const docRec = ensureRoot(document, null);
    observeRecord(docRec);
    attachBaseStyle(docRec);
    if (lightLike()) attachLightStyle(docRec);
    attachRootEvents(document);
    armBoot();
  }

  function armBoot() {
    const mark = () => {
      if (booted) return;
      const html = document.documentElement;
      if (html) html.setAttribute(PREFIX + 'boot', '');
    };
    const attempt = () => {
      if (booted || !started) return;
      mark();
      if (document.documentElement && document.body) boot();
    };
    attempt();
    if (booted) return;
    try {
      bootObserver = new MutationObserver(attempt);
      bootObserver.observe(document, { childList: true, subtree: true });
    } catch (_) { /* fall through to polling */ }
    document.addEventListener('readystatechange', attempt, false);
    if (!bootObserver) {
      const poll = () => { if (booted || !started || ++startAttempts > 600) return; attempt(); setTimeout(poll, 25); };
      setTimeout(poll, 25);
    }
  }

  function boot() {
    if (booted || !started) return;
    const html = document.documentElement, body = document.body;
    if (!html || !body) return;
    booted = true;
    if (bootObserver) { try { bootObserver.disconnect(); } catch (_) { /* ignore */ } bootObserver = null; }
    html.removeAttribute(PREFIX + 'boot');
    ensurePaletteVars();
    const next = computePolicy();
    applyPolicy(next);
    const docRec = docRecord();
    if (docRec) {
      attachBaseStyle(docRec);
      if (lightLike()) attachLightStyle(docRec);
      rootDirty.add(docRec);
    }
    scanFrames(document, 0);
    scheduleFlush();
  }

  function shutdown() {
    if (!started) return;
    started = false; booted = false;
    if (observer) { try { observer.disconnect(); } catch (_) { /* ignore */ } }
    if (bootObserver) { try { bootObserver.disconnect(); } catch (_) { /* ignore */ } bootObserver = null; }
    if (themeTimer) { clearTimeout(themeTimer); themeTimer = 0; }
    if (resizeTimer) { clearTimeout(resizeTimer); resizeTimer = 0; }
    pendingForceRescan = false;
    work = []; dirty.clear(); rootDirty.clear(); flushScheduled = false;
    for (const el of Array.from(processed)) releaseElement(el);
    for (const record of rootRecords.values()) {
      detachLightStyle(record);
      if (record.baseMode === 'adopted' && baseSheet) {
        try { record.root.adoptedStyleSheets = (record.root.adoptedStyleSheets || []).filter(s => s !== baseSheet); } catch (_) { /* ignore */ }
      } else if (record.baseEl) {
        try { record.baseEl.remove(); } catch (_) { /* ignore */ }
      }
      record.baseMode = null; record.baseEl = null; record.observed = false;
      if (record.isDoc && record.doc) {
        const rootEl = record.doc.documentElement;
        if (rootEl) {
          try { rootEl.removeAttribute(attrName('theme')); rootEl.removeAttribute(PREFIX + 'boot'); } catch (_) { /* ignore */ }
          clearPaletteVariablesFrom(rootEl);
        }
      }
    }
    // Frames sharing a document with no record are handled defensively too.
    for (const frame of Array.from(document.querySelectorAll('iframe,frame'))) {
      try { if (frame.contentDocument) clearPaletteVariablesFrom(frame.contentDocument.documentElement); } catch (_) { /* cross-origin */ }
    }
    transitionProps = new WeakMap();
    transitioningCount = 0;
    if (frameScanTimer) { clearTimeout(frameScanTimer); frameScanTimer = 0; }
    cleanupPendingNoTrans();
  }

  function batchedMutations(mutations) {
    try { onMutations(mutations); }
    catch (err) { recordDiagError('mutationObserver', err); }
  }

  // ---------------------------------------------------------------------------
  // Tampermonkey menu
  // ---------------------------------------------------------------------------
  let menuIds = [];

  function registerMenus() {
    if (typeof GM_registerMenuCommand !== 'function') return;
    if (typeof GM_unregisterMenuCommand === 'function') {
      for (const id of menuIds) { try { GM_unregisterMenuCommand(id); } catch (_) { /* ignore */ } }
    }
    menuIds = [];
    const disabled = config.disabledHosts.some(hostMatches);
    const modeLabel = config.mode === 'blackout' ? 'Blackout' : 'Auto';
    const entries = [
      [disabled ? `Pure Black: enable on ${hostname || 'this site'}` : `Pure Black: disable on ${hostname || 'this site'}`, () => {
        if (hostname) SiteCompatibility.setHostEnabled(hostname, disabled);
      }],
      [`Pure Black: mode: ${modeLabel} (click for ${config.mode === 'blackout' ? 'Auto' : 'Blackout'})`, () => {
        SettingsManager.update({ mode: config.mode === 'blackout' ? 'auto' : 'blackout' });
      }],
      ['Pure Black: open settings dashboard', () => { DashboardManager.open(); }],
      ['Pure Black: re-scan this page now', () => {
        if (isDisabledHere()) return;
        if (!started) start(); else { scheduleThemeCheck(true, 0); }
      }]
    ];
    for (const [label, fn] of entries) {
      try { menuIds.push(GM_registerMenuCommand(label, fn)); } catch (_) { /* ignore */ }
    }
  }

  // ---------------------------------------------------------------------------
  function releaseElement(el, keepNoTrans) {
    const st = states.get(el);
    if (!st) return;
    for (const key in st.attrs) el.removeAttribute(attrName(key));
    st.attrs = Object.create(null);
    for (const prop in st.customOriginal) {
      const orig = st.customOriginal[prop];
      try {
        if (orig.value) el.style.setProperty(prop, orig.value, orig.priority);
        else el.style.removeProperty(prop);
      } catch (_) { /* ignore */ }
    }
    st.custom = Object.create(null);
    st.customOriginal = Object.create(null);
    st.lastStyle = el.getAttribute('style') === '' ? null : el.getAttribute('style');
    if (!keepNoTrans && el.hasAttribute(attrName('notrans'))) {
      el.removeAttribute(attrName('notrans'));
      pendingNoTrans.delete(el);
    }
    st.ctxValid = false;
    st.version = -1;
    st.accentBg = false;
    st.mediaBg = false;
    stopObservingSize(el, st);
    processed.delete(el);
  }

  function commitElement(el, st, nextAttrs, nextCustom) {
    let changed = false;
    const keys = new Set(Object.keys(st.attrs).concat(Object.keys(nextAttrs)));
    for (const key of keys) {
      const next = nextAttrs[key];
      if (st.attrs[key] === next) continue;
      changed = true;
    }
    for (const prop in st.custom) if (st.custom[prop] !== nextCustom[prop]) { changed = true; break; }
    for (const prop in nextCustom) if (st.custom[prop] !== nextCustom[prop]) { changed = true; break; }
    if (!changed) return false;

    beginNoTrans(el);
    for (const key of keys) {
      const next = nextAttrs[key];
      if (st.attrs[key] === next) continue;
      if (next == null) el.removeAttribute(attrName(key));
      else el.setAttribute(attrName(key), next);
    }
    const cprops = new Set(Object.keys(st.custom).concat(Object.keys(nextCustom)));
    for (const prop of cprops) {
      const next = nextCustom[prop];
      if (st.custom[prop] === next) continue;
      if (!(prop in st.customOriginal)) {
        st.customOriginal[prop] = { value: el.style.getPropertyValue(prop), priority: el.style.getPropertyPriority(prop) };
      }
      if (next == null) {
        const orig = st.customOriginal[prop];
        if (orig.value) el.style.setProperty(prop, orig.value, orig.priority); else el.style.removeProperty(prop);
        delete st.customOriginal[prop];
      } else {
        if (el.style.getPropertyValue(prop) !== next || el.style.getPropertyPriority(prop) !== 'important') el.style.setProperty(prop, next, 'important');
      }
    }
    for (const key in st.attrs) if (!(key in nextAttrs)) delete st.attrs[key];
    for (const key in nextAttrs) if (nextAttrs[key] != null) st.attrs[key] = nextAttrs[key];
    st.custom = Object.create(null);
    for (const prop in nextCustom) if (nextCustom[prop] != null) st.custom[prop] = nextCustom[prop];
    st.lastStyle = el.getAttribute('style') === '' ? null : el.getAttribute('style');
    if (Object.keys(st.attrs).length || Object.keys(st.custom).length) processed.add(el); else processed.delete(el);
    return true;
  }

  // ---------------------------------------------------------------------------
  // DashboardManager: Shadow-DOM settings UI, live preview and diagnostics
  // ---------------------------------------------------------------------------
  const DASHBOARD_CSS = `
:host{all:initial;color-scheme:dark;}
*,*::before,*::after{box-sizing:border-box;}
[hidden]{display:none !important;}
.pb-root{--pb-ui-bg:#0c1016;--pb-ui-panel:#121821;--pb-ui-elevated:#182130;--pb-ui-border:#2a3547;--pb-ui-text:#eef3fb;--pb-ui-muted:#9eabbf;--pb-ui-accent:#6ea8fe;--pb-ui-danger:#ff8b8b;position:fixed;inset:0;z-index:2147483647;pointer-events:none;font-family:Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;font-size:14px;line-height:1.45;color:var(--pb-ui-text);-webkit-font-smoothing:antialiased;}
.pb-fab{position:fixed;right:18px;bottom:18px;pointer-events:auto;width:44px;height:44px;border-radius:50%;border:1px solid var(--pb-ui-accent);background:rgba(12,16,22,.92);color:var(--pb-ui-text);box-shadow:0 8px 24px rgba(0,0,0,.45);cursor:pointer;display:flex;align-items:center;justify-content:center;font:700 12px/1 Inter,ui-sans-serif,system-ui,sans-serif;letter-spacing:.04em;transition:transform .15s ease,border-color .15s ease,background .15s ease;}
.pb-fab:hover{transform:translateY(-2px);background:#151d2b;border-color:#9cc2ff;}
.pb-fab:focus-visible,.pb-btn:focus-visible,.pb-icon-btn:focus-visible,.pb-tab:focus-visible,.pb-preset:focus-visible,.pb-chip-remove:focus-visible,.pb-root input:focus-visible,.pb-root select:focus-visible,.pb-root textarea:focus-visible{outline:2px solid var(--pb-ui-accent);outline-offset:2px;}
.pb-overlay{position:fixed;inset:0;pointer-events:auto;display:flex;align-items:center;justify-content:center;padding:18px;background:rgba(0,0,0,.58);backdrop-filter:blur(5px);}
.pb-panel{width:min(940px,100%);max-height:min(90vh,860px);display:flex;flex-direction:column;background:var(--pb-ui-panel);border:1px solid var(--pb-ui-border);border-radius:18px;box-shadow:0 26px 80px rgba(0,0,0,.62);overflow:hidden;outline:none;}
.pb-header{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;padding:18px 20px 14px;border-bottom:1px solid var(--pb-ui-border);}
.pb-header h2{margin:0;font-size:19px;line-height:1.2;font-weight:700;letter-spacing:-.01em;color:var(--pb-ui-text);}
.pb-sub{margin:4px 0 0;color:var(--pb-ui-muted);font-size:12.5px;}
.pb-icon-btn{pointer-events:auto;appearance:none;border:1px solid var(--pb-ui-border);background:var(--pb-ui-elevated);color:var(--pb-ui-text);width:34px;height:34px;border-radius:10px;cursor:pointer;font-size:15px;line-height:1;display:inline-flex;align-items:center;justify-content:center;}
.pb-icon-btn:hover{background:#223047;border-color:#41506a;}
.pb-tabs{display:flex;gap:4px;padding:8px 14px 0;border-bottom:1px solid var(--pb-ui-border);background:#0f141c;overflow-x:auto;}
.pb-tab{appearance:none;border:0;background:transparent;color:var(--pb-ui-muted);padding:9px 13px 10px;border-radius:9px 9px 0 0;cursor:pointer;font:600 13px/1.2 inherit;white-space:nowrap;border-bottom:2px solid transparent;}
.pb-tab:hover{color:var(--pb-ui-text);background:rgba(255,255,255,.04);}
.pb-tab[aria-selected="true"]{color:var(--pb-ui-text);border-bottom-color:var(--pb-ui-accent);background:rgba(110,168,254,.08);}
.pb-body{padding:16px 20px 20px;overflow:auto;flex:1;scrollbar-color:#3a4760 transparent;}
.pb-section{padding:14px 16px;border:1px solid var(--pb-ui-border);border-radius:13px;background:rgba(255,255,255,.018);margin-bottom:13px;}
.pb-section:last-child{margin-bottom:0;}
.pb-section h3{margin:0 0 8px;font-size:13.5px;font-weight:650;letter-spacing:.01em;color:var(--pb-ui-text);}
.pb-heading-row{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:8px;}
.pb-heading-row h3{margin:0;}
.pb-hint{margin:6px 0 9px;color:var(--pb-ui-muted);font-size:12px;}
.pb-pill{display:inline-flex;align-items:center;padding:3px 9px;border-radius:999px;border:1px solid var(--pb-ui-border);background:var(--pb-ui-elevated);color:var(--pb-ui-accent);font-size:11px;font-weight:650;letter-spacing:.02em;}
.pb-toggle-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:10px 18px;align-items:center;}
.pb-check{display:inline-flex;align-items:center;gap:8px;cursor:pointer;color:var(--pb-ui-text);font-size:13px;user-select:none;}
.pb-root input[type="checkbox"]{accent-color:var(--pb-ui-accent);width:16px;height:16px;margin:0;}
.pb-root input[type="checkbox"]:disabled{opacity:.45;cursor:not-allowed;}
.pb-inline{display:inline-flex;align-items:center;gap:8px;color:var(--pb-ui-muted);font-size:12.5px;}
.pb-root input[type="text"],.pb-root select,.pb-root textarea{appearance:none;background:#0c1118;color:var(--pb-ui-text);border:1px solid var(--pb-ui-border);border-radius:8px;padding:8px 10px;font:inherit;font-size:12.5px;min-width:0;}
.pb-root input[type="text"]{flex:1;}
.pb-root select{padding-right:28px;cursor:pointer;background-image:linear-gradient(45deg,transparent 50%,var(--pb-ui-muted) 50%),linear-gradient(135deg,var(--pb-ui-muted) 50%,transparent 50%);background-position:calc(100% - 15px) 52%,calc(100% - 10px) 52%;background-size:5px 5px,5px 5px;background-repeat:no-repeat;}
.pb-root textarea{width:100%;min-height:96px;resize:vertical;font-family:ui-monospace,SFMono-Regular,Consolas,"Liberation Mono",monospace;line-height:1.5;}
.pb-inline-form{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:8px 0;}
.pb-inline-form input[type="text"]{min-width:160px;}
.pb-presets{display:grid;grid-template-columns:repeat(auto-fit,minmax(165px,1fr));gap:9px;}
.pb-preset{appearance:none;text-align:left;border:1px solid var(--pb-ui-border);background:var(--pb-ui-elevated);color:var(--pb-ui-text);border-radius:11px;padding:11px 12px;cursor:pointer;display:flex;flex-direction:column;gap:4px;font:inherit;transition:border-color .15s ease,background .15s ease,transform .15s ease;}
.pb-preset:hover{transform:translateY(-1px);border-color:#465978;background:#1c283a;}
.pb-preset[aria-pressed="true"]{border-color:var(--pb-ui-accent);background:rgba(110,168,254,.13);box-shadow:inset 0 0 0 1px rgba(110,168,254,.28);}
.pb-preset-name{font-weight:650;font-size:13px;}
.pb-preset-tag{font-size:11.5px;color:var(--pb-ui-muted);line-height:1.35;}
.pb-colors{display:grid;grid-template-columns:repeat(auto-fit,minmax(245px,1fr));gap:9px 14px;}
.pb-color-row{display:flex;flex-direction:column;gap:4px;}
.pb-color-row label{font-size:12px;color:var(--pb-ui-muted);}
.pb-color-inputs{display:flex;align-items:center;gap:7px;}
.pb-root input[type="color"]{appearance:none;-webkit-appearance:none;width:38px;height:34px;padding:2px;border:1px solid var(--pb-ui-border);border-radius:8px;background:#0c1118;cursor:pointer;flex:0 0 auto;}
.pb-root input[type="color"]::-webkit-color-swatch-wrapper{padding:0;}
.pb-root input[type="color"]::-webkit-color-swatch{border:0;border-radius:5px;}
.pb-root input[type="color"]::-moz-color-swatch{border:0;border-radius:5px;}
.pb-color-inputs input[type="text"]{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:12px;}
.pb-preview{background:var(--pv-bg,#000);border:1px solid var(--pv-border,rgba(255,255,255,.16));border-radius:12px;padding:14px;color:var(--pv-fg,#f2f2f2);transition:background-color .15s ease,border-color .15s ease,color .15s ease;}
.pb-preview-card{background:var(--pv-surface,#000);border:1px solid var(--pv-border,rgba(255,255,255,.16));border-radius:10px;padding:14px;}
.pb-preview-top{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;margin-bottom:9px;}
.pb-preview-title{font-weight:650;color:var(--pv-fg,#f2f2f2);font-size:13.5px;}
.pb-preview-sub{color:var(--pv-fg2,#b0b0b0);font-size:12px;margin-top:2px;}
.pb-preview-dot{width:12px;height:12px;border-radius:50%;background:var(--pv-accent,#0d6efd);box-shadow:0 0 0 3px color-mix(in srgb,var(--pv-accent,#0d6efd) 22%,transparent);flex:0 0 auto;margin-top:2px;}
.pb-preview-text{margin:0 0 12px;color:var(--pv-fg,#f2f2f2);font-size:12.5px;}
.pb-preview-row{display:flex;align-items:center;gap:9px;flex-wrap:wrap;}
.pb-preview-btn{display:inline-flex;align-items:center;justify-content:center;padding:6px 11px;border-radius:15px;background:var(--pv-accent,#0d6efd);color:var(--pv-on-accent,#fff);font-size:11.5px;font-weight:650;}
.pb-preview-chip{display:inline-flex;align-items:center;padding:5px 10px;border:1px solid var(--pv-border,rgba(255,255,255,.16));border-radius:999px;color:var(--pv-fg2,#b0b0b0);font-size:11.5px;background:var(--pv-bg,#000);}
.pb-btn{appearance:none;pointer-events:auto;border:1px solid var(--pb-ui-border);background:var(--pb-ui-elevated);color:var(--pb-ui-text);padding:7px 11px;border-radius:8px;cursor:pointer;font:600 12px/1.2 inherit;white-space:nowrap;}
.pb-btn:hover{background:#223047;border-color:#41506a;}
.pb-btn-danger{border-color:rgba(255,139,139,.35);color:#ffc0c0;background:rgba(255,139,139,.08);}
.pb-btn-danger:hover{background:rgba(255,139,139,.16);border-color:rgba(255,139,139,.6);}
.pb-btn-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center;}
.pb-list{display:flex;flex-direction:column;gap:6px;margin-top:8px;}
.pb-list-item{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:7px 9px;border:1px solid var(--pb-ui-border);border-radius:8px;background:#0d131c;}
.pb-list-item code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:12px;color:var(--pb-ui-text);overflow-wrap:anywhere;}
.pb-chip-remove{appearance:none;border:1px solid transparent;background:transparent;color:var(--pb-ui-muted);cursor:pointer;font:600 11px/1.2 inherit;padding:4px 7px;border-radius:6px;flex:0 0 auto;}
.pb-chip-remove:hover{color:#ffc0c0;border-color:rgba(255,139,139,.35);background:rgba(255,139,139,.08);}
.pb-empty{color:var(--pb-ui-muted);font-size:12px;padding:2px 0;}
.pb-diag-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:8px;margin-top:9px;}
.pb-stat{border:1px solid var(--pb-ui-border);background:#0d131c;border-radius:9px;padding:8px 10px;min-width:0;}
.pb-stat-label{display:block;color:var(--pb-ui-muted);font-size:10.5px;text-transform:uppercase;letter-spacing:.05em;margin-bottom:2px;}
.pb-stat-value{display:block;color:var(--pb-ui-text);font-size:12px;font-weight:600;overflow-wrap:anywhere;}
.pb-issue-item{border:1px solid rgba(255,196,120,.32);background:rgba(255,196,120,.07);color:#ffe0b5;border-radius:8px;padding:8px 10px;font-size:12px;overflow-wrap:anywhere;}
.pb-error-item{border:1px solid rgba(255,139,139,.36);background:rgba(255,139,139,.08);color:#ffd0d0;border-radius:8px;padding:8px 10px;font-size:12px;overflow-wrap:anywhere;}
.pb-inspector-item{border:1px solid var(--pb-ui-border);border-radius:9px;background:#0d131c;padding:9px 10px;}
.pb-inspector-head{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;}
.pb-inspector-head code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:12px;color:var(--pb-ui-accent);}
.pb-inspector-text{font-size:12px;color:var(--pb-ui-muted);overflow-wrap:anywhere;}
.pb-inspector-colors{margin-top:5px;display:grid;gap:2px;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:11px;color:var(--pb-ui-muted);overflow-wrap:anywhere;}
.pb-inspector-flags{margin-top:5px;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:10.5px;color:#c6d5ef;overflow-wrap:anywhere;}
.pb-report{margin:8px 0 0;padding:10px 12px;border:1px solid var(--pb-ui-border);border-radius:9px;background:#080c12;color:#c8d5e8;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:11px;line-height:1.5;max-height:260px;overflow:auto;white-space:pre;tab-size:2;}
.pb-footer{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 20px;border-top:1px solid var(--pb-ui-border);background:#0f141c;flex-wrap:wrap;}
.pb-status{font-size:12px;color:var(--pb-ui-muted);min-height:16px;flex:1 1 180px;}
.pb-status.is-error{color:#ffb3b3;}
.pb-footer-actions{display:flex;gap:8px;flex-wrap:wrap;}
@media (max-width:640px){
 .pb-overlay{padding:0;align-items:flex-end;}
 .pb-panel{width:100%;max-height:92vh;border-radius:16px 16px 0 0;}
 .pb-header{padding:15px 16px 12px;}
 .pb-body{padding:13px 14px 16px;}
 .pb-footer{padding:10px 14px;}
}
@media (prefers-reduced-motion:reduce){
 .pb-fab,.pb-preset,.pb-preview{transition:none;}
}
`;

  const COLOR_FIELD_LABELS = {
    bg: 'Background', surface: 'Secondary background', text: 'Text',
    secondaryText: 'Secondary text', border: 'Border', accent: 'Accent'
  };
  const dashboardColorFields = [];
  let dashboardHost = null, dashboardRoot = null, dashboardPanel = null, dashboardOverlay = null, dashboardFab = null;
  let dashboardInitialized = false, dashboardOpen = false, dashboardTab = 'appearance';
  let dashboardInitTimer = 0, dashboardInitAttempts = 0;
  let dashboardStatusTimer = 0, dashboardDiagTimer = 0, dashboardColorTimer = 0;
  let dashboardDraftCustom = null, dashboardLastFocus = null, dashboardUnsubscribe = null;

  function dashboardQuery(selector) { return dashboardRoot ? dashboardRoot.querySelector(selector) : null; }
  function dashboardQueryAll(selector) { return dashboardRoot ? Array.from(dashboardRoot.querySelectorAll(selector)) : []; }

  function colorInputValue(value) {
    const c = parseColor(value);
    if (!c) return '#000000';
    const hex = v => Math.round(clamp01(v) * 255).toString(16).padStart(2, '0');
    return '#' + hex(c.r) + hex(c.g) + hex(c.b);
  }
  function paletteToColorMap(palette) {
    return {
      bg: palette.bg, surface: palette.surface, text: palette.text,
      secondaryText: palette.secondaryText, border: palette.border, accent: palette.accent
    };
  }
  function readableOn(color) {
    const c = parseColor(color) || BLACK;
    return contrast(c, WHITE) >= contrast(c, BLACK) ? '#ffffff' : '#000000';
  }
  function dashboardSetStatus(message, isError) {
    const el = dashboardQuery('[data-pb-role="status"]');
    if (!el) return;
    el.textContent = message || '';
    el.classList.toggle('is-error', !!isError);
    if (dashboardStatusTimer) { clearTimeout(dashboardStatusTimer); dashboardStatusTimer = 0; }
    if (message) {
      dashboardStatusTimer = setTimeout(() => {
        dashboardStatusTimer = 0;
        if (!el) return;
        el.textContent = ''; el.classList.remove('is-error');
      }, isError ? 8000 : 4000);
    }
  }
  function cancelDashboardColorDraft() {
    if (dashboardColorTimer) { clearTimeout(dashboardColorTimer); dashboardColorTimer = 0; }
    dashboardDraftCustom = null;
  }

  // Build the dashboard DOM with createElement/textContent instead of
  // innerHTML so it also works on sites enforcing Trusted Types CSP
  // (for example YouTube's require-trusted-types-for 'script').
  function dashboardSkeleton() {
    const node = (tag, attrs, ...children) => {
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
          for (const sub of child) if (sub != null && sub !== false) el.append(sub.nodeType ? sub : String(sub));
        } else el.append(child.nodeType ? child : String(child));
      }
      return el;
    };

    const presetCards = Object.keys(PRESET_DEFINITIONS).map(id => {
      const def = PRESET_DEFINITIONS[id];
      return node('button', { type: 'button', className: 'pb-preset', 'data-pb-preset': id, 'aria-pressed': 'false' },
        node('span', { className: 'pb-preset-name', text: def.label }),
        node('span', { className: 'pb-preset-tag', text: def.tagline })
      );
    });
    const colorRows = COLOR_FIELDS.map(field => {
      const label = COLOR_FIELD_LABELS[field];
      return node('div', { className: 'pb-color-row' },
        node('label', { for: 'pb-color-text-' + field, text: label }),
        node('div', { className: 'pb-color-inputs' },
          node('input', {
            type: 'color', id: 'pb-color-picker-' + field, 'data-pb-color-picker': field,
            'aria-label': label + ' picker'
          }),
          node('input', {
            type: 'text', id: 'pb-color-text-' + field, 'data-pb-color-text': field,
            spellcheck: 'false', autocomplete: 'off', 'aria-label': label + ' CSS color'
          })
        )
      );
    });

    const appearance = node('section', {
      id: 'pb-panel-appearance', role: 'tabpanel', 'aria-labelledby': 'pb-tab-appearance',
      'data-pb-panel': 'appearance'
    },
      node('div', { className: 'pb-section' },
        node('h3', { text: 'Theme policy' }),
        node('div', { className: 'pb-toggle-grid' },
          node('label', { className: 'pb-check' },
            node('input', { type: 'checkbox', 'data-pb-toggle': 'enabled' }),
            node('span', { text: 'Enable Pure Black globally' })
          ),
          node('label', { className: 'pb-inline', for: 'pb-mode-select' },
            'Mode',
            node('select', { id: 'pb-mode-select', 'data-pb-field': 'mode' },
              node('option', { value: 'auto', text: 'Auto (preserve native dark)' }),
              node('option', { value: 'blackout', text: 'Blackout (force dark palette)' }),
              node('option', { value: 'off', text: 'Off' })
            )
          )
        ),
        node('p', { className: 'pb-hint', 'data-pb-role': 'mode-hint' })
      ),
      node('div', { className: 'pb-section' },
        node('div', { className: 'pb-heading-row' },
          node('h3', { text: 'Preset' }),
          node('span', { className: 'pb-pill', 'data-pb-role': 'palette-badge' })
        ),
        node('div', { className: 'pb-presets', role: 'group', 'aria-label': 'Appearance presets' }, presetCards)
      ),
      node('div', { className: 'pb-section' },
        node('h3', { text: 'Custom colors' }),
        node('p', { className: 'pb-hint', text: 'Editing any color switches to a custom palette. Values accept hex, rgb(), hsl() or CSS color names.' }),
        node('div', { className: 'pb-colors' }, colorRows)
      ),
      node('div', { className: 'pb-section' },
        node('h3', { text: 'Live preview' }),
        node('div', { className: 'pb-preview', 'data-pb-preview': true },
          node('div', { className: 'pb-preview-card' },
            node('div', { className: 'pb-preview-top' },
              node('div', null,
                node('div', { className: 'pb-preview-title', 'data-pb-preview': 'title', text: 'Pure Black' }),
                node('div', { className: 'pb-preview-sub', text: 'Secondary text on the surface layer' })
              ),
              node('span', { className: 'pb-preview-dot', 'aria-hidden': 'true' })
            ),
            node('p', { className: 'pb-preview-text', text: 'Readable body text on the primary background.' }),
            node('div', { className: 'pb-preview-row' },
              node('span', { className: 'pb-preview-btn', text: 'Accent action' }),
              node('span', { className: 'pb-preview-chip', text: 'Bordered chip' })
            )
          )
        )
      )
    );

    const site = node('section', {
      id: 'pb-panel-site', role: 'tabpanel', 'aria-labelledby': 'pb-tab-site',
      'data-pb-panel': 'site', hidden: true
    },
      node('div', { className: 'pb-section' },
        node('h3', { text: 'This website' }),
        node('p', { className: 'pb-hint', 'data-pb-role': 'site-label' }),
        node('label', { className: 'pb-check' },
          node('input', { type: 'checkbox', 'data-pb-toggle': 'site-enabled' }),
          node('span', { 'data-pb-role': 'site-toggle-label', text: 'Enable on this site' })
        ),
        node('p', { className: 'pb-hint', 'data-pb-role': 'site-status' })
      ),
      node('div', { className: 'pb-section' },
        node('h3', { text: 'Website exclusions' }),
        node('p', { className: 'pb-hint', text: 'Hostnames where Pure Black stays off. Use *.example.com for subdomains.' }),
        node('div', { className: 'pb-inline-form' },
          node('input', {
            type: 'text', 'data-pb-field': 'host-input', placeholder: 'example.com',
            spellcheck: 'false', autocomplete: 'off', 'aria-label': 'Website to exclude'
          }),
          node('button', { type: 'button', className: 'pb-btn', 'data-pb-action': 'add-host', text: 'Add site' })
        ),
        node('div', { className: 'pb-list', 'data-pb-list': 'hosts' })
      ),
      node('div', { className: 'pb-section' },
        node('h3', { text: 'Element exclusions' }),
        node('p', { className: 'pb-hint', text: 'CSS selectors to leave untouched. Everything outside the selector is still themed.' }),
        node('div', { className: 'pb-inline-form' },
          node('input', {
            type: 'text', 'data-pb-field': 'selector-input', placeholder: '.brand-logo, #video-player',
            spellcheck: 'false', autocomplete: 'off', 'aria-label': 'CSS selector to exclude'
          }),
          node('button', { type: 'button', className: 'pb-btn', 'data-pb-action': 'add-selector', text: 'Add selector' })
        ),
        node('div', { className: 'pb-list', 'data-pb-list': 'selectors' })
      ),
      node('div', { className: 'pb-section' },
        node('h3', { text: 'Interface' }),
        node('label', { className: 'pb-check' },
          node('input', { type: 'checkbox', 'data-pb-toggle': 'floating' }),
          node('span', { text: 'Show floating settings button' })
        ),
        node('div', { className: 'pb-inline-form' },
          node('label', { className: 'pb-inline', for: 'pb-shortcut-input', text: 'Shortcut' }),
          node('input', {
            type: 'text', id: 'pb-shortcut-input', 'data-pb-field': 'shortcut', placeholder: 'Alt+Shift+B',
            spellcheck: 'false', autocomplete: 'off', 'aria-label': 'Dashboard keyboard shortcut'
          }),
          node('button', { type: 'button', className: 'pb-btn', 'data-pb-action': 'set-shortcut', text: 'Apply shortcut' })
        ),
        node('p', { className: 'pb-hint', text: 'Needs Ctrl, Alt or Meta plus a key, for example Alt+Shift+B or Ctrl+Alt+P.' })
      ),
      node('div', { className: 'pb-section' },
        node('h3', { text: 'Backup & restore' }),
        node('div', { className: 'pb-btn-row' },
          node('button', { type: 'button', className: 'pb-btn', 'data-pb-action': 'export-settings', text: 'Export settings' }),
          node('button', { type: 'button', className: 'pb-btn', 'data-pb-action': 'import-settings', text: 'Import settings' })
        ),
        node('p', { className: 'pb-hint', text: 'Export downloads a JSON file and fills the box below. Paste JSON here and choose Import to restore settings.' }),
        node('textarea', {
          'data-pb-field': 'settings-json', rows: '5', spellcheck: 'false',
          placeholder: 'Exported settings JSON appears here. Paste settings JSON to import.',
          'aria-label': 'Settings JSON'
        })
      )
    );

    const diagnostics = node('section', {
      id: 'pb-panel-diagnostics', role: 'tabpanel', 'aria-labelledby': 'pb-tab-diagnostics',
      'data-pb-panel': 'diagnostics', hidden: true
    },
      node('div', { className: 'pb-section' },
        node('div', { className: 'pb-heading-row' },
          node('h3', { text: 'Diagnostics' }),
          node('div', { className: 'pb-btn-row' },
            node('button', { type: 'button', className: 'pb-btn', 'data-pb-action': 'refresh-diag', text: 'Refresh' }),
            node('button', { type: 'button', className: 'pb-btn', 'data-pb-action': 'export-report', text: 'Export report' })
          )
        ),
        node('label', { className: 'pb-check' },
          node('input', { type: 'checkbox', 'data-pb-toggle': 'debug' }),
          node('span', { text: 'Debug mode (verbose console logging)' })
        ),
        node('p', { className: 'pb-hint', text: 'Local-only diagnostics. Console logging stays quiet unless debug mode is on.' }),
        node('div', { className: 'pb-diag-grid', 'data-pb-role': 'diag-summary' })
      ),
      node('div', { className: 'pb-section' },
        node('h3', { text: 'Compatibility reports' }),
        node('p', { className: 'pb-hint', text: 'Browser security boundaries and site-level notes detected on this page.' }),
        node('div', { className: 'pb-list', 'data-pb-list': 'issues' })
      ),
      node('div', { className: 'pb-section' },
        node('h3', { text: 'Errors' }),
        node('div', { className: 'pb-list', 'data-pb-list': 'errors' })
      ),
      node('div', { className: 'pb-section' },
        node('h3', { text: 'Modified element inspector' }),
        node('div', { className: 'pb-inline-form' },
          node('input', {
            type: 'text', 'data-pb-field': 'inspector-filter',
            placeholder: 'Filter by tag, id, class or text', spellcheck: 'false', autocomplete: 'off',
            'aria-label': 'Filter modified elements'
          }),
          node('button', { type: 'button', className: 'pb-btn', 'data-pb-action': 'refresh-diag', text: 'Inspect' })
        ),
        node('div', { className: 'pb-list pb-inspector', 'data-pb-list': 'inspector' })
      ),
      node('div', { className: 'pb-section' },
        node('h3', { text: 'Raw report' }),
        node('pre', { className: 'pb-report', 'data-pb-field': 'report-json', tabindex: '0' })
      )
    );

    const style = node('style', { text: DASHBOARD_CSS });
    const root = node('div', { className: 'pb-root' },
      node('button', {
        type: 'button', className: 'pb-fab', 'data-pb-action': 'open',
        'aria-label': 'Open Pure Black settings', title: 'Pure Black settings (Alt+Shift+B)',
        'aria-expanded': 'false', text: 'PB'
      }),
      node('div', { className: 'pb-overlay', 'data-open': 'false', hidden: true },
        node('section', {
          className: 'pb-panel', role: 'dialog', 'aria-modal': 'true',
          'aria-labelledby': 'pb-dialog-title', tabindex: '-1'
        },
          node('header', { className: 'pb-header' },
            node('div', null,
              node('h2', { id: 'pb-dialog-title', text: 'Pure Black' }),
              node('p', { className: 'pb-sub', text: 'Appearance, exclusions and diagnostics' })
            ),
            node('button', {
              type: 'button', className: 'pb-icon-btn', 'data-pb-action': 'close',
              'aria-label': 'Close settings', title: 'Close (Escape)', text: '\u2715'
            })
          ),
          node('div', { className: 'pb-tabs', role: 'tablist', 'aria-label': 'Settings sections' },
            node('button', {
              type: 'button', className: 'pb-tab', role: 'tab', id: 'pb-tab-appearance',
              'aria-controls': 'pb-panel-appearance', 'aria-selected': 'true',
              'data-pb-tab': 'appearance', text: 'Appearance'
            }),
            node('button', {
              type: 'button', className: 'pb-tab', role: 'tab', id: 'pb-tab-site',
              'aria-controls': 'pb-panel-site', 'aria-selected': 'false', tabindex: '-1',
              'data-pb-tab': 'site', text: 'Site & exclusions'
            }),
            node('button', {
              type: 'button', className: 'pb-tab', role: 'tab', id: 'pb-tab-diagnostics',
              'aria-controls': 'pb-panel-diagnostics', 'aria-selected': 'false', tabindex: '-1',
              'data-pb-tab': 'diagnostics', text: 'Diagnostics'
            })
          ),
          node('div', { className: 'pb-body' }, appearance, site, diagnostics),
          node('footer', { className: 'pb-footer' },
            node('span', { className: 'pb-status', 'data-pb-role': 'status', role: 'status', 'aria-live': 'polite' }),
            node('div', { className: 'pb-footer-actions' },
              node('button', { type: 'button', className: 'pb-btn pb-btn-danger', 'data-pb-action': 'reset', text: 'Reset settings' })
            )
          )
        )
      )
    );
    return [style, root];
  }

  function renderDashboardPreview(palette) {
    const preview = dashboardQuery('[data-pb-preview]');
    if (!preview) return;
    preview.style.setProperty('--pv-bg', palette.bg);
    preview.style.setProperty('--pv-surface', palette.surface);
    preview.style.setProperty('--pv-fg', palette.text);
    preview.style.setProperty('--pv-fg2', palette.secondaryText);
    preview.style.setProperty('--pv-border', palette.border);
    preview.style.setProperty('--pv-accent', palette.accent);
    preview.style.setProperty('--pv-on-accent', readableOn(palette.accent));
    const title = dashboardQuery('[data-pb-preview="title"]');
    if (title) title.textContent = palette.custom ? 'Custom palette preview' : palette.label + ' preview';
  }

  function renderDashboardColorInputs(palette) {
    const active = dashboardRoot ? dashboardRoot.activeElement : null;
    const colors = paletteToColorMap(palette);
    for (const field of COLOR_FIELDS) {
      const text = dashboardQuery('[data-pb-color-text="' + field + '"]');
      const picker = dashboardQuery('[data-pb-color-picker="' + field + '"]');
      const value = colors[field];
      if (text && (!dashboardDraftCustom || active !== text)) text.value = value;
      if (picker) picker.value = colorInputValue(value);
    }
  }

  function renderDashboardList(kind, items) {
    const container = dashboardQuery('[data-pb-list="' + kind + '"]');
    if (!container) return;
    container.textContent = '';
    if (!items.length) {
      const empty = document.createElement('span');
      empty.className = 'pb-empty';
      empty.textContent = kind === 'hosts' ? 'No website exclusions.' : 'No element exclusions.';
      container.appendChild(empty);
      return;
    }
    for (const item of items) {
      const row = document.createElement('div');
      row.className = 'pb-list-item';
      const code = document.createElement('code');
      code.textContent = item;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'pb-chip-remove';
      button.dataset.pbAction = kind === 'hosts' ? 'remove-host' : 'remove-selector';
      button.dataset.pbValue = item;
      button.textContent = 'Remove';
      button.setAttribute('aria-label', 'Remove ' + item);
      row.append(code, button);
      container.appendChild(row);
    }
  }

  function renderDashboardMessages(listName, entries, emptyText, itemClass) {
    const container = dashboardQuery('[data-pb-list="' + listName + '"]');
    if (!container) return;
    container.textContent = '';
    if (!entries.length) {
      const empty = document.createElement('span');
      empty.className = 'pb-empty'; empty.textContent = emptyText;
      container.appendChild(empty);
      return;
    }
    for (const entry of entries) {
      const item = document.createElement('div');
      item.className = itemClass;
      item.textContent = entry;
      container.appendChild(item);
    }
  }

  function renderDashboardInspector() {
    const container = dashboardQuery('[data-pb-list="inspector"]');
    if (!container) return;
    const filter = dashboardQuery('[data-pb-field="inspector-filter"]');
    const items = DiagnosticsManager.inspector(filter ? filter.value : '', 30);
    container.textContent = '';
    if (!items.length) {
      const empty = document.createElement('span');
      empty.className = 'pb-empty';
      empty.textContent = 'No modified elements match this filter yet.';
      container.appendChild(empty);
      return;
    }
    for (const item of items) {
      const card = document.createElement('div');
      card.className = 'pb-inspector-item';
      const head = document.createElement('div');
      head.className = 'pb-inspector-head';
      const label = document.createElement('code');
      label.textContent = item.label;
      head.appendChild(label);
      if (item.text) {
        const text = document.createElement('span');
        text.className = 'pb-inspector-text';
        text.textContent = '“' + item.text + '”';
        head.appendChild(text);
      }
      card.appendChild(head);
      const colors = document.createElement('div');
      colors.className = 'pb-inspector-colors';
      for (const [name, before, after] of [
        ['Background', item.original.background, item.current.background],
        ['Text', item.original.color, item.current.color],
        ['Border', item.original.border, item.current.border]
      ]) {
        const line = document.createElement('div');
        line.textContent = name + ': ' + (before || '—') + ' → ' + (after || '—');
        colors.appendChild(line);
      }
      card.appendChild(colors);
      const flags = item.flags.concat(item.custom);
      if (flags.length) {
        const meta = document.createElement('div');
        meta.className = 'pb-inspector-flags';
        meta.textContent = flags.join('  ');
        card.appendChild(meta);
      }
      container.appendChild(card);
    }
  }

  function renderDashboardDiagnostics() {
    if (!dashboardRoot) return;
    const report = DiagnosticsManager.report();
    const grid = dashboardQuery('[data-pb-role="diag-summary"]');
    if (grid) {
      grid.textContent = '';
      const stats = [
        ['Hostname', report.hostname || '(local page)'],
        ['Detected theme', report.theme.detected],
        ['Policy / attr', report.theme.policy + ' / ' + report.theme.appliedTheme],
        ['Palette', report.theme.palette],
        ['Processed (passes)', String(report.counts.processed)],
        ['Modified elements', String(report.counts.modified)],
        ['Skipped', report.counts.skipped + ' total'],
        ['Exclusions', report.settings.disabledHosts.length + ' sites / ' + report.settings.excludedSelectors.length + ' selectors'],
        ['Site enabled', report.settings.siteEnabled ? 'yes' : 'no'],
        ['Observer', report.observer.callbacks + ' callbacks / ' + report.observer.mutations + ' mutations'],
        ['Pass timing', report.performance.lastProcessingMs + ' ms last / ' + report.performance.averagePassMs + ' ms avg / ' + report.performance.maxProcessingMs + ' ms max'],
        ['Rescans / theme checks', report.performance.fullRescans + ' / ' + report.performance.themeChecks],
        ['Roots / frames', report.performance.trackedRoots + ' / ' + report.compatibility.frames.sameOrigin + ' same-origin, ' + report.compatibility.frames.crossOrigin + ' cross-origin, ' + report.compatibility.frames.restricted + ' restricted'],
        ['Compatibility issues / errors', report.compatibility.issues.length + ' / ' + report.errors.length]
      ];
      for (const [label, value] of stats) {
        const box = document.createElement('div');
        box.className = 'pb-stat';
        const l = document.createElement('span');
        l.className = 'pb-stat-label'; l.textContent = label;
        const v = document.createElement('span');
        v.className = 'pb-stat-value'; v.textContent = value;
        box.append(l, v);
        grid.appendChild(box);
      }
    }
    const issues = report.compatibility.issues.map(issue =>
      issue.message + ' (count: ' + issue.count + ', first seen: ' + issue.firstSeen + ')');
    renderDashboardMessages('issues', issues, 'No compatibility issues detected on this page.', 'pb-issue-item');
    const errors = report.errors.map(entry => {
      const when = entry.lastTime || entry.time || '';
      return '[' + entry.scope + '] ' + entry.message + (entry.count > 1 ? ' (x' + entry.count + ')' : '') + (when ? ' — ' + when : '');
    });
    renderDashboardMessages('errors', errors, 'No errors recorded.', 'pb-error-item');
    renderDashboardInspector();
    const raw = dashboardQuery('[data-pb-field="report-json"]');
    if (raw) raw.textContent = JSON.stringify(report, null, 2);
  }

  function syncDashboardDiagnosticsTimer() {
    if (dashboardDiagTimer) { clearInterval(dashboardDiagTimer); dashboardDiagTimer = 0; }
    if (dashboardInitialized && dashboardOpen && dashboardTab === 'diagnostics') {
      dashboardDiagTimer = setInterval(() => {
        if (!dashboardOpen || dashboardTab !== 'diagnostics') return;
        renderDashboardDiagnostics();
      }, 2000);
    }
  }

  function selectDashboardTab(name) {
    if (!dashboardRoot) return;
    dashboardTab = (name === 'site' || name === 'diagnostics') ? name : 'appearance';
    for (const tab of dashboardQueryAll('[data-pb-tab]')) {
      const selected = tab.dataset.pbTab === dashboardTab;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
    }
    for (const panel of dashboardQueryAll('[data-pb-panel]')) {
      panel.hidden = panel.dataset.pbPanel !== dashboardTab;
    }
    if (dashboardTab === 'diagnostics') renderDashboardDiagnostics();
    syncDashboardDiagnosticsTimer();
  }

  function syncDashboardFromSettings() {
    if (!dashboardRoot) return;
    const rootEl = dashboardQuery('.pb-root');
    if (rootEl && isValidColorValue(activePalette.accent)) rootEl.style.setProperty('--pb-ui-accent', activePalette.accent);

    const enabled = dashboardQuery('[data-pb-toggle="enabled"]');
    if (enabled) enabled.checked = !!config.enabled;
    const mode = dashboardQuery('[data-pb-field="mode"]');
    if (mode && (!dashboardRoot || dashboardRoot.activeElement !== mode)) mode.value = config.mode;
    const modeHint = dashboardQuery('[data-pb-role="mode-hint"]');
    if (modeHint) {
      let hint = config.mode === 'blackout'
        ? 'Forces the dark palette on every page, including native dark sites.'
        : config.mode === 'off'
          ? 'Theming is off; presets and settings remain saved.'
          : 'Preserves pages with native dark themes and converts light pages.';
      if (!config.enabled) hint += ' Globally disabled in Appearance.';
      modeHint.textContent = hint;
    }

    const palette = activePalette;
    const badge = dashboardQuery('[data-pb-role="palette-badge"]');
    if (badge) badge.textContent = palette.custom ? 'Custom palette' : palette.label + ' preset';
    for (const button of dashboardQueryAll('[data-pb-preset]')) {
      const active = !palette.custom && config.preset === button.dataset.pbPreset;
      button.setAttribute('aria-pressed', String(active));
      button.classList.toggle('is-active', active);
    }
    renderDashboardColorInputs(palette);
    renderDashboardPreview(palette);

    const siteEnabled = dashboardQuery('[data-pb-toggle="site-enabled"]');
    const siteLabel = dashboardQuery('[data-pb-role="site-label"]');
    const siteToggleLabel = dashboardQuery('[data-pb-role="site-toggle-label"]');
    const siteStatus = dashboardQuery('[data-pb-role="site-status"]');
    const canToggleSite = !!hostname;
    const disabledByHost = config.disabledHosts.some(pattern => hostMatches(pattern));
    if (siteEnabled) {
      siteEnabled.disabled = !canToggleSite;
      siteEnabled.checked = canToggleSite && !disabledByHost;
    }
    if (siteLabel) siteLabel.textContent = hostname ? 'Current site: ' + hostname : 'No hostname is available for this page.';
    if (siteToggleLabel) siteToggleLabel.textContent = hostname ? 'Enable Pure Black on ' + hostname : 'Website toggle unavailable';
    if (siteStatus) {
      siteStatus.textContent = !config.enabled ? 'Status: disabled globally.' :
        config.mode === 'off' ? 'Status: mode is set to Off.' :
        disabledByHost ? 'Status: disabled on this website by an exclusion.' :
        'Status: active on this website.';
    }

    renderDashboardList('hosts', config.disabledHosts);
    renderDashboardList('selectors', config.excludedSelectors);

    const floating = dashboardQuery('[data-pb-toggle="floating"]');
    if (floating) floating.checked = config.floatingButton !== false;
    const debug = dashboardQuery('[data-pb-toggle="debug"]');
    if (debug) debug.checked = config.debug === true;
    const shortcut = dashboardQuery('[data-pb-field="shortcut"]');
    if (shortcut && (!dashboardRoot || dashboardRoot.activeElement !== shortcut)) shortcut.value = config.shortcut;

    if (dashboardFab) {
      dashboardFab.hidden = config.floatingButton === false;
      dashboardFab.setAttribute('aria-expanded', String(dashboardOpen));
      dashboardFab.title = 'Pure Black settings (' + config.shortcut + ')';
    }
    if (dashboardOpen && dashboardTab === 'diagnostics') renderDashboardDiagnostics();
  }

  function ensureDashboardHostAttached() {
    if (!dashboardHost || !document.body) return;
    if (dashboardHost.parentNode !== document.body) document.body.appendChild(dashboardHost);
  }

  function openDashboard() {
    if (!dashboardInitialized) initDashboard();
    if (!dashboardRoot) return;
    ensureDashboardHostAttached();
    if (dashboardOpen) return;
    dashboardLastFocus = (dashboardRoot.activeElement || document.activeElement || null);
    dashboardOpen = true;
    if (dashboardOverlay) { dashboardOverlay.hidden = false; dashboardOverlay.setAttribute('data-open', 'true'); }
    syncDashboardFromSettings();
    selectDashboardTab(dashboardTab);
    if (dashboardFab) dashboardFab.setAttribute('aria-expanded', 'true');
    if (dashboardPanel) { try { dashboardPanel.focus({ preventScroll: true }); } catch (_) { try { dashboardPanel.focus(); } catch (__) { /* ignore */ } } }
    syncDashboardDiagnosticsTimer();
  }

  function closeDashboard() {
    if (!dashboardOpen) return;
    dashboardOpen = false;
    if (dashboardOverlay) { dashboardOverlay.hidden = true; dashboardOverlay.setAttribute('data-open', 'false'); }
    if (dashboardFab) dashboardFab.setAttribute('aria-expanded', 'false');
    if (dashboardDiagTimer) { clearInterval(dashboardDiagTimer); dashboardDiagTimer = 0; }
    const previous = dashboardLastFocus;
    dashboardLastFocus = null;
    if (previous && previous.isConnected && typeof previous.focus === 'function') {
      try { previous.focus({ preventScroll: true }); } catch (_) { try { previous.focus(); } catch (__) { /* ignore */ } }
    }
  }

  function dashboardEventKey(e) {
    if (e.code) {
      let m = /^Key([A-Z])$/.exec(e.code);
      if (m) return m[1].toLowerCase();
      m = /^Digit(\d)$/.exec(e.code);
      if (m) return m[1];
      if (/^F(?:[1-9]|1[0-2])$/.test(e.code)) return e.code.toLowerCase();
      if (e.code === 'Space') return 'space';
    }
    let key = String(e.key || '').toLowerCase();
    if (key === ' ') return 'space';
    if (key === 'esc') return 'escape';
    return key;
  }
  function dashboardShortcutMatches(e) {
    const mods = parseShortcut(config.shortcut);
    if (!mods) return false;
    return !!e.ctrlKey === mods.ctrl && !!e.altKey === mods.alt &&
      !!e.shiftKey === mods.shift && !!e.metaKey === mods.meta &&
      dashboardEventKey(e) === mods.key;
  }
  function trapDashboardFocus(e) {
    if (!dashboardOpen || !dashboardPanel) return;
    const focusables = Array.from(dashboardPanel.querySelectorAll(
      'button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[href],[tabindex]:not([tabindex="-1"])'
    )).filter(el => !el.hidden && el.tabIndex !== -1 && el.getClientRects().length > 0);
    if (!focusables.length) { e.preventDefault(); try { dashboardPanel.focus({ preventScroll: true }); } catch (_) { /* ignore */ } return; }
    const active = dashboardRoot.activeElement;
    const index = focusables.indexOf(active);
    if (e.shiftKey) {
      if (index <= 0) { e.preventDefault(); focusables[focusables.length - 1].focus(); }
    } else if (index === -1 || index === focusables.length - 1) {
      e.preventDefault(); focusables[0].focus();
    }
  }
  function onDashboardGlobalKeyDown(e) {
    if (e.isComposing) return;
    if (dashboardOpen && e.key === 'Escape') {
      e.preventDefault(); e.stopPropagation(); closeDashboard(); return;
    }
    if (dashboardOpen && e.key === 'Tab') { trapDashboardFocus(e); return; }
    if (dashboardShortcutMatches(e)) {
      e.preventDefault(); e.stopPropagation();
      if (dashboardOpen) closeDashboard(); else openDashboard();
    }
  }

  function applyDashboardShortcut() {
    const input = dashboardQuery('[data-pb-field="shortcut"]');
    if (!input) return;
    const raw = input.value.trim();
    const normalized = normalizeShortcut(raw);
    if (!normalized) {
      input.value = config.shortcut;
      dashboardSetStatus('Shortcut needs Ctrl, Alt or Meta plus a key (for example Alt+Shift+B).', true);
      return;
    }
    input.value = normalized;
    if (normalized === config.shortcut) { dashboardSetStatus('Shortcut is already ' + normalized + '.'); return; }
    SettingsManager.update({ shortcut: normalized });
    dashboardSetStatus('Dashboard shortcut set to ' + normalized + '.');
  }
  function addDashboardHost() {
    const input = dashboardQuery('[data-pb-field="host-input"]');
    if (!input) return;
    const value = normalizeHostPattern(input.value);
    if (!value) { dashboardSetStatus('Enter a valid hostname such as example.com.', true); return; }
    if (config.disabledHosts.includes(value)) { dashboardSetStatus(value + ' is already excluded.'); return; }
    SettingsManager.update({ disabledHosts: config.disabledHosts.concat(value) });
    input.value = '';
    dashboardSetStatus('Added website exclusion: ' + value + '.');
  }
  function addDashboardSelector() {
    const input = dashboardQuery('[data-pb-field="selector-input"]');
    if (!input) return;
    const value = input.value.trim();
    if (!value || !isValidSelectorText(value)) { dashboardSetStatus('Enter a valid CSS selector.', true); return; }
    if (config.excludedSelectors.includes(value)) { dashboardSetStatus('That selector is already excluded.'); return; }
    SettingsManager.update({ excludedSelectors: config.excludedSelectors.concat(value) });
    input.value = '';
    dashboardSetStatus('Added element exclusion: ' + value + '.');
  }
  function exportDashboardSettings() {
    const text = SettingsManager.exportSettings();
    const box = dashboardQuery('[data-pb-field="settings-json"]');
    if (box) box.value = text;
    ExportManager.download('pure-black-settings.json', text);
    dashboardSetStatus('Settings exported to JSON.');
  }
  function importDashboardSettings() {
    const box = dashboardQuery('[data-pb-field="settings-json"]');
    if (!box || !box.value.trim()) { dashboardSetStatus('Paste exported settings JSON into the box first.', true); return; }
    cancelDashboardColorDraft();
    const result = SettingsManager.importSettings(box.value);
    if (!result.ok) { dashboardSetStatus('Import failed: ' + result.error, true); return; }
    dashboardSetStatus(result.changed ? 'Settings imported and applied.' : 'Imported settings are already active.');
  }
  function exportDashboardReport() {
    const text = DiagnosticsManager.exportReport();
    const raw = dashboardQuery('[data-pb-field="report-json"]');
    if (raw) raw.textContent = text;
    ExportManager.download('pure-black-report-' + (hostname || 'local') + '.json', text);
    dashboardSetStatus('Diagnostics report exported to JSON.');
  }

  function commitDashboardColorDraft() {
    if (dashboardColorTimer) { clearTimeout(dashboardColorTimer); dashboardColorTimer = 0; }
    if (!dashboardDraftCustom) return;
    const colors = Object.assign({}, dashboardDraftCustom);
    dashboardDraftCustom = null;
    SettingsManager.update({ preset: 'custom', customColors: colors });
    dashboardSetStatus('Custom palette applied.');
  }
  function dashboardColorInput(input) {
    const field = input.dataset.pbColorText || input.dataset.pbColorPicker;
    if (!field || !COLOR_FIELDS.includes(field)) return;
    const value = input.value.trim();
    if (!isValidColorValue(value)) return;
    if (!dashboardDraftCustom) {
      const base = config.preset === 'custom' ? config.customColors : paletteToColorMap(activePalette);
      dashboardDraftCustom = Object.assign({}, base);
    }
    dashboardDraftCustom[field] = value;
    const text = dashboardQuery('[data-pb-color-text="' + field + '"]');
    const picker = dashboardQuery('[data-pb-color-picker="' + field + '"]');
    if (input === picker && text) text.value = value;
    if (input === text && picker) picker.value = colorInputValue(value);
    renderDashboardPreview(resolvePalette({ preset: 'custom', customColors: dashboardDraftCustom }));
    if (dashboardColorTimer) clearTimeout(dashboardColorTimer);
    dashboardColorTimer = setTimeout(() => { dashboardColorTimer = 0; commitDashboardColorDraft(); }, 90);
  }
  function dashboardColorCommitted(input) {
    const field = input.dataset.pbColorText || input.dataset.pbColorPicker;
    if (!field || !COLOR_FIELDS.includes(field)) return;
    const value = input.value.trim();
    if (!isValidColorValue(value)) {
      cancelDashboardColorDraft();
      syncDashboardFromSettings();
      const activeValue = paletteToColorMap(activePalette)[field];
      const text = dashboardQuery('[data-pb-color-text="' + field + '"]');
      const picker = dashboardQuery('[data-pb-color-picker="' + field + '"]');
      if (text) text.value = activeValue;
      if (picker) picker.value = colorInputValue(activeValue);
      dashboardSetStatus('Invalid color value. Use hex, rgb(), hsl() or a CSS color name.', true);
      return;
    }
    dashboardColorInput(input);
    commitDashboardColorDraft();
  }

  function onDashboardClick(e) {
    const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
    let target = path && path.length ? path[0] : e.target;
    if (!target || target.nodeType !== 1) return;
    if (target === dashboardOverlay) { closeDashboard(); return; }
    const tabButton = target.closest('[data-pb-tab]');
    if (tabButton) { selectDashboardTab(tabButton.dataset.pbTab); return; }
    const presetButton = target.closest('[data-pb-preset]');
    if (presetButton) {
      cancelDashboardColorDraft();
      const preset = presetButton.dataset.pbPreset;
      if (Object.prototype.hasOwnProperty.call(PRESET_DEFINITIONS, preset)) {
        if (config.preset !== preset) SettingsManager.update({ preset });
        else syncDashboardFromSettings();
        dashboardSetStatus(PRESET_DEFINITIONS[preset].label + ' preset applied.');
      }
      return;
    }
    const actionButton = target.closest('[data-pb-action]');
    if (!actionButton) return;
    const action = actionButton.dataset.pbAction;
    if (action === 'open') { openDashboard(); return; }
    if (action === 'close') { closeDashboard(); return; }
    if (action === 'add-host') { addDashboardHost(); return; }
    if (action === 'remove-host') {
      const value = actionButton.dataset.pbValue || '';
      SettingsManager.update({ disabledHosts: config.disabledHosts.filter(pattern => pattern !== value) });
      dashboardSetStatus('Removed website exclusion: ' + value + '.');
      return;
    }
    if (action === 'add-selector') { addDashboardSelector(); return; }
    if (action === 'remove-selector') {
      const value = actionButton.dataset.pbValue || '';
      SettingsManager.update({ excludedSelectors: config.excludedSelectors.filter(selector => selector !== value) });
      dashboardSetStatus('Removed element exclusion: ' + value + '.');
      return;
    }
    if (action === 'set-shortcut') { applyDashboardShortcut(); return; }
    if (action === 'export-settings') { exportDashboardSettings(); return; }
    if (action === 'import-settings') { importDashboardSettings(); return; }
    if (action === 'reset') {
      cancelDashboardColorDraft();
      SettingsManager.reset();
      dashboardSetStatus('Settings reset to defaults.');
      return;
    }
    if (action === 'refresh-diag') { renderDashboardDiagnostics(); return; }
    if (action === 'export-report') { exportDashboardReport(); return; }
  }

  function onDashboardInput(e) {
    const target = e.target;
    if (!target || target.nodeType !== 1) return;
    if (target.matches('[data-pb-color-text],[data-pb-color-picker]')) { dashboardColorInput(target); return; }
    if (target.matches('[data-pb-field="inspector-filter"]')) renderDashboardInspector();
  }

  function onDashboardChange(e) {
    const target = e.target;
    if (!target || target.nodeType !== 1) return;
    if (target.matches('[data-pb-color-text],[data-pb-color-picker]')) { dashboardColorCommitted(target); return; }
    if (target.matches('[data-pb-field="shortcut"]')) { applyDashboardShortcut(); return; }
    if (target.matches('[data-pb-toggle="enabled"]')) {
      SettingsManager.update({ enabled: target.checked });
      dashboardSetStatus(target.checked ? 'Pure Black enabled globally.' : 'Pure Black disabled globally.');
      return;
    }
    if (target.matches('[data-pb-field="mode"]')) {
      SettingsManager.update({ mode: target.value });
      dashboardSetStatus('Mode set to ' + target.value + '.');
      return;
    }
    if (target.matches('[data-pb-toggle="site-enabled"]')) {
      const enabledHere = target.checked;
      SiteCompatibility.setHostEnabled(hostname, enabledHere);
      dashboardSetStatus(enabledHere ? 'Enabled on ' + (hostname || 'this site') + '.' : 'Disabled on ' + (hostname || 'this site') + '.');
      return;
    }
    if (target.matches('[data-pb-toggle="floating"]')) {
      SettingsManager.update({ floatingButton: target.checked });
      dashboardSetStatus(target.checked ? 'Floating button shown.' : 'Floating button hidden; use ' + config.shortcut + ' to open settings.');
      return;
    }
    if (target.matches('[data-pb-toggle="debug"]')) {
      SettingsManager.update({ debug: target.checked });
      dashboardSetStatus(target.checked ? 'Debug logging enabled.' : 'Debug logging disabled.');
    }
  }

  function onDashboardKeyDown(e) {
    const target = e.target;
    if (!target || target.nodeType !== 1) return;
    if (e.key === 'Enter' && target.matches('[data-pb-field="host-input"]')) { e.preventDefault(); addDashboardHost(); return; }
    if (e.key === 'Enter' && target.matches('[data-pb-field="selector-input"]')) { e.preventDefault(); addDashboardSelector(); return; }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      const tab = target.closest('[data-pb-tab]');
      if (!tab) return;
      e.preventDefault();
      const tabs = dashboardQueryAll('[data-pb-tab]');
      const index = tabs.indexOf(tab);
      if (index === -1) return;
      const next = tabs[(index + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
      if (next) { selectDashboardTab(next.dataset.pbTab); try { next.focus(); } catch (_) { /* ignore */ } }
    }
  }

  function initDashboard() {
    if (dashboardInitialized) return;
    if (!document.body || !document.documentElement) {
      if (dashboardInitTimer || dashboardInitAttempts > 2500) return;
      try {
        document.addEventListener('DOMContentLoaded', () => { if (!dashboardInitialized) initDashboard(); }, { once: true });
      } catch (_) { /* ignore */ }
      dashboardInitTimer = setInterval(() => {
        dashboardInitAttempts++;
        if (dashboardInitialized || dashboardInitAttempts > 2500) {
          clearInterval(dashboardInitTimer); dashboardInitTimer = 0; return;
        }
        if (document.body && document.documentElement) {
          clearInterval(dashboardInitTimer); dashboardInitTimer = 0;
          initDashboard();
        }
      }, 20);
      return;
    }
    if (dashboardInitTimer) { clearInterval(dashboardInitTimer); dashboardInitTimer = 0; }
    let existing = document.getElementById('pure-black-dashboard');
    if (existing && existing.hasAttribute('data-pure-black-dashboard') && existing.shadowRoot) existing.remove();
    dashboardHost = document.createElement('div');
    dashboardHost.id = 'pure-black-dashboard';
    // Use the public opt-out attribute (not data-pb-*) so engine reports and
    // legacy "no injected flags" checks stay clean outside the shadow root.
    dashboardHost.setAttribute('data-pure-black', 'off');
    dashboardHost.setAttribute('data-pure-black-dashboard', '');
    dashboardHost.style.cssText = 'display:block !important;position:static !important;visibility:visible !important;opacity:1 !important;filter:none !important;transform:none !important;pointer-events:none !important;';
    try {
      dashboardRoot = dashboardHost.attachShadow({ mode: 'open' });
      dashboardRoot.append(...dashboardSkeleton());
    } catch (err) {
      recordDiagError('dashboard', err);
      dashboardHost = null; dashboardRoot = null;
      return;
    }
    dashboardOverlay = dashboardQuery('.pb-overlay');
    dashboardPanel = dashboardQuery('.pb-panel');
    dashboardFab = dashboardQuery('.pb-fab');
    document.body.appendChild(dashboardHost);
    dashboardRoot.addEventListener('click', onDashboardClick);
    dashboardRoot.addEventListener('input', onDashboardInput);
    dashboardRoot.addEventListener('change', onDashboardChange);
    dashboardRoot.addEventListener('keydown', onDashboardKeyDown);
    document.addEventListener('keydown', onDashboardGlobalKeyDown, true);
    dashboardInitialized = true;
    if (dashboardUnsubscribe) { try { dashboardUnsubscribe(); } catch (_) { /* ignore */ } }
    dashboardUnsubscribe = SettingsManager.subscribe(() => {
      syncDashboardFromSettings();
    });
    syncDashboardFromSettings();
    selectDashboardTab('appearance');
  }

  const DashboardManager = {
    get initialized() { return dashboardInitialized; },
    init() { try { initDashboard(); } catch (err) { recordDiagError('dashboard', err); } },
    open() { try { openDashboard(); } catch (err) { recordDiagError('dashboard', err); } },
    close() { try { closeDashboard(); } catch (err) { recordDiagError('dashboard', err); } },
    toggle() { if (dashboardOpen) this.close(); else this.open(); },
    isOpen() { return dashboardOpen; },
    refresh() { if (!dashboardInitialized) initDashboard(); syncDashboardFromSettings(); if (dashboardOpen && dashboardTab === 'diagnostics') renderDashboardDiagnostics(); },
    getShadowRoot() { return dashboardRoot; },
    getHost() { return dashboardHost; },
    setStatus(message, isError) { dashboardSetStatus(message, isError); }
  };

  // ---------------------------------------------------------------------------
  // Public module namespaces
  // ---------------------------------------------------------------------------
  const ThemeManager = {
    detectNativeTheme, computePolicy, runThemeCheck, applyPolicy, themeKind, lightLike,
    getState() {
      return {
        detected: lastNativeTheme === 'nativeDark' ? 'native-dark' : 'light',
        policy: Object.assign({}, policy), palette: Object.assign({}, activePalette),
        appliedTheme: policy.themeAttr
      };
    }
  };
  const ColorAnalyzer = {
    parseColor, cssColor, luminance, chroma, contrast, mix, composite, alphaOf, sameColor,
    hasGradient, hasUrlBackground, isDarkGradient, gradientColors, gradientAnchor
  };
  const ContrastManager = {
    contrast, luminance, ensureContrast, planForeground, planReadableColor, planBorderSide,
    canPreserveAccentBg, neutralBandFor
  };
  const DOMProcessor = {
    processElement, approxContext, getAncestorContext, contextForElement, isProtectedElement,
    getProcessedCount() { return processed.size; }
  };
  const ShadowDOMHandler = {
    ensureRoot, onShadowAttached, scanFrames,
    getRootCount() { return rootRecords.size; }
  };
  const DynamicContentHandler = {
    queueDirty, queueFullRescan, runThemeCheck, scanFrames,
    getFrameStats() { return Object.assign({}, SiteCompatibility.frames); }
  };
  const MediaProtection = {
    hasUrlBackground, hasGradient, isLargeMediaSurface,
    isProtectedTag(tag) { return NEVER_TRAVERSE.has(String(tag || '').toUpperCase()); },
    getProtectedTags() { return Array.from(NEVER_TRAVERSE); }
  };

  const pureBlackApi = {
    version: VERSION,
    get hostname() { return hostname; },
    SettingsManager, DashboardManager, DiagnosticsManager, PerformanceMonitor, ThemeManager,
    ColorAnalyzer, ContrastManager, SiteCompatibility, DOMProcessor, ShadowDOMHandler,
    DynamicContentHandler, MediaProtection, ExclusionManager,
    openDashboard() { DashboardManager.open(); },
    closeDashboard() { DashboardManager.close(); },
    getReport() { return DiagnosticsManager.report(); }
  };
  function exposePureBlackApi() {
    for (const target of [pageWindow, typeof window !== 'undefined' ? window : null]) {
      if (!target) continue;
      try { target.__pureBlack = pureBlackApi; } catch (_) { /* ignore cross-realm write restrictions */ }
    }
  }

  // ---------------------------------------------------------------------------
  // Entry point
  // ---------------------------------------------------------------------------
  ExclusionManager.setSelectors(config.excludedSelectors);
  exposePureBlackApi();
  try { registerMenus(); } catch (_) { /* menu is optional */ }
  try { DashboardManager.init(); } catch (err) { recordDiagError('dashboard', err); }
  if (!isDisabledHere()) { ensurePaletteVars(); start(); }
})();
