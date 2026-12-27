// Keeps the userscript @version header and runtime VERSION constant in sync.
//
// Usage:
//   node tools/bump-version.mjs              # bump the patch version
//   node tools/bump-version.mjs --bump       # same, prints only the new version
//   node tools/bump-version.mjs --set 1.2.0  # set an explicit version
//   node tools/bump-version.mjs --check      # validate and print current version
//
// Tampermonkey only installs an update when @version increases, so bump this
// whenever any change to the userscript is published. The GitHub Actions
// workflow at the repository root does this automatically for pushes to main.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const file = path.resolve(here, '..', 'anylanguage-to-english.user.js');

const HEADER_RE = /^(\/\/ @version[ \t]+)(\d+\.\d+\.\d+)([ \t]*\r?)$/m;
const RUNTIME_RE = /^([ \t]*const VERSION = ')(\d+\.\d+\.\d+)(';[ \t]*\r?)$/m;
const SEMVER_RE = /^\d+\.\d+\.\d+$/;

function fail(message) {
  console.error('bump-version: ' + message);
  process.exit(1);
}

const source = fs.readFileSync(file, 'utf8');
const headerMatches = source.match(new RegExp(HEADER_RE.source, 'gm')) || [];
const runtimeMatches = source.match(new RegExp(RUNTIME_RE.source, 'gm')) || [];
if (headerMatches.length !== 1) fail('expected exactly one // @version line');
if (runtimeMatches.length !== 1) fail('expected exactly one runtime const VERSION line');

const headerVersion = source.match(HEADER_RE)[2];
const runtimeVersion = source.match(RUNTIME_RE)[2];
if (headerVersion !== runtimeVersion) {
  fail(`@version ${headerVersion} and const VERSION '${runtimeVersion}' do not match`);
}

const args = process.argv.slice(2);
let nextVersion = null;

if (args.includes('--check')) {
  if (args.length !== 1) fail('--check cannot be combined with other options');
  console.log(headerVersion);
  process.exit(0);
} else if (args[0] === '--set') {
  if (args.length !== 2 || !SEMVER_RE.test(args[1])) fail('usage: node tools/bump-version.mjs --set X.Y.Z');
  nextVersion = args[1];
  if (nextVersion === headerVersion) fail('new version must differ from the current version ' + headerVersion);
} else if (args.length === 0 || (args.length === 1 && args[0] === '--bump')) {
  const [major, minor, patch] = headerVersion.split('.').map(Number);
  nextVersion = `${major}.${minor}.${patch + 1}`;
} else {
  fail('usage: node tools/bump-version.mjs [--bump | --set X.Y.Z | --check]');
}

const updated = source
  .replace(HEADER_RE, (_, prefix, _old, suffix) => prefix + nextVersion + suffix)
  .replace(RUNTIME_RE, (_, prefix, _old, suffix) => prefix + nextVersion + suffix);

if (updated === source) fail('version replacement made no change');
fs.writeFileSync(file, updated, 'utf8');
console.log(nextVersion);
