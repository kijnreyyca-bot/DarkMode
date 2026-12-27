// Keeps a userscript's @version header and runtime VERSION constant in sync.
//
// Usage:
//   node tools/bump-userscript-version.mjs --file <path>            # bump patch
//   node tools/bump-userscript-version.mjs --file <path> --bump     # bump patch
//   node tools/bump-userscript-version.mjs --file <path> --set 1.2.0
//   node tools/bump-userscript-version.mjs --file <path> --check
//
// The GitHub Actions workflow uses this to bump scripts whose @version was not
// increased when their code changed. Run from the repository root or pass a
// path relative to the current directory.

import fs from 'node:fs';
import path from 'node:path';

const HEADER_RE = /^(\/\/ @version[ \t]+)(\d+\.\d+\.\d+)([ \t]*\r?)$/m;
const RUNTIME_RE = /^([ \t]*const VERSION = ')(\d+\.\d+\.\d+)(';.*\r?)$/m;
const SEMVER_RE = /^\d+\.\d+\.\d+$/;

function fail(message) {
  console.error('bump-userscript-version: ' + message);
  process.exit(1);
}

const args = process.argv.slice(2);
let file = null;
let mode = null;
let explicitVersion = null;

for (let i = 0; i < args.length; i += 1) {
  const arg = args[i];
  if (arg === '--file') {
    if (i + 1 >= args.length || !args[i + 1]) fail('--file requires a path');
    file = args[i + 1];
    i += 1;
  } else if (arg === '--check' || arg === '--bump') {
    if (mode !== null) fail('choose only one of --check, --bump or --set');
    mode = arg;
  } else if (arg === '--set') {
    if (mode !== null) fail('choose only one of --check, --bump or --set');
    if (i + 1 >= args.length || !SEMVER_RE.test(args[i + 1])) {
      fail('usage: --set X.Y.Z');
    }
    mode = '--set';
    explicitVersion = args[i + 1];
    i += 1;
  } else {
    fail('unknown argument: ' + arg);
  }
}

if (!file) fail('usage: node tools/bump-userscript-version.mjs --file <path> [--check | --bump | --set X.Y.Z]');
if (mode === null) mode = '--bump';

const resolved = path.resolve(process.cwd(), file);
if (!fs.existsSync(resolved)) fail('file not found: ' + resolved);
const source = fs.readFileSync(resolved, 'utf8');

const headerMatches = source.match(new RegExp(HEADER_RE.source, 'gm')) || [];
const runtimeMatches = source.match(new RegExp(RUNTIME_RE.source, 'gm')) || [];
if (headerMatches.length !== 1) fail('expected exactly one // @version line in ' + file);
if (runtimeMatches.length !== 1) fail("expected exactly one runtime const VERSION = '...' line in " + file);

const headerVersion = source.match(HEADER_RE)[2];
const runtimeVersion = source.match(RUNTIME_RE)[2];
if (headerVersion !== runtimeVersion) {
  fail('@version ' + headerVersion + " and const VERSION '" + runtimeVersion + "' do not match in " + file);
}

if (mode === '--check') {
  console.log(headerVersion);
  process.exit(0);
}

let nextVersion;
if (mode === '--set') {
  nextVersion = explicitVersion;
  if (nextVersion === headerVersion) fail('new version must differ from the current version ' + headerVersion);
} else {
  const [major, minor, patch] = headerVersion.split('.').map(Number);
  nextVersion = major + '.' + minor + '.' + (patch + 1);
}

const updated = source
  .replace(HEADER_RE, (_, prefix, _old, suffix) => prefix + nextVersion + suffix)
  .replace(RUNTIME_RE, (_, prefix, _old, suffix) => prefix + nextVersion + suffix);

if (updated === source) fail('version replacement made no change in ' + file);
fs.writeFileSync(resolved, updated, 'utf8');
console.log(nextVersion);
