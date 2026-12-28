// End-to-end and database validation tests for AnyLanguage to English.
// Runs the real userscript in headless Chrome against local fixtures, the
// project's generated databases and mocked translation providers.
//
// Usage: node tests/run.mjs        (set DEBUG=1 for page console errors)

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const projectDir = path.resolve(here, '..');
const fixturesDir = path.join(here, 'fixtures');
const languagesDir = path.join(projectDir, 'languages');
const userScript = fs.readFileSync(path.join(projectDir, 'anylanguage-to-english.user.js'), 'utf8');
const scriptVersion = (userScript.match(/^\/\/ @version[ \t]+(\S+)/m) || [])[1];
const chromePath = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const debugPort = 9300 + (process.pid % 500);

const results = [];
let failures = 0;
function check(name, cond, detail = '') {
  const ok = !!cond;
  results.push({ name, ok, detail });
  if (!ok) failures++;
  const suffix = ok ? '' : ' — ' + String(detail).replace(/\s+/g, ' ').slice(0, 1200);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${suffix}`);
}
function section(title) { console.log('\n# ' + title); }
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// Static database validation (no browser required)
// ---------------------------------------------------------------------------
function validateUserscriptMetadata() {
  section('Userscript metadata');
  const header = userScript.split(/\r?\n/).slice(0, 30).join('\n');
  const headerVersion = (header.match(/^\/\/ @version[ \t]+(\S+)/m) || [])[1];
  const runtimeVersion = (userScript.match(/const VERSION = '([^']+)';/) || [])[1];
  check('userscript header and runtime VERSION match semver',
    /^\d+\.\d+\.\d+$/.test(headerVersion || '') && headerVersion === runtimeVersion,
    JSON.stringify({ headerVersion, runtimeVersion }));

  const rawInstallUrl = 'https://raw.githubusercontent.com/kijnreyyca-bot/DarkMode/main/Anylanguage%20to%20English/anylanguage-to-english.user.js';
  const updateUrl = (header.match(/^\/\/ @updateURL[ \t]+(\S+)/m) || [])[1];
  const downloadUrl = (header.match(/^\/\/ @downloadURL[ \t]+(\S+)/m) || [])[1];
  check('@updateURL and @downloadURL point at the raw GitHub userscript',
    updateUrl === rawInstallUrl && downloadUrl === rawInstallUrl,
    JSON.stringify({ updateUrl, downloadUrl }));

  const grants = ['GM_xmlhttpRequest', 'GM_getValue', 'GM_setValue', 'unsafeWindow'];
  const connects = ['raw.githubusercontent.com', 'api.mymemory.translated.net', 'translate.googleapis.com'];
  const missingGrants = grants.filter(grant => !new RegExp('^// @grant[ \\t]+' + grant + '$', 'm').test(header));
  const missingConnects = connects.filter(host => !new RegExp('^// @connect[ \\t]+' + host.replace(/\./g, '\\.') + '$', 'm').test(header));
  check('script metadata declares the required grants and @connect hosts',
    missingGrants.length === 0 && missingConnects.length === 0,
    JSON.stringify({ missingGrants, missingConnects }));
}

function validateDatabases() {
  section('Database validation');
  const indexPath = path.join(projectDir, 'index.txt');
  check('index.txt exists', fs.existsSync(indexPath));
  const indexText = fs.readFileSync(indexPath, 'utf8');
  check('index header contains Wiktionary attribution', /Wiktionary/.test(indexText) && /CC BY-SA/.test(indexText));
  const rows = indexText.split(/\r?\n/).filter(l => l.trim() && !l.trim().startsWith('#'));
  check('index lists 50 or more languages', rows.length >= 50, 'count=' + rows.length);
  check('index lists the expected 63 languages', rows.length === 63, 'count=' + rows.length);

  const parsed = [];
  let shapeOk = true;
  for (const row of rows) {
    const parts = row.split('|');
    if (parts.length !== 7) { shapeOk = false; continue; }
    const [code, name, native, file, direction, markers, signals] = parts;
    if (!/^[a-z]{2}$/.test(code) || !name || !native || !file || !/^(ltr|rtl)$/.test(direction)) { shapeOk = false; continue; }
    parsed.push({ code, name, native, file, direction, markers: markers.split(',').filter(Boolean), signals });
  }
  check('every index row has the 7-field format', shapeOk);

  const required = ['ja', 'ko', 'zh', 'ru', 'uk', 'bg', 'kk', 'es', 'fr', 'de', 'pt', 'it', 'nl', 'sv', 'da', 'fi',
    'pl', 'cs', 'sk', 'hu', 'ro', 'sl', 'lt', 'lv', 'et', 'is', 'ga', 'cy', 'eu', 'gl', 'ca', 'eo', 'sq', 'af', 'sw',
    'id', 'ms', 'tl', 'vi', 'tr', 'az', 'ar', 'fa', 'ur', 'he', 'hi', 'mr', 'ne', 'bn', 'gu', 'ta', 'te', 'kn', 'ml',
    'si', 'th', 'lo', 'km', 'my', 'hy', 'ka', 'el', 'uz'];
  const codes = new Set(parsed.map(p => p.code));
  const missingRequired = required.filter(code => !codes.has(code));
  check('all required/expected languages are indexed', missingRequired.length === 0, 'missing=' + missingRequired.join(','));
  check('no duplicate language codes in index', codes.size === parsed.length);
  check('Croatian (below entry threshold) is not indexed', !codes.has('hr'));
  check('Japanese, Korean, Russian and Chinese are supported', ['ja', 'ko', 'ru', 'zh'].every(c => codes.has(c)));

  const diskFiles = fs.readdirSync(languagesDir).filter(f => f.endsWith('.txt'));
  const indexedFiles = new Set(parsed.map(p => p.file));
  check('every index file exists on disk', parsed.every(p => fs.existsSync(path.join(projectDir, p.file))));
  check('index and languages directory have the same files', diskFiles.length === parsed.length && diskFiles.every(f => indexedFiles.has('languages/' + f)));

  const dbProblems = [];
  for (const row of parsed) {
    const text = fs.readFileSync(path.join(projectDir, row.file), 'utf8');
    if (!/@code /.test(text) || !/@name /.test(text) || !/@direction /.test(text)) dbProblems.push(row.code + ': missing metadata');
    if (!/Wiktionary/.test(text) || !/CC BY-SA/.test(text)) dbProblems.push(row.code + ': missing attribution');
    const headerMeta = {};
    const entries = [];
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim() || line.startsWith('#')) continue;
      if (line.startsWith('@')) { const sp = line.indexOf(' '); headerMeta[line.slice(1, sp)] = line.slice(sp + 1).trim(); continue; }
      const at = line.indexOf(' => ');
      if (at <= 0 || at + 4 >= line.length) { dbProblems.push(row.code + ': malformed entry ' + line.slice(0, 40)); continue; }
      entries.push([line.slice(0, at), line.slice(at + 4)]);
    }
    if (headerMeta.code !== row.code) dbProblems.push(row.code + ': @code mismatch (' + headerMeta.code + ')');
    if (headerMeta.name !== row.name) dbProblems.push(row.code + ': @name mismatch');
    if (headerMeta.native !== row.native) dbProblems.push(row.code + ': @native mismatch');
    if (headerMeta.direction !== row.direction) dbProblems.push(row.code + ': @direction mismatch');
    if (entries.length < 20) dbProblems.push(row.code + ': fewer than 20 entries (' + entries.length + ')');
    if (entries.some(([, target]) => !target || !/[a-z]/i.test(target))) dbProblems.push(row.code + ': suspicious English target');
    for (const marker of row.markers) {
      if (marker !== marker.toLowerCase()) dbProblems.push(row.code + ': uppercase marker ' + marker);
    }
    if (row.code === 'zh' && !row.direction.startsWith('ltr')) dbProblems.push('zh direction');
    if (['ar', 'fa', 'ur', 'he'].includes(row.code) && row.direction !== 'rtl') dbProblems.push(row.code + ': expected rtl direction');
  }
  check('all language databases are well-formed with 20+ entries and attribution', dbProblems.length === 0, dbProblems.slice(0, 8).join('; '));

  const entriesOf = code => fs.readFileSync(path.join(languagesDir, code + '.txt'), 'utf8')
    .split(/\r?\n/).filter(l => l && !l.startsWith('#') && !l.startsWith('@'));
  const fold = s => s.normalize('NFD').replace(/\p{M}+/gu, '').normalize('NFC').toLowerCase().trim();
  const hasEntry = (code, source, target) => entriesOf(code).some(line => {
    const at = line.indexOf(' => ');
    return at > 0 && fold(line.slice(0, at)) === fold(source) && line.slice(at + 4) === target;
  });
  const expectedEntries = [
    ['ja', 'ありがとうございます', 'thank you'], ['ja', '世界', 'world'], ['ja', '今日', 'today'],
    ['ko', '고맙습니다', 'thank you'], ['zh', '謝謝', 'thank you'], ['zh', '你好', 'hello'],
    ['ru', 'Спасибо', 'thank you'], ['ru', 'привет', 'hello'], ['ru', 'мир', 'world'],
    ['uk', 'Дякую', 'thank you'], ['es', 'hola', 'hello'], ['es', 'gracias', 'thank you'], ['es', 'mundo', 'world'],
    ['fr', 'bonjour', 'hello'], ['fr', 'merci', 'thank you'], ['de', 'danke', 'thank you'],
    ['de', 'Guten Morgen', 'good morning'], ['ar', 'شكراً', 'thank you'], ['hi', 'धन्यवाद', 'thank you'],
    ['th', 'ขอบคุณ', 'thank you'], ['vi', 'Cảm ơn', 'thank you'], ['tr', 'merhaba', 'hello'],
    ['id', 'Terima kasih', 'thank you'], ['ms', 'Selamat pagi', 'good morning'], ['he', 'שלום', 'hello'],
    ['el', 'ευχαριστώ', 'thank you'], ['uz', 'rahmat', 'thank you'], ['kk', 'сәлем', 'hello']
  ];
  const missingEntries = expectedEntries.filter(([code, source, target]) => !hasEntry(code, source, target));
  check('key phrases for major languages exist in generated databases', missingEntries.length === 0, JSON.stringify(missingEntries));

  // Verify index detection hints are present and meaningful.
  const hintProblems = [];
  for (const row of parsed) {
    const uniqueScript = ['ja', 'ko', 'zh', 'he', 'bn', 'gu', 'ta', 'te', 'kn', 'ml', 'si', 'th', 'lo', 'km', 'my', 'hy', 'ka', 'el'].includes(row.code);
    if (!uniqueScript && row.markers.length < 20) hintProblems.push(row.code + ': only ' + row.markers.length + ' markers');
  }
  check('shared-script languages expose detection markers', hintProblems.length === 0, hintProblems.join('; '));
  const indexSize = fs.statSync(indexPath).size;
  check('index stays compact (under 64 KB)', indexSize < 64 * 1024, 'bytes=' + indexSize);
  const totalDbSize = diskFiles.reduce((sum, f) => sum + fs.statSync(path.join(languagesDir, f)).size, 0);
  console.log(`INFO index.txt ${indexSize} bytes; ${diskFiles.length} language files, ${Math.round(totalDbSize / 1024)} KB total`);
}

// ---------------------------------------------------------------------------
// Local HTTP server: fixtures, databases and mock translation providers
// ---------------------------------------------------------------------------
const serverLog = [];
const mock = { mymemoryMode: 'ok', googleMode: 'ok', requests: [] };
function resetMock(mymemoryMode = 'ok', googleMode = 'ok') {
  mock.mymemoryMode = mymemoryMode;
  mock.googleMode = googleMode;
  mock.requests.length = 0;
  serverLog.length = 0;
}

const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.txt': 'text/plain; charset=utf-8' };
function sendJson(res, status, value) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(value));
}
function escapeEntities(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  serverLog.push(url.pathname + url.search);

  if (url.pathname === '/mock/mymemory') {
    const q = url.searchParams.get('q') || '';
    const langpair = url.searchParams.get('langpair') || '';
    mock.requests.push({ provider: 'mymemory', q, langpair });
    if (mock.mymemoryMode === 'fail') return sendJson(res, 500, { error: 'mock server error' });
    if (mock.mymemoryMode === 'quota') {
      return sendJson(res, 200, { responseStatus: 429, quotaFinished: true, responseData: { translatedText: 'MYMEMORY WARNING: YOU USED ALL AVAILABLE FREE TRANSLATIONS FOR TODAY' } });
    }
    if (mock.mymemoryMode === 'warning') {
      return sendJson(res, 200, { responseStatus: 200, quotaFinished: false, responseData: { translatedText: 'MYMEMORY WARNING: PLEASE SELECT ANOTHER LANGUAGE PAIR' } });
    }
    if (mock.mymemoryMode === 'empty') {
      return sendJson(res, 200, { responseStatus: 200, quotaFinished: false, responseData: { translatedText: '   ' } });
    }
    const lang = langpair.split('|')[0];
    return sendJson(res, 200, { responseStatus: 200, quotaFinished: false, responseData: { translatedText: escapeEntities('M(' + lang + '): ' + q) } });
  }

  if (url.pathname === '/mock/google') {
    const q = url.searchParams.get('q') || '';
    const sl = url.searchParams.get('sl') || '';
    mock.requests.push({ provider: 'google', q, sl, langpair: sl + '|' + (url.searchParams.get('tl') || '') });
    if (mock.googleMode === 'fail') { res.writeHead(403, { 'content-type': 'text/html' }); res.end('<html><body>blocked</body></html>'); return; }
    const translated = 'G(' + sl + '): ' + q;
    return sendJson(res, 200, [[[translated, q, null, null, 10]], null, sl]);
  }

  if (url.pathname.startsWith('/db/')) {
    const rel = decodeURIComponent(url.pathname.slice('/db/'.length));
    const file = path.resolve(projectDir, rel);
    if (!file.startsWith(projectDir + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'access-control-allow-origin': '*' });
    fs.createReadStream(file).pipe(res);
    return;
  }

  const relPath = decodeURIComponent(url.pathname === '/' ? '/minimal.html' : url.pathname);
  const file = path.resolve(fixturesDir, '.' + relPath);
  if (!file.startsWith(fixturesDir + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end('not found'); return; }
  const headers = { 'content-type': mime[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' };
  if (url.searchParams.get('tt') === '1') headers['content-security-policy'] = "require-trusted-types-for 'script'";
  res.writeHead(200, headers);
  fs.createReadStream(file).pipe(res);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const baseURL = `http://127.0.0.1:${server.address().port}`;
const dbBase = baseURL + '/db/';

// ---------------------------------------------------------------------------
// Headless Chrome + CDP harness
// ---------------------------------------------------------------------------
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'anylang-chrome-'));
const chrome = spawn(chromePath, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
  '--disable-background-networking', '--disable-sync', '--mute-audio', '--disable-translate',
  `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, '--window-size=1280,900', 'about:blank'
], { stdio: 'ignore' });

async function waitJson(url, attempts = 120) {
  for (let i = 0; i < attempts; i++) {
    try { const r = await fetch(url); if (r.ok) return await r.json(); } catch (_) { /* retry */ }
    await sleep(100);
  }
  throw new Error('Chrome DevTools endpoint did not start: ' + url);
}

class CDP {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map(); this.listeners = new Map();
    ws.addEventListener('message', ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id) {
        const p = this.pending.get(msg.id);
        if (p) { this.pending.delete(msg.id); msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result); }
        return;
      }
      const set = this.listeners.get(msg.method);
      if (set) for (const fn of set) fn(msg.params);
    });
  }
  send(method, params = {}) { return new Promise((resolve, reject) => { const id = ++this.id; this.pending.set(id, { resolve, reject }); this.ws.send(JSON.stringify({ id, method, params })); }); }
  once(method) { return new Promise(resolve => { const fn = p => { this.listeners.get(method).delete(fn); resolve(p); }; if (!this.listeners.has(method)) this.listeners.set(method, new Set()); this.listeners.get(method).add(fn); }); }
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error('Page exception: ' + JSON.stringify(r.exceptionDetails.exception?.description || r.exceptionDetails));
    return r.result.value;
  }
}

async function settle(cdp, timeout = 20000) {
  const diag = await cdp.eval(`(async () => {
    const start = Date.now();
    while (!window.__anyLang && Date.now() - start < ${timeout}) await new Promise(r => setTimeout(r, 20));
    if (!window.__anyLang) throw new Error('AnyLanguage API was not created');
    await Promise.race([
      window.__anyLang.ready,
      new Promise((_, reject) => setTimeout(() => reject(new Error('ready timed out')), ${timeout}))
    ]);
    await window.__anyLang.whenIdle();
    // The dashboard refresh is debounced by 40 ms; wait for it as well.
    await new Promise(r => setTimeout(r, 90));
    await window.__anyLang.whenIdle();
    const p = window.__anyLang.DOMProcessor;
    const ui = window.__anyLang.UIManager;
    const sr = ui.root;
    const uiStatus = sr && sr.querySelector('[data-al-role="status"]') ? sr.querySelector('[data-al-role="status"]').textContent : null;
    return {
      status: window.__anyLang.getStatus().text, uiStatus,
      activeTasks: p.activeTasks, pendingTimer: !!p.pendingTimer, pendingNodes: p.pendingNodes.size,
      inFlight: p.inFlight.size, refreshTimer: !!ui.refreshTimer, viewMode: p.viewMode,
      now: Math.round(performance.now())
    };
  })()`);
  if (process.env.DEBUG_SETTLE) console.log('SETTLE', JSON.stringify(diag));
  return diag;
}

async function waitFor(cdp, expression, timeout = 5000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try { if (await cdp.eval(expression)) return true; } catch (_) { /* retry */ }
    await sleep(40);
  }
  return false;
}

async function openPage(file, options = {}) {
  const { settings = null, config = {}, setup = [], keepSettingsSeed = false, inject = true, timeout = 20000 } = options;
  await waitJson(`http://127.0.0.1:${debugPort}/json/version`);
  const tab = await (await fetch(`http://127.0.0.1:${debugPort}/json/new?about:blank`, { method: 'PUT' })).json();
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); });
  const cdp = new CDP(ws);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  if (process.env.DEBUG) {
    cdp.listeners.set('Runtime.exceptionThrown', new Set([p => console.log('PAGE EXCEPTION:', p.exceptionDetails?.exception?.description || p.exceptionDetails?.text)]));
    cdp.listeners.set('Runtime.consoleAPICalled', new Set([p => console.log('PAGE CONSOLE:', p.args?.map(a => a.value || a.description).join(' '))]));
  }
  for (const source of setup) await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source });
  const fullConfig = Object.assign({
    dbBase,
    forceFetch: true,
    mymemoryEndpoint: baseURL + '/mock/mymemory',
    googleEndpoint: baseURL + '/mock/google'
  }, config);
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__ANYLANG_CONFIG__ = ${JSON.stringify(fullConfig)};` });
  let seedId = null;
  if (settings) {
    const payload = JSON.stringify(JSON.stringify(settings));
    const source = keepSettingsSeed
      ? `try { if (!localStorage.getItem('anylang-settings-v1')) localStorage.setItem('anylang-settings-v1', ${payload}); } catch (_) {}`
      : `try { localStorage.setItem('anylang-settings-v1', ${payload}); } catch (_) {}`;
    seedId = (await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source })).identifier;
  }
  if (inject) await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: userScript });
  const loaded = cdp.once('Page.loadEventFired');
  const nav = await cdp.send('Page.navigate', { url: baseURL + '/' + file });
  if (nav.errorText) throw new Error('Navigation failed: ' + nav.errorText);
  await loaded;
  await settle(cdp, timeout);
  const page = {
    cdp, ws, tab,
    async removeSettingsSeed() {
      if (seedId) { await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: seedId }); seedId = null; }
    },
    async reload() {
      const loadedAgain = cdp.once('Page.loadEventFired');
      await cdp.send('Page.reload', { ignoreCache: true });
      await loadedAgain;
      await settle(cdp, timeout);
    },
    async close() {
      try { ws.close(); } catch (_) { /* ignore */ }
      try { await fetch(`http://127.0.0.1:${debugPort}/json/close/${tab.id}`); } catch (_) { /* ignore */ }
    }
  };
  return page;
}

const pageTexts = (cdp, ids) => cdp.eval(`(${JSON.stringify(ids)}).map(id => { const el = document.getElementById(id); return el ? el.textContent : null; })`);
const pageAttrs = (cdp, id, attr) => cdp.eval(`(() => { const el = document.getElementById(${JSON.stringify(id)}); return el ? el.getAttribute(${JSON.stringify(attr)}) : null; })()`);
const dbPathsRequested = () => serverLog.filter(u => u.startsWith('/db/')).map(u => u.split('?')[0]);
const apiStats = cdp => cdp.eval(`window.__anyLang.getStats()`);
const apiStatus = cdp => cdp.eval(`window.__anyLang.getStatus()`);

// Runs inside the page. Kept self-contained because it is serialized with
// Function.prototype.toString and evaluated in Chrome.
async function collectUnitResults() {
  const app = window.__anyLang;
  const { parseIndex, parseDatabase, splitTextByBytes, utf8Length, normalizeSettings, hostMatches } = app.helpers;
  const out = {};

  out.parseIndex = parseIndex([
    '# comment',
    'xx|Test Lang|Native|languages/xx.txt|rtl|Hello, WORLD, hello|áé',
    'bad line without pipes',
    'xx|Duplicate|Dup|d.txt|ltr|a|b',
    'yy|Second|N2|s.txt|weird| A , b ,, A |',
    'zz|Missing file field'
  ].join('\n'));

  const parsedDb = parseDatabase([
    '# comment', '@code xx', '@name Test', '@native Nat', '@direction rtl', '@markers Foo, bar, foo', '@signals abc',
    'Hola => Hello', 'hola => Duplicate', 'not an entry', 'Café => Coffee', 'broken => ', ' => nothing', 'Plain => Plain english'
  ].join('\n'), { code: 'fb', name: 'FB', native: 'FB', direction: 'ltr', markers: [], signals: '' });
  out.parseDb = { meta: parsedDb.meta, entries: Array.from(parsedDb.entries.entries()), keys: parsedDb.keys, list: parsedDb.list };

  out.utf8 = { abc: utf8Length('abc'), eacute: utf8Length('é'), cjk: utf8Length('日'), emoji: utf8Length('😀'), empty: utf8Length('') };
  const longRoundTripSource = 'The quick brown fox こんにちは世界 😀 jumps over the lazy dog. '.repeat(6);
  const longChunks = splitTextByBytes(longRoundTripSource, 40);
  out.split = {
    short: splitTextByBytes('hello', 20),
    ascii: splitTextByBytes('abcdefghij', 4),
    words: splitTextByBytes('hello world again', 9),
    cjk: splitTextByBytes('こんにちは世界', 9),
    emoji: splitTextByBytes('😀😀😀', 5),
    long: { joinedSame: longChunks.join('') === longRoundTripSource, maxBytes: Math.max.apply(null, longChunks.map(utf8Length)), chunks: longChunks.length }
  };

  out.settings = {
    empty: normalizeSettings(null),
    invalid: normalizeSettings({ engine: 'bogus', enabled: false, disabledHosts: ['https://Example.com/path', 'example.com', '*.Foo.com:8080', '', 12, 'sub.bar.org:443'] }),
    upper: normalizeSettings({ engine: 'SMART' }),
    online: normalizeSettings({ engine: 'online', enabled: 'yes' })
  };
  out.hosts = {
    wildcardSub: hostMatches('*.example.com', 'sub.example.com'),
    wildcardDeep: hostMatches('*.example.com', 'a.b.example.com'),
    wildcardApex: hostMatches('*.example.com', 'example.com'),
    bareSub: hostMatches('example.com', 'sub.example.com'),
    bareExact: hostMatches('example.com', 'example.com'),
    notSuffix: hostMatches('example.com', 'notexample.com'),
    notTld: hostMatches('example.com', 'example.com.evil.org'),
    urlPattern: hostMatches('https://Example.com/path', 'www.example.com'),
    empty: hostMatches('', 'example.com'),
    miss: hostMatches('other.org', 'example.com')
  };

  const es = await app.loadLanguage('es');
  const ru = await app.loadLanguage('ru');
  const ja = await app.loadLanguage('ja');
  const de = await app.loadLanguage('de');
  const zh = await app.loadLanguage('zh');
  const dt = app.DictionaryTranslator;
  out.dict = {
    ruExact: dt.translate('Спасибо', ru),
    ruWhitespace: dt.translate('  Спасибо  ', ru),
    ruPartial: dt.translate('Привет, мир!', ru),
    esPartial: dt.translate('Hola mundo', es),
    esPunct: dt.translate('Hola, mundo!', es),
    esNoBoundary: dt.translate('holamundo', es),
    esNull: dt.translate('zzzz', es),
    jaPartial: dt.translate('これは世界です', ja),
    jaExact: dt.translate('ありがとうございます', ja),
    zhExact: dt.translate('謝謝', zh),
    deExact: dt.translate('Danke', de),
    empty: dt.translate('   ', es),
    nullDb: dt.translate('Hola', null)
  };
  out.dbMeta = { es: es.meta, ru: ru.meta, zh: zh.meta };

  const before = app.getStats();
  const first = await app.translateText('Спасибо', 'ru', { engine: 'dictionary' });
  const second = await app.translateText('Спасибо', 'ru', { engine: 'dictionary' });
  const after = app.getStats();
  out.cache = { first, second, cacheHitsDelta: after.cacheHits - before.cacheHits, dictionaryHitsDelta: after.dictionaryHits - before.dictionaryHits };
  out.api = {
    dictResult: await app.translateText('Danke', 'de', { engine: 'dictionary' }),
    noMatch: await app.translateText('zzzz', 'es', { engine: 'dictionary' }).then(r => 'resolved:' + r.text, e => e.message),
    unsupported: await app.loadLanguage('xx').then(() => 'resolved', e => e.message),
    detectZh: app.detectLanguage('世界'),
    detectEn: app.detectLanguage('This is plain English.'),
    version: app.version,
    helperKeys: Object.keys(app.helpers).sort()
  };

  const detect = (text, hint) => app.LanguageDetector.detect(text, hint || '');
  const englishSamples = [
    'This is a photo of the world and the weather is nice today.',
    'Hello world, how are you?',
    'The quick brown fox jumps over the lazy dog.',
    'In the beginning there was nothing but water and light.',
    'It is what it is, and that is fine with me.',
    'Please click the button to continue.',
    'Breaking news: the president will speak at noon.',
    'How do I get to the train station?',
    'Loading application…',
    'Sign in with your email address and password.',
    'No problem at all.',
    'Read more',
    'The menu is available in English and French.',
    'Open settings',
    'café résumé',
    'Welcome back! Your account has been updated.'
  ];
  out.detectEnglish = englishSamples.map(text => ({ text, result: detect(text) }));

  const latinSamples = [
    ['es', 'Hola, ¿cómo estás?'],
    ['es', 'Buenos días, amigo mío. ¿Dónde está la estación?'],
    ['es', 'Gracias por tu ayuda, pero no entiendo la pregunta.'],
    ['es', 'El gato está sobre la mesa.'],
    ['fr', "Bonjour, comment allez-vous aujourd'hui ?"],
    ['fr', 'Je ne comprends pas, pouvez-vous répéter lentement ?'],
    ['fr', 'Merci beaucoup pour votre aide.'],
    ['de', 'Guten Morgen, wie geht es Ihnen?'],
    ['de', 'Das ist ein sehr gutes Buch.'],
    ['de', 'Ich verstehe die Frage nicht.'],
    ['pt', 'Bom dia, como você está hoje?'],
    ['pt', 'Muito obrigado pela sua ajuda.'],
    ['it', 'Buongiorno, come stai oggi?'],
    ['it', 'Grazie mille per il tuo aiuto.'],
    ['nl', 'Dit is een foto van de wereld.'],
    ['nl', 'Goedemorgen, hoe gaat het vandaag?'],
    ['sv', 'God morgon, hur mår du idag?'],
    ['sv', 'Tack så mycket för hjälpen.'],
    ['da', 'Godmorgen, hvordan har du det i dag?'],
    ['pl', 'Dzień dobry, jak się dzisiaj masz?'],
    ['pl', 'Dziękuję bardzo za pomoc.'],
    ['cs', 'Dobré ráno, jak se dnes máš?'],
    ['sk', 'Dobrý deň, ako sa máš?'],
    ['hu', 'Jó reggelt, hogy vagy ma?'],
    ['fi', 'Hyvää huomenta, mitä kuuluu?'],
    ['ro', 'Bună ziua, ce mai faci astăzi?'],
    ['tr', 'Merhaba, bugün nasılsın?'],
    ['tr', 'Teşekkür ederim, çok iyiyim.'],
    ['id', 'Selamat pagi, apa kabar hari ini?'],
    ['id', 'Terima kasih banyak atas bantuannya.'],
    ['ms', 'Selamat pagi', 'ms'],
    ['vi', 'Xin chào, hôm nay bạn có khỏe không?'],
    ['vi', 'Cảm ơn bạn rất nhiều.'],
    ['ca', 'Bon dia, com estàs avui?'],
    ['gl', 'Grazas pola túa axuda.'],
    ['eu', 'Egun on, zer moduz zaude?'],
    ['eo', 'Saluton, kiel vi fartas?'],
    ['sq', 'Përshëndetje, si jeni sot?'],
    ['af', 'Goeie môre, hoe gaan dit vandag?'],
    ['sw', 'Habari ya asubuhi, unajisikiaje?'],
    ['tl', 'Magandang umaga po, kumusta ka?'],
    ['is', 'Góðan daginn, hvað segir þú?'],
    ['ga', 'Dia duit, conas atá tú?'],
    ['cy', 'Bore da, sut wyt ti heddiw?'],
    ['lt', 'Labas rytas, kaip sekasi?'],
    ['lv', 'Labrīt, kā tev iet?'],
    ['et', 'Tere, kuidas sul läheb?'],
    ['sl', 'Dobro jutro, kako si kaj?'],
    ['az', 'Salam, necəsən?'],
    ['uz', 'Salom, yaxshimisiz?']
  ];
  out.detectLatin = latinSamples.map(item => ({ want: item[0], text: item[1], hint: item[2] || '', got: detect(item[1], item[2] || '') }));

  const scriptSamples = [
    ['ru', 'Привет, как дела?'],
    ['ru', 'Это очень длинное предложение.'],
    ['uk', 'Привіт, як справи?'],
    ['uk', 'Дякую за допомогу.'],
    ['bg', 'Здравейте, как сте?'],
    ['bg', 'Благодаря много.'],
    ['kk', 'Сәлем, қалың қалай?'],
    ['ar', 'مرحبا كيف حالك؟'],
    ['fa', 'سلام، حال شما چطور است؟'],
    ['ur', 'آپ کیسے ہیں؟'],
    ['he', 'שלום עולם'],
    ['ja', 'こんにちは世界'],
    ['ko', '안녕하세요 세계'],
    ['zh', '你好世界'],
    ['hi', 'नमस्ते दुनिया'],
    ['mr', 'मराठी भाषा खूप सुंदर आहे'],
    ['ne', 'म तपाईंलाई धेरै माया गर्छु।'],
    ['bn', 'আমি বাংলা বলি'],
    ['gu', 'નમસ્તે'],
    ['ta', 'வணக்கம்'],
    ['te', 'నమస్కారం'],
    ['kn', 'ನಮಸ್ಕಾರ'],
    ['ml', 'നമസ്കാരം'],
    ['si', 'ආයුබෝවන්'],
    ['th', 'สวัสดีครับ วันนี้สบายดีไหม'],
    ['lo', 'ສະບາຍດີ'],
    ['km', 'សួស្តី'],
    ['my', 'မင်္ဂလာပါ'],
    ['hy', 'Բարեւ'],
    ['ka', 'გამარჯობა'],
    ['el', 'Γεια σου']
  ];
  out.detectScript = scriptSamples.map(item => ({ want: item[0], text: item[1], got: detect(item[1]) }));
  out.detectUnknown = ['ሰላም', 'ᎣᏏᏲ', 'བཀྲ་ཤིས་བདེ་ལེགས', '12345 !!!'].map(text => ({ text, got: detect(text) }));

  const hintSamples = [
    ['世界', 'ja', 'ja'], ['世界', 'zh', 'zh'], ['世界', '', 'zh'], ['今日', 'ja', 'ja'], ['今日', '', 'zh'],
    ['Tak', 'pl', 'pl'], ['Tak', 'da', 'da'], ['Tak', '', 'da'],
    ['Selamat pagi', 'ms', 'ms'], ['Selamat pagi', 'id', 'id'], ['Selamat pagi', '', 'id'],
    ['Danke', '', 'de'], ['Hola', '', 'es'], ['This is English text.', '', null]
  ];
  out.detectHints = hintSamples.map(item => ({ text: item[0], hint: item[1], want: item[2], got: detect(item[0], item[1]) }));
  return out;
}

const dictSettings = { enabled: true, engine: 'dictionary', disabledHosts: [] };
const smartSettings = { enabled: true, engine: 'smart', disabledHosts: [] };
const onlineSettings = { enabled: true, engine: 'online', disabledHosts: [] };
const EN_KEY = 'anylang-settings-v1';

async function runBrowserTests() {
  // -------------------------------------------------------------------------
  section('English page: no false positives, no database downloads');
  resetMock();
  let page = await openPage('english.html', { settings: dictSettings });
  try {
    const ids = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8'];
    const englishOriginals = [
      'The city council met on Tuesday to discuss the new budget and public transport.',
      'This is a photo of the world and the weather is nice today.',
      'In the beginning there was nothing but water and light.',
      'It is what it is, and that is fine with me.',
      'You can find more information on our website, or contact us by email.',
      'No problem at all — the menu is available in English and French.',
      'The quick brown fox jumps over the lazy dog.',
      'We are open from Monday to Friday, 9am to 5pm.'
    ];
    const texts = await pageTexts(page.cdp, ids);
    const changed = texts.map((t, i) => t === englishOriginals[i] ? null : `${ids[i]} => ${JSON.stringify(t)}`).filter(Boolean);
    check('English paragraphs and button are left unchanged', changed.length === 0, changed.join('; '));
    check('button label is unchanged', (await pageTexts(page.cdp, ['cta']))[0] === 'Read more');

    const stats = await apiStats(page.cdp);
    check('no text was detected or translated on the English page', stats.detected === 0 && stats.translated === 0 && stats.failed === 0, JSON.stringify(stats));
    check('only index.txt is fetched lazily (no language database)', stats.fetchedUrls.length === 1 && stats.fetchedUrls[0] === dbBase + 'index.txt', JSON.stringify(stats.fetchedUrls));
    check('server received only the index request from /db/', JSON.stringify(dbPathsRequested()) === JSON.stringify(['/db/index.txt']), JSON.stringify(dbPathsRequested()));
    check('no dictionaries are marked loaded', Array.isArray(stats.loadedDictionaries) && stats.loadedDictionaries.length === 0, JSON.stringify(stats.loadedDictionaries));

    const report = await page.cdp.eval('window.__anyLang.getReport()');
    check('public API exposes version and expected report fields', report.script === 'AnyLanguage to English' && report.version === scriptVersion && report.url.includes('english.html'));
    check('report lists all 63 available languages from index.txt', report.availableLanguages.length === 63, 'count=' + report.availableLanguages.length);
    check('report has no errors on the English page', Array.isArray(report.errors) && report.errors.length === 0, JSON.stringify(report.errors));
    check('status reports idle / no foreign text detected', report.status.code === 'idle' && /No foreign text detected/i.test(report.status.text), JSON.stringify(report.status));
    check('status mentions that no dictionary has been loaded yet', /No dictionary loaded yet/i.test(report.status.detail), report.status.detail);
    check('settings report matches seeded engine', report.settings.engine === 'dictionary' && report.settings.enabled === true);

    const ui = await page.cdp.eval(`(() => {
      const host = document.getElementById('anylang-root');
      const sr = host && host.shadowRoot;
      const fab = sr && sr.querySelector('.al-fab');
      const panel = sr && sr.querySelector('.al-panel');
      const status = sr && sr.querySelector('[data-al-role="status"]');
      return {
        host: !!host, open: !!(host && host.shadowRoot), dataAttr: host && host.getAttribute('data-anylang-ui'),
        roots: document.querySelectorAll('#anylang-root').length, inBody: !!(host && host.parentElement === document.body),
        fab: !!fab, fabText: fab && fab.textContent, aria: fab && fab.getAttribute('aria-label'),
        expanded: fab && fab.getAttribute('aria-expanded'), panelHidden: panel ? panel.hidden : null,
        panelRole: panel && panel.getAttribute('role'), panelLabel: panel && panel.getAttribute('aria-label'),
        statusText: status && status.textContent, shadowStyle: !!(sr && sr.querySelector('style')),
        title: sr && sr.querySelector('.al-title') && sr.querySelector('.al-title').textContent,
        dbMeta: sr && sr.querySelector('[data-al-role="databases"]') && sr.querySelector('[data-al-role="databases"]').textContent,
        errorHidden: sr && sr.querySelector('[data-al-role="errors"]') && sr.querySelector('[data-al-role="errors"]').hidden,
        viewDisabled: sr && sr.querySelector('[data-al-action="toggle-view"]') && sr.querySelector('[data-al-action="toggle-view"]').disabled,
        buttons: sr ? sr.querySelectorAll('button').length : 0
      };
    })()`);
    check('dashboard host is mounted once in document.body with an open shadow root', ui.host && ui.open && ui.dataAttr === 'true' && ui.roots === 1 && ui.inBody, JSON.stringify(ui));
    check('floating button is labelled and collapsed by default', ui.fab && ui.fabText === '文A' && /Open AnyLanguage to English settings/.test(ui.aria) && ui.expanded === 'false' && ui.panelHidden === true, JSON.stringify(ui));
    check('panel has dialog semantics and a shadow-scoped stylesheet', ui.panelRole === 'dialog' && /AnyLanguage to English settings/.test(ui.panelLabel) && ui.shadowStyle && ui.title === 'AnyLanguage → English', JSON.stringify(ui));
    check('dashboard is not translated by its own engine', ui.statusText === 'No foreign text detected' && !ui.dbMeta.includes('Dictionaries:'), JSON.stringify(ui));
    check('dashboard shows no error banner and view toggle is disabled with nothing to toggle', ui.errorHidden === true && ui.viewDisabled === true, JSON.stringify(ui));
    check('page-level global is limited to the documented API name', await page.cdp.eval(`typeof window.__anyLang === 'object' && typeof window.__ANYLANG_CONFIG__ === 'object'`));
  } finally { await page.close(); }

  // -------------------------------------------------------------------------
  section('Multilingual dictionary page (offline engine)');
  resetMock();
  const expectedMultilang = {
    es: 'Hello world', fr: 'Hello world', de: 'Good morning', pt: 'Good morning', it: 'Hello',
    nl: 'Thank you', sv: 'Thank you', da: 'Thank you', fi: 'Thank you', pl: 'Thank you',
    cs: 'Thank you', hu: 'Thank you', ro: 'Thank you', tr: 'Hello', id: 'Thank you',
    ms: 'Good morning', vi: 'Thank you', uz: 'Thank you',
    ru: 'Thank you', uk: 'Thank you', bg: 'Thank you', kk: 'Hello',
    ja: 'Thank you', ko: 'Thank you', zh: 'Thank you', ar: 'Thank you', fa: 'Thank you',
    ur: 'Thank you', he: 'Hello', hi: 'Thank you', bn: 'Thank you', ta: 'Thank you',
    th: 'Thank you', el: 'Thank you'
  };
  page = await openPage('multilang.html', { settings: dictSettings, timeout: 30000 });
  try {
    const ids = Object.keys(expectedMultilang);
    const values = await pageTexts(page.cdp, ids);
    const mismatches = ids.map((id, i) => values[i] === expectedMultilang[id] ? null : `${id}: got ${JSON.stringify(values[i])}, want ${JSON.stringify(expectedMultilang[id])}`).filter(Boolean);
    check('34 phrases across 34 languages translate to the expected English', mismatches.length === 0, mismatches.join('; '));

    const enIds = ['en1', 'en2', 'en3', 'en4', 'en5'];
    const enValues = await pageTexts(page.cdp, enIds);
    const enOriginals = [
      'This is a photo of the world and the weather is nice today.',
      'Hello world, how are you?',
      'The quick brown fox jumps over the lazy dog.',
      'In the beginning there was nothing but water and light.',
      'It is what it is, and that is fine with me.'
    ];
    check('English paragraphs embedded in the foreign page stay untouched', enValues.every((v, i) => v === enOriginals[i]), JSON.stringify(enValues));

    const stats = await apiStats(page.cdp);
    const report = await page.cdp.eval('window.__anyLang.getReport()');
    check('all 34 foreign text nodes are counted as detected and translated', stats.detected === 34 && stats.translated === 34 && stats.failed === 0, JSON.stringify({ detected: stats.detected, translated: stats.translated, failed: stats.failed, skipped: stats.skipped }));
    check('dictionary engine made zero online requests and served all 34 texts from dictionaries', stats.onlineRequests === 0 && mock.requests.length === 0 && stats.dictionaryHits === 34, JSON.stringify({ online: stats.onlineRequests, dictHits: stats.dictionaryHits }));
    const loaded = stats.loadedDictionaries.slice().sort();
    const wanted = Array.from(new Set(ids)).sort();
    check('each detected language dictionary was loaded exactly once', loaded.length === wanted.length && loaded.every((c, i) => c === wanted[i]), JSON.stringify(loaded));
    check('unused dictionaries were never fetched', !stats.fetchedUrls.some(u => /\/db\/languages\/(ga|cy|eo|af)\b/.test(u)) && stats.fetchedUrls.length === 1 + wanted.length, JSON.stringify(stats.fetchedUrls.filter(u => !/languages\//.test(u))));
    const fetchedDbs = dbPathsRequested().slice().sort();
    const expectedServerDbs = ['/db/index.txt'].concat(wanted.map(c => '/db/languages/' + c + '.txt')).sort();
    check('server request log confirms lazy per-language downloads', JSON.stringify(fetchedDbs) === JSON.stringify(expectedServerDbs), JSON.stringify({ fetchedDbs: fetchedDbs.length, expected: expectedServerDbs.length }));
    check('no errors were recorded on the multilingual page', report.errors.length === 0, JSON.stringify(report.errors.slice(0, 2)));
    check('status reports translated with dictionary detail', report.status.code === 'translated' && /34 texts translated/.test(report.status.text) && /Spanish/.test(report.status.detail), JSON.stringify(report.status));
    check('lastLanguage is recorded for the status line', typeof stats.lastLang === 'string' && report.availableLanguages.includes(stats.lastLang), String(stats.lastLang));
  } finally { await page.close(); }

  // -------------------------------------------------------------------------
  section('Lazy loading: Spanish + Japanese page');
  resetMock();
  page = await openPage('spanish-japanese.html', { settings: dictSettings });
  try {
    const values = await pageTexts(page.cdp, ['es', 'ja', 'en']);
    check('Spanish and Japanese are translated and English is skipped', values[0] === 'Hello world' && values[1] === 'Thank you' && values[2] === 'This is an English sentence.', JSON.stringify(values));
    const stats = await apiStats(page.cdp);
    const files = stats.fetchedUrls.map(u => u.replace(dbBase, '')).sort();
    check('only index.txt plus es.txt and ja.txt are fetched', JSON.stringify(files) === JSON.stringify(['index.txt', 'languages/es.txt', 'languages/ja.txt']), JSON.stringify(files));
    check('server log matches the two requested language files', JSON.stringify(dbPathsRequested().slice().sort()) === JSON.stringify(['/db/index.txt', '/db/languages/es.txt', '/db/languages/ja.txt']), JSON.stringify(dbPathsRequested()));
    check('loaded dictionaries are [es, ja]', JSON.stringify(stats.loadedDictionaries.slice().sort()) === JSON.stringify(['es', 'ja']), JSON.stringify(stats.loadedDictionaries));
  } finally { await page.close(); }

  // -------------------------------------------------------------------------
  section('Excluded nodes (code, inputs, notranslate, ignored, SVGs, etc.)');
  resetMock();
  page = await openPage('skip.html', { settings: dictSettings });
  try {
    const control = (await pageTexts(page.cdp, ['control']))[0];
    check('control paragraph outside excluded nodes is translated', control === 'Hello world', JSON.stringify(control));
    const skipped = {
      pre: 'Hola mundo', code: 'Hola mundo', textarea: 'Hola mundo', editable: 'Hola mundo',
      notranslate: 'Hola mundo', 'no-translate-child': 'Hola mundo', ignored: 'Hola mundo',
      url: 'https://example.com/hola/mundo', email: 'person@example.com', numbers: '12345 !!! 67890',
      'svg-text': 'Hola mundo'
    };
    const skipIds = Object.keys(skipped);
    const skipValues = await pageTexts(page.cdp, skipIds);
    const dirty = skipIds.map((id, i) => skipValues[i] === skipped[id] ? null : `${id}: ${JSON.stringify(skipValues[i])}`).filter(Boolean);
    check('excluded subtrees and non-translatable strings are untouched', dirty.length === 0, dirty.join('; '));
    check('kbd shortcut text inside excluded markup stays untouched', (await pageTexts(page.cdp, ['kbd']))[0] === 'Hola mundo');
    check('input value attribute is untouched', await pageAttrs(page.cdp, 'input', 'value') === 'Hola mundo');
    check('template content is untouched', await page.cdp.eval(`document.getElementById('tpl').content.textContent`) === 'Hola mundo');
    const stats = await apiStats(page.cdp);
    check('only the control node is translated (no hidden processing of skipped nodes)', stats.translated === 1 && stats.detected === 1 && stats.failed === 0, JSON.stringify({ detected: stats.detected, translated: stats.translated, skipped: stats.skipped, failed: stats.failed }));
    check('non-translatable visited text (URL, email, numbers) is counted as skipped', stats.skipped === 3, 'skipped=' + stats.skipped);
    check('only the Spanish dictionary is fetched on the skip page', JSON.stringify((await apiStats(page.cdp)).loadedDictionaries) === JSON.stringify(['es']));
  } finally { await page.close(); }

  // -------------------------------------------------------------------------
  section('YouTube captions stay untouched while surrounding page text translates');
  resetMock();
  page = await openPage('youtube-captions.html', { settings: dictSettings });
  try {
    const initial = await pageTexts(page.cdp, ['video-title', 'desc', 'caption-segment']);
    check('page title/description translate while the caption segment is untouched at startup',
      initial[0] === 'Hello world' && initial[1] === 'Thank you' && initial[2] === 'Hola mundo', JSON.stringify(initial));

    await sleep(420);
    await settle(page.cdp);
    const after = await pageTexts(page.cdp, ['video-title', 'desc', 'caption-segment', 'late-caption', 'inline-caption']);
    check('caption text replaced in place while the video plays is not translated', after[2] === 'Buenos días', JSON.stringify(after));
    check('caption windows/segments added dynamically are not translated', after[3] === 'Gracias', JSON.stringify(after));
    check('caption containers added with bare text are not translated', after[4] === 'Hola mundo', JSON.stringify(after));
    check('surrounding page content still translates after dynamic captions appear', after[0] === 'Hello world' && after[1] === 'Thank you', JSON.stringify(after));

    const stats = await apiStats(page.cdp);
    check('only the two non-caption texts are translated and counted as detected',
      stats.detected === 2 && stats.translated === 2 && stats.failed === 0,
      JSON.stringify({ detected: stats.detected, translated: stats.translated, failed: stats.failed, skipped: stats.skipped }));
    check('YouTube caption page loaded only the es/de dictionaries it needed',
      JSON.stringify(stats.loadedDictionaries.slice().sort()) === JSON.stringify(['de', 'es']),
      JSON.stringify(stats.loadedDictionaries));
    check('no errors were recorded on the YouTube caption fixture',
      (await page.cdp.eval('window.__anyLang.getErrors().length')) === 0);
  } finally { await page.close(); }

  // -------------------------------------------------------------------------
  section('YouTube titles stay in their original language while other text translates');
  resetMock();
  page = await openPage('youtube-titles.html', { settings: dictSettings });
  try {
    const initial = await pageTexts(page.cdp, [
      'watch-title', 'legacy-watch-title', 'video-title', 'lockup-title', 'short-title',
      'player-title', 'player-title-text', 'description', 'subtitle'
    ]);
    check('watch, feed, Shorts and player titles are untouched at startup',
      JSON.stringify(initial.slice(0, 7)) === JSON.stringify(['Hola mundo', 'Buenas noches', 'Buenos días', 'Gracias', 'Hola mundo', 'Hola mundo', 'Gracias']),
      JSON.stringify(initial.slice(0, 7)));
    check('non-title text on the YouTube title fixture still translates',
      initial[7] === 'Hello world' && initial[8] === 'Thank you', JSON.stringify(initial.slice(7)));

    await page.cdp.eval('window.__changeYoutubeTitles()');
    await sleep(180);
    await settle(page.cdp);
    const after = await pageTexts(page.cdp, ['watch-title', 'video-title', 'late-title', 'late-short-title']);
    check('titles replaced in place by YouTube navigation stay untranslated',
      after[0] === 'Buenos días' && after[1] === 'Buenas tardes', JSON.stringify(after.slice(0, 2)));
    check('video and Shorts titles added by YouTube navigation stay untranslated',
      after[2] === 'Hola mundo' && after[3] === 'Gracias', JSON.stringify(after.slice(2)));

    const stats = await apiStats(page.cdp);
    check('only non-title text is translated and counted as detected',
      stats.detected === 2 && stats.translated === 2 && stats.failed === 0,
      JSON.stringify({ detected: stats.detected, translated: stats.translated, failed: stats.failed, skipped: stats.skipped }));
    check('YouTube title page loaded only the es/de dictionaries it needed',
      JSON.stringify(stats.loadedDictionaries.slice().sort()) === JSON.stringify(['de', 'es']),
      JSON.stringify(stats.loadedDictionaries));
    check('no errors were recorded on the YouTube title fixture',
      (await page.cdp.eval('window.__anyLang.getErrors().length')) === 0);
  } finally { await page.close(); }

  // -------------------------------------------------------------------------
  section('Dynamic DOM, text mutation and open shadow roots');
  resetMock();
  page = await openPage('dynamic.html', { settings: dictSettings });
  try {
    const initial = await pageTexts(page.cdp, ['static', 'mutate']);
    const shadowInitial = await page.cdp.eval(`([
      document.getElementById('shadow-host').shadowRoot.getElementById('shadow-text').textContent,
      document.getElementById('nested-host').shadowRoot.getElementById('inner-host').shadowRoot.getElementById('nested-shadow-text').textContent,
      document.getElementById('ignored-host').shadowRoot.getElementById('ignored-shadow-text').textContent
    ])`);
    check('static and open shadow root text is translated at startup', initial[0] === 'Hello world' && initial[1] === 'Hello world' && shadowInitial[0] === 'Hello world' && shadowInitial[1] === 'Thank you' && shadowInitial[2] === 'Hola mundo', JSON.stringify({ initial, shadowInitial }));
    check('ignored host shadow root is not translated', shadowInitial[2] === 'Hola mundo');

    await sleep(760);
    await settle(page.cdp);
    const after = await pageTexts(page.cdp, ['dynamic-text', 'mutate']);
    check('text added after startup is translated via MutationObserver', after[0] === 'Hello world', JSON.stringify(after));
    check('replaced text content is re-detected and translated', after[1] === 'Thank you', JSON.stringify(after));

    // New content inside an ignored subtree must stay untranslated.
    await page.cdp.eval(`(() => { const box = document.createElement('div'); box.setAttribute('translate', 'no'); box.innerHTML = '<span id="late-ignored">Hola mundo</span>'; document.querySelector('main').appendChild(box); })()`);
    await sleep(180);
    await settle(page.cdp);
    check('dynamically added text inside [translate=no] is not translated', (await pageTexts(page.cdp, ['late-ignored']))[0] === 'Hola mundo');

    // A second pass must not retranslate nodes already replaced.
    const beforeStats = await apiStats(page.cdp);
    await sleep(120);
    await settle(page.cdp);
    const afterStats = await apiStats(page.cdp);
    check('already-translated nodes are not translated again on later passes', afterStats.translated === beforeStats.translated && afterStats.translated === 5, JSON.stringify({ before: beforeStats.translated, after: afterStats.translated }));
    check('dynamic page stats are consistent', afterStats.detected === 5 && afterStats.failed === 0 && beforeStats.loadedDictionaries.sort().join(',') === 'de,es', JSON.stringify({ detected: afterStats.detected, failed: afterStats.failed, loaded: beforeStats.loadedDictionaries }));
  } finally { await page.close(); }

  // -------------------------------------------------------------------------
  section('Client-rendered (PWA-like) page');
  resetMock();
  page = await openPage('app.html', { settings: dictSettings });
  try {
    check('initial English loading label is untouched', (await pageTexts(page.cdp, ['loading']))[0] === 'Loading application…');
    await sleep(500);
    await settle(page.cdp);
    const values = await pageTexts(page.cdp, ['app-title', 'app-body']);
    check('asynchronously rendered content is translated by the observer', values[0] === 'Thank you' && values[1] === 'Hello world', JSON.stringify(values));
    const stats = await apiStats(page.cdp);
    check('app page loaded only the de/es dictionaries', JSON.stringify(stats.loadedDictionaries.slice().sort()) === JSON.stringify(['de', 'es']) && stats.failed === 0, JSON.stringify({ loaded: stats.loadedDictionaries, failed: stats.failed }));
  } finally { await page.close(); }

  // -------------------------------------------------------------------------
  section('Language hints and kanji-only Japanese');
  resetMock();
  page = await openPage('kanji-hint.html', { settings: dictSettings });
  try {
    const values = await pageTexts(page.cdp, ['kanji-ja', 'kanji-plain', 'hint-da', 'hint-pl']);
    check('kanji-only text with lang="ja" uses the Japanese dictionary', values[0] === 'Today', JSON.stringify(values));
    check('kanji-only text without a hint is treated as Chinese', values[1] === 'World', JSON.stringify(values));
    check('hint breaks the "Tak" tie toward Danish ("Thank you")', values[2] === 'Thank you', JSON.stringify(values));
    check('hint breaks the "Tak" tie toward Polish ("Yes")', values[3] === 'Yes', JSON.stringify(values));
    const stats = await apiStats(page.cdp);
    check('hinted page loaded exactly ja, zh, da and pl dictionaries', JSON.stringify(stats.loadedDictionaries.slice().sort()) === JSON.stringify(['da', 'ja', 'pl', 'zh']), JSON.stringify(stats.loadedDictionaries));
    check('hinted page finished without failures', stats.failed === 0 && (await page.cdp.eval('window.__anyLang.getErrors().length')) === 0);
  } finally { await page.close(); }

  // -------------------------------------------------------------------------
  section('Shadow DOM dashboard isolation from hostile page CSS');
  resetMock();
  page = await openPage('hostile.html', { settings: dictSettings });
  try {
    const msg = (await pageTexts(page.cdp, ['msg']))[0];
    check('hostile page text still translates', msg === 'Hello world', JSON.stringify(msg));
    const fabStyle = await page.cdp.eval(`(() => {
      const host = document.getElementById('anylang-root');
      const sr = host.shadowRoot;
      const fab = sr.querySelector('.al-fab');
      const cs = getComputedStyle(fab);
      const rect = fab.getBoundingClientRect();
      fab.click();
      const panel = sr.querySelector('.al-panel');
      const ps = getComputedStyle(panel);
      return { display: cs.display, fontSize: cs.fontSize, color: cs.color, position: cs.position, zIndex: cs.zIndex, rect: { w: rect.width, h: rect.height, visible: rect.width > 0 && rect.height > 0 }, panelVisible: !panel.hidden, panelPosition: ps.position, panelFont: getComputedStyle(sr.querySelector('.al-title')).fontSize, textTransform: getComputedStyle(sr.querySelector('.al-title')).textTransform };
    })()`);
    check('FAB keeps its own styles despite hostile page CSS', fabStyle.display !== 'none' && fabStyle.fontSize === '14px' && fabStyle.color === 'rgb(232, 238, 252)' && fabStyle.position === 'fixed' && fabStyle.zIndex === '2147483646', JSON.stringify(fabStyle));
    check('FAB has a visible clickable box and opens the panel', fabStyle.rect.visible && fabStyle.panelVisible && fabStyle.panelPosition === 'fixed', JSON.stringify(fabStyle.rect));
    check('panel typography is isolated from page uppercase/letter-spacing rules', fabStyle.panelFont === '14px' && fabStyle.textTransform === 'none', JSON.stringify(fabStyle));
  } finally { await page.close(); }
  // -------------------------------------------------------------------------
  section('Smart engine: exact dictionary matches offline, sentences online');
  resetMock('ok', 'ok');
  page = await openPage('smart.html', { settings: smartSettings });
  try {
    const values = await pageTexts(page.cdp, ['ru-exact', 'de-exact', 'ru-sentence', 'ja-sentence', 'en']);
    check('exact matches are served from the dictionary', values[0] === 'Thank you' && values[1] === 'Thank you', JSON.stringify(values));
    check('sentences not in the dictionary are sent to MyMemory', values[2] === 'M(ru): Привет, мир!' && values[3] === 'M(ja): こんにちは、世界！', JSON.stringify(values));
    check('English text is untouched in smart mode', values[4] === 'This is English text that must stay untouched.', JSON.stringify(values[4]));
    check('MyMemory received exactly the two sentence requests (not the exact matches)', mock.requests.length === 2 && mock.requests.every(r => r.provider === 'mymemory') && mock.requests.some(r => r.langpair === 'ru|en' && r.q === 'Привет, мир!') && mock.requests.some(r => r.langpair === 'ja|en' && r.q === 'こんにちは、世界！'), JSON.stringify(mock.requests));
    const stats = await apiStats(page.cdp);
    check('smart stats: 2 dictionary hits, 2 online hits, 4 translated, 0 failures', stats.dictionaryHits === 2 && stats.onlineRequests === 2 && stats.onlineHits === 2 && stats.onlineFailures === 0 && stats.dictionaryFallbacks === 0 && stats.translated === 4 && stats.failed === 0, JSON.stringify({ d: stats.dictionaryHits, or: stats.onlineRequests, oh: stats.onlineHits, of: stats.onlineFailures, fb: stats.dictionaryFallbacks, tr: stats.translated, failed: stats.failed }));
    check('smart page loaded exactly de, ja and ru dictionaries', JSON.stringify(stats.loadedDictionaries.slice().sort()) === JSON.stringify(['de', 'ja', 'ru']), JSON.stringify(stats.loadedDictionaries));
    check('no errors were recorded in smart mode', (await page.cdp.eval('window.__anyLang.getErrors().length')) === 0);
    const report = await page.cdp.eval('window.__anyLang.getReport()');
    check('report status is translated with detected language detail', report.status.code === 'translated' && /4 texts translated/.test(report.status.text) && /Detected:/.test(report.status.detail), JSON.stringify(report.status));
  } finally { await page.close(); }

  // -------------------------------------------------------------------------
  section('Online fallback chain: MyMemory errors fall back to Google');
  resetMock('fail', 'ok');
  page = await openPage('online.html', { settings: smartSettings });
  try {
    const ids = ['ja', 'ru', 'ja-nomatch', 'ru-nomatch'];
    const originals = ['こんにちは、世界！', 'Привет, мир!', '吾輩は猫である', 'Это очень длинное предложение без знакомых слов.'];
    const values = await pageTexts(page.cdp, ids);
    const wanted = ['G(ja): ' + originals[0], 'G(ru): ' + originals[1], 'G(ja): ' + originals[2], 'G(ru): ' + originals[3]];
    check('all four texts are translated by Google after MyMemory returns HTTP 500', values.every((v, i) => v === wanted[i]), JSON.stringify(values));
    const my = mock.requests.filter(r => r.provider === 'mymemory');
    const goog = mock.requests.filter(r => r.provider === 'google');
    check('provider chain tried MyMemory then Google for each text', my.length === 4 && goog.length === 4 && originals.every(t => my.some(r => r.q === t) && goog.some(r => r.q === t)), JSON.stringify({ my: my.length, goog: goog.length }));
    const stats = await apiStats(page.cdp);
    check('fallback success is not counted as a failure', stats.onlineRequests === 4 && stats.onlineHits === 4 && stats.onlineFailures === 0 && stats.failed === 0 && stats.translated === 4, JSON.stringify({ or: stats.onlineRequests, oh: stats.onlineHits, of: stats.onlineFailures, failed: stats.failed, tr: stats.translated }));
    check('Google fallback produced no diagnostics errors', (await page.cdp.eval('window.__anyLang.getErrors().length')) === 0);
  } finally { await page.close(); }

  section('Provider error modes (quota, warning text, empty result) fall back');
  resetMock('ok', 'ok');
  page = await openPage('online.html', { settings: onlineSettings });
  try {
    for (const mode of ['quota', 'warning', 'empty', 'fail']) {
      resetMock(mode, 'ok');
      const phrase = 'Provider test ' + mode;
      const res = await page.cdp.eval(`window.__anyLang.translateText(${JSON.stringify(phrase)}, 'ru', { engine: 'online' })`);
      check(`MyMemory "${mode}" response falls back to Google`, res.text === 'G(ru): ' + phrase && res.engine === 'online' && res.lang === 'ru' && mock.requests.length === 2 && mock.requests[0].provider === 'mymemory' && mock.requests[1].provider === 'google', JSON.stringify({ res, requests: mock.requests }));
    }
    resetMock('fail', 'fail');
    const bothFail = await page.cdp.eval(`window.__anyLang.translateText('Both providers down', 'ru', { engine: 'online' }).then(r => ({ ok: true, r }), e => ({ ok: false, message: e.message }))`);
    check('when both providers fail the error reports both reasons', bothFail.ok === false && /MyMemory/i.test(bothFail.message) && /google/i.test(bothFail.message), JSON.stringify(bothFail));
  } finally { await page.close(); }

  section('Both providers failing: dictionary partial fallback and isolated failures');
  resetMock('fail', 'fail');
  page = await openPage('online.html', { settings: smartSettings });
  try {
    const values = await pageTexts(page.cdp, ['ja', 'ru', 'ja-nomatch', 'ru-nomatch']);
    check('dictionary partial fallback translates known words when online providers fail', values[0] === 'Good afternoon、world！' && values[1] === 'Hello, world!', JSON.stringify(values.slice(0, 2)));
    check('texts with no dictionary match stay unchanged when online providers fail', values[2] === '吾輩は猫である' && values[3] === 'Это очень длинное предложение без знакомых слов.', JSON.stringify(values.slice(2)));
    const stats = await apiStats(page.cdp);
    check('fallback stats: 2 fallbacks, 2 failed, 4 online failures, 0 online hits', stats.dictionaryFallbacks === 2 && stats.failed === 2 && stats.onlineFailures === 4 && stats.onlineHits === 0 && stats.translated === 2 && stats.onlineRequests === 4, JSON.stringify({ fb: stats.dictionaryFallbacks, failed: stats.failed, of: stats.onlineFailures, oh: stats.onlineHits, tr: stats.translated, or: stats.onlineRequests }));
    check('each provider attempt was made for all four texts', mock.requests.filter(r => r.provider === 'mymemory').length === 4 && mock.requests.filter(r => r.provider === 'google').length === 4, JSON.stringify(mock.requests.map(r => r.provider)));
    const report = await page.cdp.eval('window.__anyLang.getReport()');
    check('online failures are recorded in diagnostics', report.errors.length === 4 && report.errors.every(e => e.scope === 'online'), JSON.stringify(report.errors.slice(0, 2)));
    check('status detail surfaces the failed count', report.status.code === 'translated' && /2 texts translated/.test(report.status.text) && /2 failed/.test(report.status.detail), JSON.stringify(report.status));
    const errorsUi = await page.cdp.eval(`(() => { const sr = document.getElementById('anylang-root').shadowRoot; const el = sr.querySelector('[data-al-role="errors"]'); return { hidden: el.hidden, text: el.textContent }; })()`);
    check('dashboard error banner shows the latest issue', errorsUi.hidden === false && /online/.test(errorsUi.text) && /Recent issues \(4\)/.test(errorsUi.text), JSON.stringify(errorsUi));
  } finally { await page.close(); }

  // -------------------------------------------------------------------------
  section('Deduplication and caching of repeated online text');
  resetMock('ok', 'ok');
  page = await openPage('repeat.html', { settings: smartSettings });
  try {
    const values = await pageTexts(page.cdp, ['r1', 'r2', 'r3', 'en']);
    check('all repeated nodes receive the translation', values[0] === 'M(ru): Привет, мир!' && values[1] === values[0] && values[2] === values[0] && values[3] === 'This is English.', JSON.stringify(values));
    check('identical concurrent texts result in a single online request', mock.requests.length === 1 && mock.requests[0].provider === 'mymemory' && mock.requests[0].langpair === 'ru|en' && mock.requests[0].q === 'Привет, мир!', JSON.stringify(mock.requests));
    const stats = await apiStats(page.cdp);
    check('dedupe stats: 1 online request, 1 hit, 3 translated, ru dictionary loaded once', stats.onlineRequests === 1 && stats.onlineHits === 1 && stats.translated === 3 && stats.failed === 0 && JSON.stringify(stats.loadedDictionaries) === JSON.stringify(['ru']), JSON.stringify({ or: stats.onlineRequests, oh: stats.onlineHits, tr: stats.translated, loaded: stats.loadedDictionaries }));
    check('repeated text fetched ru.txt exactly once', stats.fetchedUrls.filter(u => u.endsWith('ru.txt')).length === 1 && stats.fetchedUrls.length === 2, JSON.stringify(stats.fetchedUrls));
  } finally { await page.close(); }

  // -------------------------------------------------------------------------
  section('Online-only engine, chunking and entity decoding');
  resetMock('ok', 'ok');
  page = await openPage('minimal.html', { settings: onlineSettings });
  try {
    const values = await pageTexts(page.cdp, ['msg', 'en']);
    check('online engine translates without loading a language dictionary', values[0] === 'M(es): Hola mundo' && values[1] === 'This is English.', JSON.stringify(values));
    let stats = await apiStats(page.cdp);
    check('online-only page fetched only index.txt', JSON.stringify(stats.fetchedUrls) === JSON.stringify([dbBase + 'index.txt']) && stats.loadedDictionaries.length === 0, JSON.stringify(stats.fetchedUrls));
    check('online-only stats show one request and one hit', stats.onlineRequests === 1 && stats.onlineHits === 1 && stats.dictionaryHits === 0 && stats.failed === 0, JSON.stringify({ or: stats.onlineRequests, oh: stats.onlineHits, dh: stats.dictionaryHits }));

    resetMock('ok', 'ok');
    const chunk = await page.cdp.eval(`(async () => { window.__anyLang.OnlineTranslator.maxChunkBytes = 9; return window.__anyLang.translateText('こんにちは世界', 'ja'); })()`);
    check('long multi-byte text is split into byte-limited chunks and reassembled', chunk.text === 'M(ja): こんにM(ja): ちは世M(ja): 界' && chunk.engine === 'online', JSON.stringify(chunk));
    check('chunked text produced one request per chunk in order', mock.requests.length === 3 && mock.requests.every(r => r.provider === 'mymemory' && r.langpair === 'ja|en') && JSON.stringify(mock.requests.map(r => r.q)) === JSON.stringify(['こんに', 'ちは世', '界']), JSON.stringify(mock.requests));

    resetMock('ok', 'ok');
    const entity = await page.cdp.eval(`window.__anyLang.translateText('A & B < C', 'ru', { engine: 'online' })`);
    check('HTML entities in provider responses are decoded', entity.text === 'M(ru): A & B < C' && mock.requests.length === 1 && mock.requests[0].q === 'A & B < C', JSON.stringify({ entity, requests: mock.requests }));

    stats = await apiStats(page.cdp);
    check('online-only page still never loaded a language file', JSON.stringify(stats.fetchedUrls) === JSON.stringify([dbBase + 'index.txt']), JSON.stringify(stats.fetchedUrls));
  } finally { await page.close(); }
  // -------------------------------------------------------------------------
  section('Helpers, dictionary matching, caching and public API');
  resetMock('ok', 'ok');
  page = await openPage('minimal.html', { settings: dictSettings });
  try {
    const unit = await page.cdp.eval(`(${collectUnitResults.toString()})()`);
    const pi = unit.parseIndex;
    check('parseIndex folds/dedupes RTL markers, keeps 7 fields and skips malformed/duplicate rows',
      pi.length === 2 && pi[0].code === 'xx' && pi[0].name === 'Test Lang' && pi[0].native === 'Native' &&
      pi[0].file === 'languages/xx.txt' && pi[0].direction === 'rtl' && JSON.stringify(pi[0].markers) === JSON.stringify(['hello', 'world']) && pi[0].signals === 'áé' &&
      pi[1].code === 'yy' && pi[1].direction === 'ltr' && pi[1].native === 'N2' && JSON.stringify(pi[1].markers) === JSON.stringify(['a', 'b']),
      JSON.stringify(pi));

    const pd = unit.parseDb;
    check('parseDatabase applies metadata, folds keys, keeps first definition and ignores bad lines',
      pd.meta.code === 'xx' && pd.meta.name === 'Test' && pd.meta.native === 'Nat' && pd.meta.direction === 'rtl' &&
      JSON.stringify(pd.meta.markers) === JSON.stringify(['foo', 'bar']) && pd.meta.signals === 'abc' &&
      JSON.stringify(pd.entries) === JSON.stringify([['hola', 'Hello'], ['cafe', 'Coffee'], ['plain', 'Plain english']]) &&
      JSON.stringify(pd.keys) === JSON.stringify(['plain', 'cafe', 'hola']) && pd.list.length === 3,
      JSON.stringify(pd));

    check('utf8Length counts UTF-8 bytes accurately', unit.utf8.abc === 3 && unit.utf8.eacute === 2 && unit.utf8.cjk === 3 && unit.utf8.emoji === 4 && unit.utf8.empty === 0, JSON.stringify(unit.utf8));
    check('splitTextByBytes chunks short, ASCII, word-boundary, CJK and emoji text',
      JSON.stringify(unit.split.short) === JSON.stringify(['hello']) &&
      JSON.stringify(unit.split.ascii) === JSON.stringify(['abcd', 'efgh', 'ij']) &&
      JSON.stringify(unit.split.words) === JSON.stringify(['hello ', 'world ', 'again']) &&
      JSON.stringify(unit.split.cjk) === JSON.stringify(['こんに', 'ちは世', '界']) &&
      JSON.stringify(unit.split.emoji) === JSON.stringify(['😀', '😀', '😀']),
      JSON.stringify(unit.split));
    check('long mixed text round-trips within the byte limit', unit.split.long.joinedSame && unit.split.long.maxBytes <= 40 && unit.split.long.chunks >= 6, JSON.stringify(unit.split.long));

    const st = unit.settings;
    check('normalizeSettings applies defaults and sanitizes invalid or duplicate hosts',
      JSON.stringify(st.empty) === JSON.stringify({ enabled: true, engine: 'smart', disabledHosts: [] }) &&
      st.invalid.enabled === false && st.invalid.engine === 'smart' &&
      JSON.stringify(st.invalid.disabledHosts) === JSON.stringify(['example.com', '*.foo.com', 'sub.bar.org']) &&
      st.upper.engine === 'smart' && st.online.engine === 'online' && st.online.enabled === true,
      JSON.stringify(st));
    const hs = unit.hosts;
    check('hostMatches supports wildcards, subdomains and rejects lookalike suffixes',
      hs.wildcardSub && hs.wildcardDeep && hs.wildcardApex && hs.bareSub && hs.bareExact && !hs.notSuffix && !hs.notTld && hs.urlPattern && !hs.empty && !hs.miss,
      JSON.stringify(hs));

    const d = unit.dict;
    check('dictionary exact match folds stress marks/diacritics and preserves surrounding whitespace',
      d.ruExact.text === 'Thank you' && d.ruExact.exact === true && d.ruExact.coverage === 1 && d.ruExact.matches === 1 &&
      d.ruWhitespace.text === '  Thank you  ' && d.ruWhitespace.exact === true &&
      d.deExact.text === 'Thank you' && d.zhExact.text === 'Thank you' && d.jaExact.text === 'Thank you' && d.deExact.exact === true,
      JSON.stringify(d));
    check('dictionary partial translation joins known words and reports coverage',
      d.ruPartial.text === 'Hello, world!' && d.ruPartial.exact === false && d.ruPartial.matches === 2 && Math.abs(d.ruPartial.coverage - 0.75) < 1e-9 &&
      d.esPartial.text === 'Hello world' && d.esPartial.matches === 2 && Math.abs(d.esPartial.coverage - 0.9) < 1e-9 &&
      d.esPunct.text === 'Hello, world!' &&
      d.jaPartial.text === 'これは worldです' && d.jaPartial.matches === 1 && Math.abs(d.jaPartial.coverage - 2 / 7) < 1e-9,
      JSON.stringify(d));
    check('dictionary respects word boundaries and returns null when nothing matches',
      d.esNoBoundary === null && d.esNull === null && d.empty === null && d.nullDb === null, JSON.stringify(d));
    check('database metadata from files carries native names and detection markers',
      unit.dbMeta.es.name === 'Spanish' && unit.dbMeta.es.native === 'Español' && unit.dbMeta.es.direction === 'ltr' && unit.dbMeta.es.markers.includes('hola') && unit.dbMeta.zh.native === '中文', JSON.stringify(unit.dbMeta));

    const c = unit.cache;
    check('translation service caches identical dictionary requests',
      c.first.text === 'Thank you' && c.second.text === 'Thank you' && c.first.engine === 'dictionary' && c.cacheHitsDelta === 1 && c.dictionaryHitsDelta === 1, JSON.stringify(c));
    check('translateText accepts an engine override and returns structured results',
      unit.api.dictResult.text === 'Thank you' && unit.api.dictResult.engine === 'dictionary' && unit.api.dictResult.lang === 'de', JSON.stringify(unit.api.dictResult));
    check('dictionary-only misses and unsupported language codes reject with clear errors',
      /No dictionary match/.test(unit.api.noMatch) && /Unsupported language: xx/.test(unit.api.unsupported), JSON.stringify({ noMatch: unit.api.noMatch, unsupported: unit.api.unsupported }));
    check('detectLanguage API honors the document language and English guard', unit.api.detectZh === 'zh' && unit.api.detectEn === null, JSON.stringify(unit.api));
    check('public API exposes documented helper functions', JSON.stringify(unit.api.helperKeys) === JSON.stringify(['hostMatches', 'normalizeSettings', 'parseDatabase', 'parseIndex', 'splitTextByBytes', 'utf8Length']), JSON.stringify(unit.api.helperKeys));

    const enBad = unit.detectEnglish.filter(x => x.result !== null);
    check(`English guard rejects all ${unit.detectEnglish.length} English samples`, enBad.length === 0, JSON.stringify(enBad));
    const latinBad = unit.detectLatin.filter(x => x.got !== x.want);
    check(`Latin-script detection matches all ${unit.detectLatin.length} sentences`, latinBad.length === 0, JSON.stringify(latinBad));
    const scriptBad = unit.detectScript.filter(x => x.got !== x.want);
    check(`Unicode-script detection matches all ${unit.detectScript.length} samples`, scriptBad.length === 0, JSON.stringify(scriptBad));
    const unknownBad = unit.detectUnknown.filter(x => x.got !== null);
    check('unsupported scripts and non-linguistic text are not detected', unknownBad.length === 0, JSON.stringify(unknownBad));
    const hintBad = unit.detectHints.filter(x => x.got !== x.want);
    check(`language hints and tie-breaking match all ${unit.detectHints.length} hint cases`, hintBad.length === 0, JSON.stringify(hintBad));
    console.log(`INFO detection samples: ${unit.detectEnglish.length} English, ${unit.detectLatin.length} Latin, ${unit.detectScript.length} scripts, ${unit.detectHints.length} hints`);
  } finally { await page.close(); }

  // -------------------------------------------------------------------------
  section('Dashboard controls, view toggle, pause, site disable and persistence');
  resetMock('ok', 'ok');
  page = await openPage('minimal.html', { settings: dictSettings });
  try {
    const uiState = () => page.cdp.eval(`(() => {
      const host = document.getElementById('anylang-root');
      const sr = host && host.shadowRoot;
      if (!sr) return null;
      const panel = sr.querySelector('.al-panel');
      const fab = sr.querySelector('.al-fab');
      const q = sel => sr.querySelector(sel);
      const statusEl = q('.al-status');
      return {
        hidden: panel.hidden, expanded: fab.getAttribute('aria-expanded'),
        status: q('[data-al-role="status"]').textContent, detail: q('[data-al-role="detail"]').textContent,
        code: statusEl.getAttribute('data-code'), dbMeta: q('[data-al-role="databases"]').textContent,
        viewText: q('[data-al-action="toggle-view"]').textContent, viewDisabled: q('[data-al-action="toggle-view"]').disabled,
        autoChecked: q('[data-al-field="enabled"]').checked, engine: q('[data-al-field="engine"]').value,
        siteDisabled: q('[data-al-field="site-disabled"]').checked, errorHidden: q('[data-al-role="errors"]').hidden,
        errorText: q('[data-al-role="errors"]').textContent,
        opts: Array.from(q('[data-al-field="engine"]').options).map(o => o.value),
        active: sr.activeElement ? sr.activeElement.className : null,
        roots: document.querySelectorAll('#anylang-root').length
      };
    })()`);
    const clickUi = sel => page.cdp.eval(`document.getElementById('anylang-root').shadowRoot.querySelector(${JSON.stringify(sel)}).click()`);
    const setCheckbox = (sel, value) => page.cdp.eval(`(() => { const el = document.getElementById('anylang-root').shadowRoot.querySelector(${JSON.stringify(sel)}); el.checked = ${value ? 'true' : 'false'}; el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    const setSelect = (sel, value) => page.cdp.eval(`(() => { const el = document.getElementById('anylang-root').shadowRoot.querySelector(${JSON.stringify(sel)}); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    const pressKey = init => page.cdp.eval(`(() => { const ev = new KeyboardEvent('keydown', ${JSON.stringify(init)}); const dispatched = document.dispatchEvent(ev); return { dispatched, prevented: ev.defaultPrevented }; })()`);
    const storedSettings = () => page.cdp.eval(`JSON.parse(localStorage.getItem(${JSON.stringify(EN_KEY)}) || 'null')`);

    check('minimal fixture is translated before interacting with the dashboard', (await pageTexts(page.cdp, ['msg', 'en']))[0] === 'Hello world');
    let s = await uiState();
    check('initial dashboard state shows translated status, engine and loaded dictionary',
      s.hidden === true && s.expanded === 'false' && s.status === '1 text translated' && s.code === 'translated' &&
      /Detected: Spanish/.test(s.detail) && /Dictionaries: Spanish/.test(s.detail) && /Spanish \(es\)/.test(s.dbMeta) &&
      s.viewText === 'Show original' && s.viewDisabled === false && s.autoChecked === true &&
      s.engine === 'dictionary' && s.siteDisabled === false && s.errorHidden === true && s.roots === 1,
      JSON.stringify(s));
    check('engine select offers smart, dictionary and online in order', JSON.stringify(s.opts) === JSON.stringify(['smart', 'dictionary', 'online']), JSON.stringify(s.opts));

    await clickUi('.al-fab');
    s = await uiState();
    check('clicking the FAB opens the panel, updates aria-expanded and moves focus to it', s.hidden === false && s.expanded === 'true' && /al-panel/.test(String(s.active)), JSON.stringify({ hidden: s.hidden, expanded: s.expanded, active: s.active }));
    const esc = await pressKey({ key: 'Escape', bubbles: true, cancelable: true });
    s = await uiState();
    check('Escape closes the open panel', esc.prevented === true && s.hidden === true && s.expanded === 'false', JSON.stringify({ esc, hidden: s.hidden }));
    const keyToggle = { key: 'T', code: 'KeyT', altKey: true, shiftKey: true, ctrlKey: false, metaKey: false, bubbles: true, cancelable: true };
    const openKey = await pressKey(keyToggle);
    s = await uiState();
    const closeKey = await pressKey(keyToggle);
    const sClosed = await uiState();
    check('Alt+Shift+T toggles the panel open and closed', openKey.prevented === true && s.hidden === false && closeKey.prevented === true && sClosed.hidden === true, JSON.stringify({ openKey, closeKey, openHidden: s.hidden, closeHidden: sClosed.hidden }));

    await clickUi('.al-fab');
    await clickUi('[data-al-action="toggle-view"]');
    await settle(page.cdp);
    s = await uiState();
    check('"Show original" restores the untranslated page and updates the button/status',
      (await pageTexts(page.cdp, ['msg']))[0] === 'Hola mundo' && s.viewText === 'Show English' && s.code === 'original' && s.status === 'Showing original text' && s.viewDisabled === false,
      JSON.stringify({ msg: (await pageTexts(page.cdp, ['msg']))[0], s }));

    await page.cdp.eval(`(() => { const p = document.createElement('p'); p.id = 'orig-added'; p.textContent = 'Danke'; document.querySelector('main').appendChild(p); })()`);
    await sleep(160);
    await settle(page.cdp);
    check('content added while showing original stays untranslated', (await pageTexts(page.cdp, ['orig-added']))[0] === 'Danke');

    await clickUi('[data-al-action="toggle-view"]');
    await settle(page.cdp);
    s = await uiState();
    const shownAgain = await pageTexts(page.cdp, ['msg', 'orig-added']);
    check('"Show English" re-applies cached translations and translates pending content',
      shownAgain[0] === 'Hello world' && shownAgain[1] === 'Thank you' && s.viewText === 'Show original' && s.code === 'translated' && /2 texts translated/.test(s.status),
      JSON.stringify({ shownAgain, status: s.status, viewText: s.viewText, code: s.code }));

    resetMock('ok', 'ok');
    await setSelect('[data-al-field="engine"]', 'online');
    await settle(page.cdp);
    s = await uiState();
    const onlineTexts = await pageTexts(page.cdp, ['msg', 'orig-added']);
    check('switching to online engine retranslates visible content through MyMemory',
      onlineTexts[0] === 'M(es): Hola mundo' && onlineTexts[1] === 'M(de): Danke' && s.engine === 'online' && mock.requests.length === 2 && s.viewText === 'Show original',
      JSON.stringify({ onlineTexts, engine: s.engine, requests: mock.requests.map(r => r.langpair) }));
    let stats = await apiStats(page.cdp);
    check('online switch did not download additional dictionaries', JSON.stringify(stats.loadedDictionaries.slice().sort()) === JSON.stringify(['de', 'es']) && JSON.stringify(stats.fetchedUrls.map(u => u.replace(dbBase, '')).sort()) === JSON.stringify(['index.txt', 'languages/de.txt', 'languages/es.txt']), JSON.stringify(stats.fetchedUrls));

    await setSelect('[data-al-field="engine"]', 'dictionary');
    await settle(page.cdp);
    s = await uiState();
    const backOffline = await pageTexts(page.cdp, ['msg', 'orig-added']);
    check('switching back to dictionary restores offline translations without new online requests',
      backOffline[0] === 'Hello world' && backOffline[1] === 'Thank you' && s.engine === 'dictionary' && mock.requests.length === 2 && /2 texts translated/.test(s.status),
      JSON.stringify({ backOffline, engine: s.engine, requests: mock.requests.length, status: s.status }));

    await setCheckbox('[data-al-field="enabled"]', false);
    await settle(page.cdp);
    s = await uiState();
    const pausedTexts = await pageTexts(page.cdp, ['msg', 'orig-added']);
    check('unchecking auto-translate restores original text, pauses and disables the view toggle',
      pausedTexts[0] === 'Hola mundo' && pausedTexts[1] === 'Danke' && s.autoChecked === false && s.code === 'paused' && s.status === 'Auto-translation paused' && s.viewDisabled === true,
      JSON.stringify({ pausedTexts, autoChecked: s.autoChecked, code: s.code, status: s.status, viewDisabled: s.viewDisabled }));

    await page.cdp.eval(`(() => { const p = document.createElement('p'); p.id = 'paused-added'; p.textContent = 'Danke'; document.querySelector('main').appendChild(p); })()`);
    await sleep(160);
    await settle(page.cdp);
    stats = await apiStats(page.cdp);
    check('new content added while paused is left untouched and not detected',
      (await pageTexts(page.cdp, ['paused-added']))[0] === 'Danke' && stats.detected === 2 && stats.translated === 2,
      JSON.stringify({ text: (await pageTexts(page.cdp, ['paused-added']))[0], detected: stats.detected, translated: stats.translated }));

    await setCheckbox('[data-al-field="enabled"]', true);
    await settle(page.cdp);
    s = await uiState();
    const resumedTexts = await pageTexts(page.cdp, ['msg', 'orig-added', 'paused-added']);
    check('re-enabling auto-translate translates paused and pending content',
      resumedTexts[0] === 'Hello world' && resumedTexts[1] === 'Thank you' && resumedTexts[2] === 'Thank you' &&
      s.autoChecked === true && s.code === 'translated' && s.viewDisabled === false && /3 texts translated/.test(s.status),
      JSON.stringify({ resumedTexts, status: s.status, code: s.code, viewDisabled: s.viewDisabled }));

    await setCheckbox('[data-al-field="site-disabled"]', true);
    await settle(page.cdp);
    s = await uiState();
    let appSettings = await page.cdp.eval('window.__anyLang.getSettings()');
    let stored = await storedSettings();
    const siteOffTexts = await pageTexts(page.cdp, ['msg', 'orig-added', 'paused-added']);
    check('disabling on this website restores all text, persists the host and updates the status',
      siteOffTexts[0] === 'Hola mundo' && siteOffTexts[1] === 'Danke' && siteOffTexts[2] === 'Danke' &&
      s.siteDisabled === true && s.code === 'site-disabled' && s.status === 'Disabled on 127.0.0.1' && s.viewDisabled === true &&
      JSON.stringify(appSettings.disabledHosts) === JSON.stringify(['127.0.0.1']) && stored && JSON.stringify(stored.disabledHosts) === JSON.stringify(['127.0.0.1']),
      JSON.stringify({ siteOffTexts, s: { siteDisabled: s.siteDisabled, code: s.code, status: s.status, viewDisabled: s.viewDisabled }, appSettings, stored }));

    await page.cdp.eval(`(() => { const p = document.createElement('p'); p.id = 'site-added'; p.textContent = 'Hola mundo'; document.querySelector('main').appendChild(p); })()`);
    await sleep(160);
    await settle(page.cdp);
    check('content added while disabled for the site is not translated', (await pageTexts(page.cdp, ['site-added']))[0] === 'Hola mundo');

    await setCheckbox('[data-al-field="site-disabled"]', false);
    await settle(page.cdp);
    s = await uiState();
    stats = await apiStats(page.cdp);
    const siteOnTexts = await pageTexts(page.cdp, ['msg', 'orig-added', 'paused-added', 'site-added']);
    check('re-enabling the site translates all content and clears the persisted host',
      JSON.stringify(siteOnTexts) === JSON.stringify(['Hello world', 'Thank you', 'Thank you', 'Hello world']) &&
      s.siteDisabled === false && s.code === 'translated' && /4 texts translated/.test(s.status) &&
      JSON.stringify((await page.cdp.eval('window.__anyLang.getSettings()')).disabledHosts) === JSON.stringify([]) &&
      JSON.stringify((await storedSettings()).disabledHosts) === JSON.stringify([]),
      JSON.stringify({ siteOnTexts, code: s.code, status: s.status, siteDisabled: s.siteDisabled, stored: await storedSettings() }));
    check('re-enabling reuses already loaded dictionaries', JSON.stringify(stats.loadedDictionaries.slice().sort()) === JSON.stringify(['de', 'es']) && stats.fetchedUrls.length === 3 && stats.failed === 0, JSON.stringify({ loaded: stats.loadedDictionaries, fetched: stats.fetchedUrls.length, failed: stats.failed }));

    // Persistence across a real reload: the settings seed is removed first so
    // only localStorage can carry state to the new document.
    await setCheckbox('[data-al-field="site-disabled"]', true);
    await settle(page.cdp);
    await page.removeSettingsSeed();
    await page.reload();
    const reloadTexts = await pageTexts(page.cdp, ['msg', 'en']);
    s = await uiState();
    const reloadSettings = await page.cdp.eval('window.__anyLang.getSettings()');
    stats = await apiStats(page.cdp);
    check('settings persist across reload: site stays disabled and page stays original',
      reloadTexts[0] === 'Hola mundo' && reloadTexts[1] === 'This is English.' &&
      JSON.stringify(reloadSettings.disabledHosts) === JSON.stringify(['127.0.0.1']) && reloadSettings.enabled === true && reloadSettings.engine === 'dictionary' &&
      s && s.siteDisabled === true && s.code === 'site-disabled' && s.roots === 1,
      JSON.stringify({ reloadTexts, reloadSettings, s: s && { siteDisabled: s.siteDisabled, code: s.code, roots: s.roots } }));
    check('reloaded page with site disabled fetched only index.txt', JSON.stringify(stats.fetchedUrls) === JSON.stringify([dbBase + 'index.txt']) && stats.loadedDictionaries.length === 0, JSON.stringify(stats.fetchedUrls));

    await setCheckbox('[data-al-field="site-disabled"]', false);
    await settle(page.cdp);
    s = await uiState();
    check('re-enabling the reloaded page from the dashboard translates it again and persists',
      (await pageTexts(page.cdp, ['msg']))[0] === 'Hello world' && s.siteDisabled === false && s.code === 'translated' && s.status === '1 text translated' &&
      JSON.stringify((await storedSettings()).disabledHosts) === JSON.stringify([]),
      JSON.stringify({ msg: (await pageTexts(page.cdp, ['msg']))[0], s: { siteDisabled: s.siteDisabled, code: s.code, status: s.status }, stored: await storedSettings() }));
  } finally { await page.close(); }

  // -------------------------------------------------------------------------
  section('Trusted Types protected page');
  const cspResponse = await fetch(baseURL + '/minimal.html?tt=1');
  const cspHeader = cspResponse.headers.get('content-security-policy') || '';
  check('fixture server sends the Trusted Types CSP header', /require-trusted-types-for 'script'/.test(cspHeader), cspHeader);
  resetMock('ok', 'ok');
  page = await openPage('minimal.html?tt=1', {
    settings: dictSettings,
    setup: ["window.__cspViolations = []; document.addEventListener('securitypolicyviolation', function (e) { window.__cspViolations.push(String(e.violatedDirective || e.effectiveDirective) + ' ' + String(e.blockedURI || '')); });"]
  });
  try {
    const tt = await page.cdp.eval(`({
      supported: typeof trustedTypes !== 'undefined',
      violations: window.__cspViolations.slice(),
      msg: document.getElementById('msg').textContent,
      roots: document.querySelectorAll('#anylang-root').length,
      fab: !!(document.getElementById('anylang-root') && document.getElementById('anylang-root').shadowRoot && document.getElementById('anylang-root').shadowRoot.querySelector('.al-fab')),
      errors: window.__anyLang.getErrors()
    })`);
    check('Trusted Types API is present and no CSP violations occurred during load', tt.supported === true && tt.violations.length === 0, JSON.stringify({ supported: tt.supported, violations: tt.violations }));
    check('userscript translates and mounts its dashboard under the Trusted Types CSP', tt.msg === 'Hello world' && tt.roots === 1 && tt.fab === true && tt.errors.length === 0, JSON.stringify(tt));
    const ttPanel = await page.cdp.eval(`(() => {
      const sr = document.getElementById('anylang-root').shadowRoot;
      const panel = sr.querySelector('.al-panel');
      sr.querySelector('.al-fab').click();
      const opened = !panel.hidden;
      sr.querySelector('[data-al-action="toggle-view"]').click();
      return { opened, restored: document.getElementById('msg').textContent, tabindex: panel.getAttribute('tabindex') };
    })()`);
    check('dashboard interactions work under the Trusted Types CSP', ttPanel.opened === true && ttPanel.restored === 'Hola mundo' && ttPanel.tabindex === '-1', JSON.stringify(ttPanel));
    const violationsAfter = await page.cdp.eval('window.__cspViolations.slice()');
    check('no Trusted Types violations occurred after opening and toggling the panel', violationsAfter.length === 0, JSON.stringify(violationsAfter));
  } finally { await page.close(); }
}

try {
  validateUserscriptMetadata();
  validateDatabases();
  await runBrowserTests();
} catch (err) {
  failures++;
  console.error('\nTEST RUNNER ERROR:', err && err.stack ? err.stack : err);
} finally {
  try { chrome.kill(); } catch (_) { /* ignore */ }
  try { server.close(); } catch (_) { /* ignore */ }
  try { await sleep(150); fs.rmSync(profile, { recursive: true, force: true }); } catch (_) { /* ignore */ }
}
console.log(`\nSummary: ${results.length} checks, ${results.length - failures} passed, ${failures} failed.`);
process.exit(failures ? 1 : 0);
