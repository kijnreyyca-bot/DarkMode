// Regenerates index.txt and languages/*.txt from English Wiktionary.
// Usage: node tools/build-databases.mjs
// Requires network access. Uses the public MediaWiki API in small batches and
// writes UTF-8 text files consumed by the userscript.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LANGUAGE_META, ENGLISH_TERMS, UNIQUE_SCRIPTS } from './language-metadata.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const projectDir = path.resolve(here, '..');
const languagesDir = path.join(projectDir, 'languages');
const api = 'https://en.wiktionary.org/w/api.php';
const USER_AGENT = 'AnyLanguageToEnglish/1.0 (https://github.com/kijnreyyca-bot/DarkMode; dictionary builder)';
const MIN_ENTRIES = 20;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const TARGETS = Object.keys(LANGUAGE_META);
const CODE_ALIASES = new Map();
for (const code of TARGETS) {
  CODE_ALIASES.set(code, code);
  for (const alias of LANGUAGE_META[code].wiktionary || []) CODE_ALIASES.set(alias, code);
}

const ENGLISH_WORDS = new Set();
for (const term of ENGLISH_TERMS) for (const word of term.toLowerCase().match(/[a-z]+/g) || []) ENGLISH_WORDS.add(word);
for (const word of 'a an the and or but in on at to of for from with is are was were be been being have has had do does did not this that these those it its he she they we you i me my your his her our their there here what which who whom whose when where why how all any each few more most other some such only own same so than too very can will just should now'.split(' ')) ENGLISH_WORDS.add(word);

async function apiGet(url) {
  for (let attempt = 0; attempt < 8; attempt++) {
    let response;
    try {
      response = await fetch(url, { headers: { 'user-agent': USER_AGENT, 'accept': 'application/json' } });
    } catch (err) {
      await sleep(2500 * (attempt + 1));
      continue;
    }
    const text = await response.text();
    if (response.ok && text.trim().startsWith('{')) return JSON.parse(text);
    const retryAfter = Number(response.headers.get('retry-after') || 0);
    const wait = Math.max(retryAfter * 1000, 2500 * (attempt + 1));
    console.log(`  API retry in ${Math.round(wait / 1000)}s (HTTP ${response.status})`);
    await sleep(wait);
  }
  throw new Error('Wiktionary API request failed after retries: ' + url.slice(0, 140));
}

function decodeEntities(value) {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}

function cleanWord(raw) {
  let s = String(raw || '');
  s = s.replace(/<ref[^>]*\/>/gi, '').replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, '');
  s = s.replace(/<!--[\s\S]*?-->/g, '');
  for (let i = 0; i < 3; i++) s = s.replace(/\{\{[^{}]*\}\}/g, '');
  s = s.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2').replace(/\[\[([^\]]+)\]\]/g, '$1');
  s = s.replace(/<\/?[^>]+>/g, '').replace(/'''?/g, '');
  s = decodeEntities(s).replace(/\s+/g, ' ').trim();
  s = s.replace(/^[,;:]\s*|\s*[,;:]$/g, '').trim();
  return s;
}

function splitTemplate(body) {
  const parts = [];
  let current = '';
  let braces = 0, brackets = 0;
  for (let i = 0; i < body.length; i++) {
    const pair = body.slice(i, i + 2);
    if (pair === '{{') { braces++; current += pair; i++; continue; }
    if (pair === '}}') { braces = Math.max(0, braces - 1); current += pair; i++; continue; }
    if (pair === '[[[') { brackets++; current += pair; i += 2; continue; }
    if (pair === ']]]') { brackets = Math.max(0, brackets - 1); current += pair; i += 2; continue; }
    const ch = body[i];
    if (ch === '|' && braces === 0 && brackets === 0) { parts.push(current); current = ''; continue; }
    current += ch;
  }
  parts.push(current);
  return parts;
}

function readTemplate(line, start) {
  let depth = 0;
  for (let i = start; i < line.length - 1; i++) {
    if (line[i] === '{' && line[i + 1] === '{') { depth++; i++; }
    else if (line[i] === '}' && line[i + 1] === '}') { depth--; i++; if (depth === 0) return line.slice(start, i + 1); }
  }
  return line.slice(start);
}

function translationLines(wikitext) {
  const result = [];
  let inTranslations = false, headingLevel = 0;
  for (const line of wikitext.split(/\r?\n/)) {
    const heading = line.match(/^(={2,})\s*([^=]+?)\s*\1\s*$/);
    if (heading) {
      const level = heading[1].length;
      if (/^Translations$/i.test(heading[2].trim())) { inTranslations = true; headingLevel = level; }
      else if (inTranslations && level <= headingLevel) inTranslations = false;
      continue;
    }
    if (inTranslations && line.startsWith('*')) result.push(line);
  }
  return result;
}

function extractTranslations(wikitext) {
  const found = new Map();
  const templateStart = /\{\{(?:t\+?|tt\+?|t0|tt0)\|([a-z][a-z0-9-]*)\|/g;
  for (const line of translationLines(wikitext)) {
    templateStart.lastIndex = 0;
    let match;
    while ((match = templateStart.exec(line))) {
      const code = CODE_ALIASES.get(match[1]);
      if (!code || found.has(code)) continue;
      const template = readTemplate(line, match.index);
      const parts = splitTemplate(template.slice(2, -2));
      const word = cleanWord(parts[2]);
      if (!word || word.length > 100 || /^[—–-]+$/.test(word) || /=>/.test(word) || !/\p{L}/u.test(word)) continue;
      found.set(code, word);
    }
  }
  return found;
}

async function fetchWikitexts(terms) {
  const pagesByTerm = new Map();
  for (let i = 0; i < terms.length; i += 35) {
    const batch = terms.slice(i, i + 35);
    const url = api + '?action=query&prop=revisions&rvslots=main&rvprop=content&format=json&formatversion=2&redirects=1&titles=' + encodeURIComponent(batch.join('|'));
    const json = await apiGet(url);
    const byTitle = new Map((json.query?.pages || []).map(page => [page.title, page]));
    const normalized = new Map((json.query?.normalized || []).map(item => [item.from, item.to]));
    const redirects = new Map((json.query?.redirects || []).map(item => [item.from, item.to]));
    for (const term of batch) {
      let title = normalized.get(term) || term;
      if (redirects.has(title)) title = redirects.get(title);
      const page = byTitle.get(title) || byTitle.get(term);
      if (page && !page.missing) pagesByTerm.set(term, page.revisions?.[0]?.slots?.main?.content || '');
    }
    console.log(`  fetched ${Math.min(i + batch.length, terms.length)}/${terms.length} English terms`);
    if (i + batch.length < terms.length) await sleep(1500);
  }
  return pagesByTerm;
}

function tokenList(value) {
  return String(value || '').toLowerCase().match(/[\p{L}\p{M}]+/gu) || [];
}

async function main() {
  const uniqueTerms = [...new Set(ENGLISH_TERMS)];
  console.log(`Fetching ${uniqueTerms.length} English terms from Wiktionary...`);
  const pages = await fetchWikitexts(uniqueTerms);
  const entriesByLang = new Map(TARGETS.map(code => [code, []]));
  const missingTerms = [];

  for (const term of uniqueTerms) {
    const wikitext = pages.get(term);
    if (!wikitext) { missingTerms.push(term); continue; }
    const translations = extractTranslations(wikitext);
    for (const [code, word] of translations) {
      if (word.toLowerCase() === term.toLowerCase()) continue;
      entriesByLang.get(code).push([word, term]);
    }
  }

  const languages = TARGETS
    .map(code => ({ code, entries: entriesByLang.get(code) }))
    .filter(lang => lang.entries.length >= MIN_ENTRIES)
    .sort((a, b) => TARGETS.indexOf(a.code) - TARGETS.indexOf(b.code));

  const included = new Set(languages.map(lang => lang.code));
  console.log(`Included ${languages.length} languages (minimum ${MIN_ENTRIES} entries).`);
  console.log('Skipped: ' + TARGETS.filter(code => !included.has(code)).join(', '));
  if (missingTerms.length) console.log('No Wiktionary page: ' + missingTerms.join(', '));

  // Derive extra detection markers from translations that occur in only one
  // included language. This keeps language detection useful for smaller
  // languages without loading all dictionaries into the page.
  const tokenOwners = new Map();
  for (const lang of languages) {
    const seen = new Set();
    for (const [word] of lang.entries) {
      const normalized = word.toLowerCase();
      if (!/^[\p{L}\p{M}]+$/u.test(normalized)) continue;
      if (seen.has(normalized)) continue;
      seen.add(normalized);
      if (!tokenOwners.has(normalized)) tokenOwners.set(normalized, new Set());
      tokenOwners.get(normalized).add(lang.code);
    }
  }

  fs.mkdirSync(languagesDir, { recursive: true });
  for (const file of fs.readdirSync(languagesDir)) if (file.endsWith('.txt')) fs.unlinkSync(path.join(languagesDir, file));

  const indexLines = [
    '# AnyLanguage to English database index v1',
    '# Dictionary data derived from English Wiktionary (CC BY-SA 4.0). See NOTICE.md.',
    '# Format: code|name|native|file|direction|markers|signals',
    '# markers and signals are optional detection hints (lowercase, comma-separated markers).'
  ];

  for (const lang of languages) {
    const meta = LANGUAGE_META[lang.code];
    const direction = meta.direction || 'ltr';
    const signals = meta.signals || '';
    const markers = [];
    const addMarker = marker => {
      const normalized = marker.toLowerCase();
      if (!normalized || markers.includes(normalized)) return;
      if (/\s/.test(normalized)) return;
      markers.push(normalized);
    };
    if (!UNIQUE_SCRIPTS.includes(lang.code)) {
      for (const marker of (meta.manualMarkers || '').split(/\s+/)) addMarker(marker);
      const auto = [];
      for (const [word] of lang.entries) {
        const normalized = word.toLowerCase();
        if (!/^[\p{L}\p{M}]+$/u.test(normalized)) continue;
        if (normalized.length < (normalized.charCodeAt(0) < 128 ? 3 : 2)) continue;
        if (ENGLISH_WORDS.has(normalized)) continue;
        const owners = tokenOwners.get(normalized);
        if (!owners || owners.size !== 1) continue;
        if (!auto.includes(normalized)) auto.push(normalized);
      }
      for (const marker of auto.slice(0, 24)) addMarker(marker);
    }

    const dbLines = [
      `# AnyLanguage to English - ${meta.name} dictionary`,
      '# Generated from English Wiktionary translation data (CC BY-SA 4.0). See NOTICE.md.',
      '# Regenerate with: node tools/build-databases.mjs',
      '# Format: <source phrase> => <English>',
      `@code ${lang.code}`,
      `@name ${meta.name}`,
      `@native ${meta.native}`,
      `@direction ${direction}`,
      `@markers ${markers.join(',')}`,
      `@signals ${signals}`,
      ''
    ];
    for (const [source, english] of lang.entries) dbLines.push(`${source} => ${english}`);
    dbLines.push('');
    fs.writeFileSync(path.join(languagesDir, `${lang.code}.txt`), dbLines.join('\n'), 'utf8');
    indexLines.push(`${lang.code}|${meta.name}|${meta.native}|languages/${lang.code}.txt|${direction}|${markers.join(',')}|${signals}`);
    console.log(`  ${lang.code}: ${lang.entries.length} entries, ${markers.length} markers`);
  }

  fs.writeFileSync(path.join(projectDir, 'index.txt'), indexLines.join('\n') + '\n', 'utf8');
  console.log(`Wrote index.txt and ${languages.length} language files.`);
}

main().catch(err => { console.error(err); process.exitCode = 1; });
