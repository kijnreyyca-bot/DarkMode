// ==UserScript==
// @name         Pure Black — Adaptive Dark Theme
// @namespace    https://pure-black.local/
// @version      1.0.0
// @description  Dynamically converts unwanted page colors to absolute #000000 while preserving media, brand accents, native dark themes, and controls.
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
// ==/UserScript==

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

  const VERSION = '1.0.0';
  const PREFIX = 'data-pb-';
  const STYLE_ID = 'pure-black-theme-style';
  const CONFIG_KEY = 'pure-black-config-v1';
  const BLACK = { r: 0, g: 0, b: 0, a: 1 };
  const WHITE = { r: 1, g: 1, b: 1, a: 1 };
  const LIGHT_TEXT = '#f2f2f2';
  const MUTED_BORDER = 'rgba(255,255,255,0.16)';

  // ---------------------------------------------------------------------------
  // Configuration
  // ---------------------------------------------------------------------------
  const DEFAULT_CONFIG = { mode: 'auto', disabledHosts: [] };
  let config = loadConfig();

  function loadConfig() {
    let raw;
    try {
      raw = typeof GM_getValue === 'function' ? GM_getValue(CONFIG_KEY, null)
        : pageWindow.localStorage.getItem(CONFIG_KEY);
    } catch (_) { raw = null; }
    if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch (_) { raw = null; } }
    const out = Object.assign({}, DEFAULT_CONFIG, raw && typeof raw === 'object' ? raw : {});
    if (!Array.isArray(out.disabledHosts)) out.disabledHosts = [];
    if (!/^(auto|blackout|off)$/.test(out.mode)) out.mode = 'auto';
    return out;
  }

  function saveConfig() {
    const raw = JSON.stringify(config);
    try {
      if (typeof GM_setValue === 'function') GM_setValue(CONFIG_KEY, raw);
      else pageWindow.localStorage.setItem(CONFIG_KEY, raw);
    } catch (_) { /* storage is optional */ }
  }

  const hostname = (() => { try { return location.hostname.toLowerCase(); } catch (_) { return ''; } })();

  function hostMatches(pattern) {
    pattern = String(pattern).trim().toLowerCase();
    return pattern === '*' || pattern === hostname || hostname.endsWith('.' + pattern);
  }

  function isDisabledHere() {
    return config.mode === 'off' || config.disabledHosts.some(hostMatches);
  }

  // ---------------------------------------------------------------------------
  // Color math (all colors are sRGB components in 0..1 plus alpha)
  // ---------------------------------------------------------------------------
  let colorProbe = null;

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
    r.push('html[' + PREFIX + 'boot]{background-color:#000000 !important;}');
    r.push(sel('bg="black"') + '{background-color:#000000 !important;}');
    r.push(sel('bg="custom"') + '{background-color:var(--pb-bg) !important;}');
    r.push(sel('bg="muted"') + '{background-color:rgba(255,255,255,0.16) !important;}');
    r.push(sel('bgi="none"') + '{background-image:none !important;}');
    r.push(sel('bgi="custom"') + '{background-image:var(--pb-bgi) !important;}');
    r.push(sel('fg="light"') + '{color:#f2f2f2 !important;}');
    r.push(sel('fg="soft"') + '{color:#d9d9d9 !important;}');
    r.push(sel('fg="muted"') + '{color:#b0b0b0 !important;}');
    r.push(sel('fg="dim"') + '{color:#969696 !important;}');
    r.push(sel('fg="custom"') + '{color:var(--pb-fg) !important;}');
    for (const [cat, col] of [['light', '#f2f2f2'], ['soft', '#d9d9d9'], ['muted', '#b0b0b0'], ['dim', '#969696']]) {
      r.push(sel('fill="' + cat + '"') + '{-webkit-text-fill-color:' + col + ' !important;}');
    }
    r.push(sel('fill="custom"') + '{-webkit-text-fill-color:var(--pb-fg) !important;}');
    r.push(sel('shadow="none"') + '{box-shadow:none !important;}');
    r.push(sel('tshadow="none"') + '{text-shadow:none !important;}');
    r.push(sel('bimage="none"') + '{border-image-source:none !important;}');
    const sides = [['bt', 'border-top-color', '--pb-bt'], ['br', 'border-right-color', '--pb-br'],
      ['bb', 'border-bottom-color', '--pb-bb'], ['bl', 'border-left-color', '--pb-bl']];
    for (const [key, prop, v] of sides) {
      r.push(sel(key + '="black"') + '{' + prefixed(prop, '#000000') + '}');
      r.push(sel(key + '="muted"') + '{' + prefixed(prop, MUTED_BORDER) + '}');
      r.push(sel(key + '="custom"') + '{' + prefixed(prop, 'var(' + v + ')') + '}');
    }
    for (const [key, prop] of [['outline', 'outline-color'], ['caret', 'caret-color'], ['deco', 'text-decoration-color'], ['accent', 'accent-color'], ['colrule', 'column-rule-color']]) {
      r.push(sel(key + '="light"') + '{' + prefixed(prop, '#f2f2f2') + '}');
      r.push(sel(key + '="custom"') + '{' + prefixed(prop, 'var(--pb-' + key + ')') + '}');
    }
    r.push(sel('notrans') + '{transition:none !important;}');
    for (const pseudo of ['before', 'after']) {
      const p = '::' + pseudo;
      const a = pseudo + '-';
      r.push(sel(a + 'bg="black"') + p + '{background-color:#000000 !important;}');
      r.push(sel(a + 'bg="custom"') + p + '{background-color:var(--pb-' + a + 'bg) !important;}');
      r.push(sel(a + 'bgi="none"') + p + '{background-image:none !important;}');
      r.push(sel(a + 'bgi="custom"') + p + '{background-image:var(--pb-' + a + 'bgi) !important;}');
      for (const [cat, col] of [['light', '#f2f2f2'], ['soft', '#d9d9d9'], ['muted', '#b0b0b0'], ['dim', '#969696']]) {
        r.push(sel(a + 'fg="' + cat + '"') + p + '{color:' + col + ' !important;}');
        r.push(sel(a + 'fill="' + cat + '"') + p + '{-webkit-text-fill-color:' + col + ' !important;}');
      }
      r.push(sel(a + 'fg="custom"') + p + '{color:var(--pb-' + a + 'fg) !important;}');
      r.push(sel(a + 'fill="custom"') + p + '{-webkit-text-fill-color:var(--pb-' + a + 'fg) !important;}');
      r.push(sel(a + 'shadow="none"') + p + '{box-shadow:none !important;}');
      r.push(sel(a + 'tshadow="none"') + p + '{text-shadow:none !important;}');
      r.push(sel(a + 'bimage="none"') + p + '{border-image-source:none !important;}');
      for (const [key, prop] of [['bt', 'border-top-color'], ['br', 'border-right-color'], ['bb', 'border-bottom-color'], ['bl', 'border-left-color'], ['outline', 'outline-color'], ['deco', 'text-decoration-color']]) {
        r.push(sel(a + key + '="black"') + p + '{' + prefixed(prop, '#000000') + '}');
        r.push(sel(a + key + '="light"') + p + '{' + prefixed(prop, '#f2f2f2') + '}');
        r.push(sel(a + key + '="muted"') + p + '{' + prefixed(prop, MUTED_BORDER) + '}');
        r.push(sel(a + key + '="custom"') + p + '{' + prefixed(prop, 'var(--pb-' + a + key + ')') + '}');
      }
    }
    r.push('html[data-pb-theme="light"],html[data-pb-theme="blackout"]{background-color:#000000 !important;color-scheme:dark !important;scrollbar-color:rgba(255,255,255,0.38) #000000;}');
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

  function appendDomStyle(parent, text, marker) {
    const style = document.createElement('style');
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
    const parent = record.isDoc ? (document.head || document.documentElement) : record.root;
    if (!parent) return;
    if (record.isDoc && !document.head) return; // wait for <head>; never inject early siblings into <html>
    record.baseEl = appendDomStyle(parent, BASE_CSS, 'base');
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
    const parent = record.isDoc ? document.head : record.root;
    if (!parent) return;
    if (record.isDoc && !document.head) return;
    record.lightEl = appendDomStyle(parent, ROOT_LIGHT_CSS, 'light');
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
        const parent = record.isDoc ? document.head : record.root;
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
  // Theme detection and policy
  // ---------------------------------------------------------------------------
  let policy = { kind: 'light', themeAttr: 'light', version: 0 };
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
    const kind = config.mode === 'blackout' ? 'blackout' : (config.mode === 'auto' && native === 'nativeDark' ? 'nativeDark' : 'light');
    return { kind, themeAttr: kind === 'nativeDark' ? 'dark' : kind === 'blackout' ? 'blackout' : 'light', version: policy.version + 1 };
  }

  // ---------------------------------------------------------------------------
  // Element state, flag commits, releases and context lookup
  // ---------------------------------------------------------------------------
  const states = new WeakMap();
  const processed = new Set();
  const ROOT_CTX = { bg: BLACK, onMedia: false, gradientText: false };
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
      if (st.attrs.bg === 'black') return { bg: BLACK, onMedia: false, gradientText: false };
      if (st.attrs.bg === 'custom') {
        const c = parseColor(st.custom['--pb-bg']) || BLACK;
        return { bg: composite(c, ctx.bg), onMedia: ctx.onMedia && alphaOf(c) < 0.95, gradientText: false };
      }
      if (st.attrs.bg === 'muted') return { bg: composite({ r: 1, g: 1, b: 1, a: 0.16 }, ctx.bg), onMedia: ctx.onMedia, gradientText: false };
    }
    let cs;
    try { cs = getComputedStyle(el); } catch (_) { return ctx; }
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
      el.hasAttribute(PREFIX + 'ignore') || el.hasAttribute(PREFIX + 'own');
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

  // Returns null when the original color is already readable; otherwise a
  // category + optional concrete color preserving hue where possible.
  function planForeground(color, bg, allowBand) {
    if (!color || alphaOf(color) <= 0.01) return null;
    const eff = composite(color, bg);
    const target = luminance(bg) < 0.03 ? 4.5 : 3.0; // preserve designer accents on colored controls
    if (contrast(eff, bg) >= target) return null;
    const colored = chroma(eff) >= 0.085;
    if (!colored && allowBand && luminance(bg) < 0.025) return { cat: neutralBandFor(luminance(eff)) };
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
  function darkenBackground(attrs, custom, prefix, bg, parentBg, parentOnMedia) {
    const a = alphaOf(bg);
    if (a >= 0.999) {
      attrs[prefix + 'bg'] = 'black';
      return { bg: BLACK, onMedia: false };
    }
    const c = { r: 0, g: 0, b: 0, a };
    attrs[prefix + 'bg'] = 'custom';
    custom['--pb-' + prefix + 'bg'] = cssColor(c);
    return { bg: composite(c, parentBg), onMedia: parentOnMedia && a < 0.95 };
  }

  function processPseudo(el, pseudo, hostStyle, rect, parentBg, parentOnMedia, info, attrs, custom) {
    const prefix = pseudo + '-';
    let ps;
    try { ps = getComputedStyle(el, '::' + pseudo); } catch (_) { return; }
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
          const dark = darkenBackground(attrs, custom, prefix, bg, curBg, onMedia);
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
    if (el.namespaceURI !== HTML_NS || NEVER_TRAVERSE.has(tag) || isProtectedElement(el)) return null;
    if (tag === 'INPUT' && (el.getAttribute('type') || '').toLowerCase() === 'image') return null;

    const st = getState(el);
    const style = getComputedStyle(el);
    if (style.display === 'none') { st.ctxValid = false; return null; }
    if (style.display === 'contents') {
      st.childCtx = parentCtx; st.ctxValid = true; st.version = policy.version;
      return parentCtx;
    }

    const rect = el.getBoundingClientRect();
    const viewportArea = Math.max(1, (pageWindow.innerWidth || 1) * (pageWindow.innerHeight || 1));
    const interactive = isDirectInteractive(el, tag, style);
    const controlLike = isControlLike(el, tag, interactive);
    const role = (el.getAttribute('role') || '').toLowerCase();
    const inputType = (el.getAttribute('type') || '').toLowerCase();
    const controlSkin = (tag === 'INPUT' && (inputType === 'checkbox' || inputType === 'radio')) ||
      /^(switch|checkbox|radio|slider)$/.test(role) || hasClassMatching(el, CONTROL_SKIN_RE);
    const structural = isStructural(el, tag, interactive);
    const accentLike = tag === 'MARK' || hasClassMatching(el, ACCENT_CLASS_RE) || (style.cursor === 'pointer' && !structural);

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
          curBg = BLACK; onMedia = false;
        } else {
          const dark = darkenBackground(attrs, custom, '', bg, parentCtx.bg, parentCtx.onMedia);
          curBg = dark.bg; onMedia = dark.onMedia; surfaceChanged = true;
        }
        if (tag === 'HR' && !hasVisibleBorder(style)) {
          attrs.bg = 'muted'; curBg = composite({ r: 1, g: 1, b: 1, a: 0.16 }, parentCtx.bg);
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
        attrs.bg = 'black'; curBg = BLACK; surfaceChanged = true; onMedia = false;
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

  function docRecord() { return rootRecords.get(document) || null; }
  function ensureRoot(rootNode, host) {
    let record = rootRecords.get(rootNode);
    if (record) return record;
    record = { root: rootNode, isDoc: rootNode === document, host: host || null, observed: false,
      baseMode: null, baseEl: null, lightAttached: null, lightEl: null, shadowListeners: false };
    rootRecords.set(rootNode, record);
    if (!started) return record;
    observeRecord(record);
    attachBaseStyle(record);
    if (lightLike()) attachLightStyle(record);
    if (!record.isDoc && !record.shadowListeners) {
      record.shadowListeners = true;
      attachRootEvents(rootNode);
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
    if (record.isDoc) return document.documentElement ? [document.documentElement] : [];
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
    const start = performance.now();
    let count = 0;
    while (work.length) {
      if (count > 0 && performance.now() - start > 7) break;
      const item = work.pop();
      count++;
      const el = item.el;
      if (!el || !el.isConnected) continue;
      if (insideProtected(el)) continue;
      if (transitioningCount > 0 && hasTransitioningSelfOrAncestor(el)) continue;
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
    }
    if (work.length) scheduleFlush();
    else { maybePrune(); if (dirty.size || rootDirty.size) scheduleFlush(); }
  }

  function queueDirty(el, rescan) {
    if (!started || !booted || !el || el.nodeType !== 1 || !el.isConnected) return;
    if (insideProtected(el) || isProtectedElement(el)) return;
    const prev = dirty.get(el);
    dirty.set(el, rescan === true || prev === true);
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

  function queueFullRescan() {
    if (!started) return;
    const rec = docRecord();
    if (rec) rootDirty.add(rec);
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
      if (!record.isDoc && record.host && !record.host.isConnected) {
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
    try { s = getComputedStyle(el); } catch (_) { return false; }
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
    const body = document.body, html = document.documentElement;
    const vp = Math.max(1, (pageWindow.innerWidth || 1) * (pageWindow.innerHeight || 1));
    const maxArea = vp * 0.45;
    let fallback = null, surfaced = null, seen = 0;
    for (const el of changed) {
      if (!el || el === body || el === html || !el.isConnected) continue;
      if (el.tagName === 'MAIN') continue;
      const r = el.getBoundingClientRect();
      const area = r.width * r.height;
      if (!(area > 0 && area <= maxArea)) continue;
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
    const body = document.body, html = document.documentElement;
    const vp = Math.max(1, (pageWindow.innerWidth || 1) * (pageWindow.innerHeight || 1));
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
    if (group && group !== document.body && group !== document.documentElement) releaseAndQueue(group);
  }

  function attachRootEvents(root) {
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
    let needCss = false, needRecheck = false, queued = false;
    for (let i = 0; i < mutations.length; i++) {
      const m = mutations[i];
      if (m.type === 'characterData') {
        const parent = m.target && m.target.parentElement;
        if (parent && parent.tagName === 'STYLE') needCss = true;
        else if (parent && parent.isConnected && parent.nodeType === 1 && !NEVER_TRAVERSE.has(parent.tagName)) {
          queueDirty(parent, false); queued = true;
        }
        continue;
      }
      if (m.type === 'childList') {
        const target = m.target;
        if (target && target.nodeType === 1 && target.tagName === 'STYLE') { needCss = true; continue; }
        const added = m.addedNodes, removed = m.removedNodes;
        let textChanged = false;
        for (let j = 0; j < added.length; j++) {
          const n = added[j];
          if (!n) continue;
          if (n.nodeType === 3) { textChanged = true; continue; }
          if (n.nodeType !== 1) continue;
          const tag = n.tagName;
          if (tag === 'STYLE' || tag === 'LINK') { needCss = true; continue; }
          if (tag === 'META') { if (/color-scheme|theme-color/i.test(n.getAttribute('name') || '')) needRecheck = true; continue; }
          if (NEVER_TRAVERSE.has(tag) || insideProtected(n)) continue;
          queueDirty(n, false); queued = true;
        }
        for (let j = 0; j < removed.length; j++) {
          const n = removed[j];
          if (!n) continue;
          if (n.nodeType === 3) { textChanged = true; continue; }
          if (n.nodeType !== 1) continue;
          const tag = n.tagName;
          if (tag === 'STYLE' || tag === 'LINK') { needCss = true; continue; }
          // A node moved or removed-then-reinserted in the same batch is still
          // connected: reprocess it in place instead of stripping its flags.
          if (!n.isConnected) releaseSubtree(n);
          else { queueDirty(n, false); queued = true; }
        }
        if (textChanged && target && target.nodeType === 1 && target.tagName !== 'STYLE' &&
            !NEVER_TRAVERSE.has(target.tagName) && target.isConnected && !insideProtected(target)) {
          queueDirty(target, false); queued = true;
        }
        lastStructuralMutation = Date.now();
      } else if (m.type === 'attributes') {
        const el = m.target, name = m.attributeName || '';
        if (!el || el.nodeType !== 1 || name.startsWith(PREFIX)) continue;
        if (el.namespaceURI !== HTML_NS) continue;
        if (insideProtected(el)) { releaseSubtree(el); continue; }
        if (el.tagName === 'STYLE' || (el.tagName === 'LINK' && /^(media|disabled|rel|href)$/i.test(name))) { needCss = true; continue; }
        if (name === 'style') {
          const st = states.get(el);
          const now = el.getAttribute('style');
          if (st && st.lastStyle === now) continue; // our own --pb-* write
          const old = m.oldValue == null ? '' : m.oldValue;
          if (!styleMutationRelevant(old, now || '')) continue;
        } else if (!RECHECK_ATTRS.test(name) && !name.startsWith('data-') && !name.startsWith('aria-')) {
          continue;
        }
        if (el === document.documentElement || el === document.body) { needRecheck = true; continue; }
        queueDirty(el, true); queued = true;
      }
    }
    if (needCss) scheduleThemeCheck(true, 180);
    if (needRecheck) scheduleThemeCheck(false, 35);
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

  function applyPolicy(next) {
    policy = next;
    const html = document.documentElement;
    if (html) html.setAttribute(attrName('theme'), next.themeAttr);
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
    const rec = docRecord();
    if (rec) rootDirty.add(rec);
    scheduleFlush();
  }

  function runThemeCheck() {
    themeTimer = 0;
    const force = pendingForceRescan; pendingForceRescan = false;
    if (!started || !booted || !document.documentElement) return;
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
      return;
    }
    html.setAttribute(attrName('theme'), policy.themeAttr);
    if (!insideProtected(html)) processElement(html, ROOT_CTX);
    if (body && !insideProtected(body)) processElement(body, contextForElement(body));
    if (force) {
      const rec = docRecord();
      if (rec) {
        rootDirty.add(rec);
        scheduleFlush();
      }
      ensureStyles();
    }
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

  function installPageHooks() {
    try {
      const key = '__pureBlackHooks_v1__';
      let hub = pageWindow[key];
      if (!hub || !(hub.shadow instanceof Set) || !(hub.css instanceof Set)) {
        hub = { shadow: new Set(), css: new Set() };
        try { Object.defineProperty(pageWindow, key, { value: hub, configurable: true }); }
        catch (_) { pageWindow[key] = hub; }
        const ElementProto = pageWindow.Element && pageWindow.Element.prototype;
        if (ElementProto && typeof ElementProto.attachShadow === 'function') {
          const original = ElementProto.attachShadow;
          ElementProto.attachShadow = function (init) {
            const root = original.apply(this, arguments);
            if (root && init && init.mode !== 'closed') {
              for (const fn of hub.shadow) { try { fn(this, root); } catch (_) { /* ignore */ } }
            }
            return root;
          };
        }
        const SheetProto = pageWindow.CSSStyleSheet && pageWindow.CSSStyleSheet.prototype;
        if (SheetProto) {
          for (const method of ['insertRule', 'deleteRule', 'replaceSync', 'replace']) {
            const original = SheetProto[method];
            if (typeof original !== 'function') continue;
            SheetProto[method] = function () {
              const result = original.apply(this, arguments);
              for (const fn of hub.css) { try { fn(); } catch (_) { /* ignore */ } }
              return result;
            };
          }
        }
      }
      hub.shadow.add(onShadowAttached);
      hub.css.add(onStylesheetChanged);
    } catch (_) { /* discovery via DOM scans remains available */ }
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
    if (t && t.nodeType === 1 && t.tagName === 'LINK') scheduleThemeCheck(true, 60);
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
  // Lifecycle
  // ---------------------------------------------------------------------------
  let startAttempts = 0;

  function start() {
    if (started || isDisabledHere()) return;
    started = true;
    installPageHooks();
    installGlobalListeners();
    try { observer = new MutationObserver(onMutations); } catch (_) { observer = null; }
    attachSizeObserver();
    for (const record of rootRecords.values()) {
      record.observed = false;
      observeRecord(record);
      attachBaseStyle(record);
      if (lightLike()) attachLightStyle(record);
    }
    const docRec = ensureRoot(document, null);
    observeRecord(docRec);
    attachBaseStyle(docRec);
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
    const next = computePolicy();
    applyPolicy(next);
    const docRec = docRecord();
    if (docRec) {
      attachBaseStyle(docRec);
      if (lightLike()) attachLightStyle(docRec);
      rootDirty.add(docRec);
    }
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
    }
    const html = document.documentElement;
    if (html) { html.removeAttribute(attrName('theme')); html.removeAttribute(PREFIX + 'boot'); }
    transitionProps = new WeakMap();
    transitioningCount = 0;
    cleanupPendingNoTrans();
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
        if (disabled) config.disabledHosts = config.disabledHosts.filter(p => !hostMatches(p));
        else if (hostname) config.disabledHosts = Array.from(new Set(config.disabledHosts.concat(hostname)));
        saveConfig();
        try { pageWindow.location.reload(); } catch (_) { /* ignore */ }
      }],
      [`Pure Black: mode: ${modeLabel} (click for ${config.mode === 'blackout' ? 'Auto' : 'Blackout'})`, () => {
        config.mode = config.mode === 'blackout' ? 'auto' : 'blackout';
        saveConfig();
        try { pageWindow.location.reload(); } catch (_) { /* ignore */ }
      }],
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
  // Entry point
  // ---------------------------------------------------------------------------
  try { registerMenus(); } catch (_) { /* menu is optional */ }
  if (!isDisabledHere()) start();
})();
