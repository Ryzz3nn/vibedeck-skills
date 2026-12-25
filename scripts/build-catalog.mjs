#!/usr/bin/env node
// Validates every skill under skills/ and writes catalog.json. Node 22, no dependencies.
//
//   node scripts/build-catalog.mjs                 validate and write catalog.json
//   node scripts/build-catalog.mjs --check         fail if catalog.json is stale
//   node scripts/build-catalog.mjs --base <ref>    compare versions against <ref> (default HEAD)

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isIPv6 } from 'node:net';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const CATEGORIES = ['coding', 'git', 'testing', 'writing', 'design', 'data', 'devops', 'productivity', 'gamedev', 'other'];
export const AGENTS = ['claude', 'codex', 'grok'];
export const MAX_FILES = 100;
export const MAX_BYTES = 2 * 1024 * 1024;

// Allow list: anything not named here is rejected, which keeps executables out.
// `lua` and `luau` are source templates a skill ships to be copied; nothing runs them on install.
const TEXT_EXTENSIONS = ['md', 'txt', 'json', 'yaml', 'yml', 'toml', 'csv', 'tsv', 'svg', 'lua', 'luau'];
const PLAIN_NAMES = ['LICENSE', 'NOTICE'];
const startsWith = (bytes, signature) => bytes.subarray(0, signature.length).equals(Buffer.from(signature));
const isJpeg = (bytes) => startsWith(bytes, [0xff, 0xd8, 0xff]);
const IMAGE_CHECKS = {
  png: (bytes) => startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  jpg: isJpeg,
  jpeg: isJpeg,
  webp: (bytes) => bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP',
};

const REQUIRED_FIELDS = ['id', 'title', 'summary', 'category', 'tags', 'version', 'author', 'license', 'agents'];
const FIELD_ORDER = ['id', 'title', 'summary', 'category', 'tags', 'version', 'author', 'license', 'homepage', 'agents'];
const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const RESERVED_NAME = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\..*)?$/i;

const PATTERN_RULES = [
  ['home-path', /[A-Za-z]:[\\/]+Users[\\/]+[A-Za-z0-9._-]/i],
  ['home-path', /\/(?:home|Users)\/[A-Za-z0-9._-]/],
  // The lookbehind keeps this linear on very long lines (a match can only start where a run starts).
  ['email-address', /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/],
  ['discord-webhook', /discord(?:app)?\.com\/api(?:\/v\d+)?\/webhooks\/\d+/i],
  ['private-key', /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/],
  ['token', /\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|[Bb]earer\s+[A-Za-z0-9._~+/=-]{20,})/],
];

const byCodePoint = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const toLf = (bytes) => Buffer.from(bytes.toString('latin1').replace(/\r\n/g, '\n'), 'latin1');
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const serialise = (catalog) => `${JSON.stringify(catalog, null, 2)}\n`;
const extensionOf = (name) => (name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : '');

export const formatError = (e) => `${e.file}:${e.line}: [${e.rule}] ${e.message}`;

function git(root, args) {
  return execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 64 * 1024 * 1024,
  });
}

function gitSucceeds(root, args) {
  try {
    git(root, args);
    return true;
  } catch {
    return false;
  }
}

const gitList = (root, args) => git(root, args).split('\0').filter(Boolean);
const isRepo = (root) => existsSync(join(root, '.git'));

function walk(dir, prefix = '') {
  const out = [];
  const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => byCodePoint(a.name, b.name));
  for (const entry of entries) {
    const rel = prefix + entry.name;
    if (entry.isSymbolicLink()) out.push({ rel, type: 'symlink' });
    else if (entry.isDirectory()) out.push(...walk(join(dir, entry.name), `${rel}/`));
    else out.push({ rel, type: entry.isFile() ? 'file' : 'other' });
  }
  return out;
}

// Returns [rule, message] for a path that must not be in a skill, or null.
export function pathProblem(rel) {
  if (/^(?:[\\/]|[A-Za-z]:)/.test(rel)) return ['absolute-path', 'path must be relative'];
  const segments = rel.split(/[\\/]/);
  if (segments.includes('..')) return ['parent-path', 'path must not contain ".."'];
  if (rel.includes('\\')) return ['bad-name', 'path must not contain a backslash'];
  for (const segment of segments) {
    if (segment.startsWith('.')) return ['hidden-file', 'names must not start with a dot'];
    if (RESERVED_NAME.test(segment)) return ['reserved-name', 'name is reserved on Windows'];
    if (!/^[A-Za-z0-9._-]+$/.test(segment) || segment.endsWith('.')) {
      return ['bad-name', 'names may use A-Z, a-z, 0-9, ".", "_" and "-", and must not end with a dot'];
    }
  }
  return null;
}

export function compareSemver(a, b) {
  const left = SEMVER.exec(a);
  const right = SEMVER.exec(b);
  for (let i = 1; i <= 3; i += 1) {
    const diff = Number(left[i]) - Number(right[i]);
    if (diff) return Math.sign(diff);
  }
  if (!left[4] || !right[4]) return left[4] ? -1 : right[4] ? 1 : 0;
  const x = left[4].split('.');
  const y = right[4].split('.');
  for (let i = 0; i < Math.min(x.length, y.length); i += 1) {
    if (x[i] === y[i]) continue;
    const xNumber = /^\d+$/.test(x[i]);
    const yNumber = /^\d+$/.test(y[i]);
    if (xNumber && yNumber) return Math.sign(Number(x[i]) - Number(y[i]));
    if (xNumber !== yNumber) return xNumber ? -1 : 1;
    return byCodePoint(x[i], y[i]);
  }
  return Math.sign(x.length - y.length);
}

function lineOfKey(text, key) {
  const index = text.split('\n').findIndex((line) => line.includes(`"${key}"`));
  return index < 0 ? 1 : index + 1;
}

// Error messages never quote file content: it may be the very thing the gate is catching.
function parseSkillJson(text, file, fail) {
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    const position = /position (\d+)/.exec(error.message);
    const line = position ? text.slice(0, Number(position[1])).split('\n').length : 1;
    fail(file, line, 'skill-json', 'not valid JSON (save without a byte order mark, no trailing commas)');
    return null;
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    fail(file, 1, 'skill-json', 'must be a JSON object');
    return null;
  }
  return data;
}

function checkFields(data, id, text, file, fail) {
  let ok = true;
  const bad = (key, message) => {
    ok = false;
    fail(file, lineOfKey(text, key), 'skill-json', message);
  };
  const isText = (value) => typeof value === 'string' && value.trim() !== '';
  const isUniqueList = (value) => Array.isArray(value) && new Set(value).size === value.length;

  for (const key of Object.keys(data)) {
    if (!FIELD_ORDER.includes(key)) bad(key, 'unknown field (see docs/FORMAT.md)');
  }
  for (const key of REQUIRED_FIELDS) {
    if (!(key in data)) bad(key, `missing field "${key}"`);
  }
  if (!ok) return false;

  if (data.id !== id) bad('id', 'id must equal the folder name');
  for (const key of ['title', 'author', 'license']) {
    if (!isText(data[key])) bad(key, `"${key}" must be a non-empty string`);
  }
  if (!isText(data.summary) || [...data.summary].length > 140) bad('summary', '"summary" must be 1 to 140 characters');
  if (!CATEGORIES.includes(data.category)) bad('category', `"category" must be one of: ${CATEGORIES.join(', ')}`);
  if (!isUniqueList(data.tags) || !data.tags.every((tag) => typeof tag === 'string' && KEBAB.test(tag))) {
    bad('tags', '"tags" must be a list of unique lowercase kebab-case strings');
  }
  if (typeof data.version !== 'string' || !SEMVER.test(data.version)) bad('version', '"version" must be semver, such as 1.0.0');
  if (!isUniqueList(data.agents) || data.agents.length === 0 || !data.agents.every((agent) => AGENTS.includes(agent))) {
    bad('agents', `"agents" must be a non-empty subset of: ${AGENTS.join(', ')}`);
  }
  if ('homepage' in data && !(typeof data.homepage === 'string' && /^https:\/\/\S+$/.test(data.homepage))) {
    bad('homepage', '"homepage" must be an https URL');
  }
  return ok;
}

function checkFrontmatter(text, id, file, fail) {
  const lines = text.split('\n');
  const end = lines.findIndex((line, i) => i > 0 && line.trimEnd() === '---');
  if (lines[0].trimEnd() !== '---' || end < 0) {
    fail(file, 1, 'frontmatter', 'SKILL.md must start with a frontmatter block between two "---" lines (no byte order mark)');
    return;
  }
  const fields = new Map();
  for (let i = 1; i < end; i += 1) {
    const match = /^([A-Za-z0-9_-]+):(.*)$/.exec(lines[i]);
    if (!match) continue;
    const line = i + 1;
    let value = match[2].trim();
    if (value === '' || /^[>|][+-]?$/.test(value)) {
      const block = [];
      while (i + 1 < end && /^(?:\s+\S|\s*$)/.test(lines[i + 1])) block.push(lines[++i].trim());
      value = block.join(' ');
    }
    fields.set(match[1], { value: value.trim().replace(/^(["'])(.*)\1$/, '$2').trim(), line });
  }
  for (const key of ['name', 'description']) {
    if (!fields.get(key)?.value) fail(file, fields.get(key)?.line ?? 1, 'frontmatter', `frontmatter needs a non-empty "${key}"`);
  }
  const name = fields.get('name');
  if (name?.value && name.value !== id) fail(file, name.line, 'frontmatter', 'frontmatter "name" must equal the folder name');
}

// Returns the bytes to hash, or null when the file type is not allowed.
function checkContent(name, bytes, file, fail) {
  const extension = extensionOf(name);
  if (Object.hasOwn(IMAGE_CHECKS, extension)) {
    if (IMAGE_CHECKS[extension](bytes)) return bytes;
    fail(file, 1, 'file-type', `content is not a real ${extension} image`);
    return null;
  }
  if (!TEXT_EXTENSIONS.includes(extension) && !PLAIN_NAMES.includes(name)) {
    const allowed = [...TEXT_EXTENSIONS, ...Object.keys(IMAGE_CHECKS)].join(', ');
    fail(file, 1, 'file-type', `file type not allowed; use lowercase ${allowed}, or ${PLAIN_NAMES.join(' or ')}`);
    return null;
  }
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    text = null;
  }
  if (text === null || text.includes('\0')) {
    fail(file, 1, 'file-type', 'text file is binary or not UTF-8');
    return null;
  }
  if (extension === 'svg') {
    const script = text.split('\n').findIndex((line) => /<script|\son[a-z]+\s*=|javascript:/i.test(line));
    if (script >= 0) fail(file, script + 1, 'file-type', 'svg must not contain scripts or event handlers');
  }
  return toLf(bytes);
}

function readSkill(root, id, fail) {
  const base = `skills/${id}`;
  const dir = join(root, 'skills', id);
  if (!KEBAB.test(id)) fail(base, 1, 'skill-id', 'folder name must be lowercase kebab-case');
  if (RESERVED_NAME.test(id)) fail(base, 1, 'reserved-name', 'name is reserved on Windows');

  const entries = walk(dir);
  if (entries.length > MAX_FILES) {
    fail(base, 1, 'too-many-files', `a skill may hold at most ${MAX_FILES} files`);
    return null;
  }

  const files = [];
  const texts = new Map();
  const seen = new Set();
  let total = 0;
  for (const { rel, type } of entries) {
    const file = `${base}/${rel}`;
    if (type !== 'file') {
      fail(file, 1, 'symlink', 'symlinks and special files are not allowed');
      continue;
    }
    const problem = pathProblem(rel);
    if (problem) {
      fail(file, 1, ...problem);
      continue;
    }
    if (seen.has(rel.toLowerCase())) fail(file, 1, 'bad-name', 'two files differ only by letter case');
    seen.add(rel.toLowerCase());
    const name = rel.slice(rel.lastIndexOf('/') + 1);
    const bytes = checkContent(name, readFileSync(join(dir, rel)), file, fail);
    if (!bytes) continue;
    total += bytes.length;
    files.push({ path: rel, size: bytes.length, sha256: sha256(bytes) });
    if (rel === 'SKILL.md' || rel === 'skill.json') texts.set(rel, bytes.toString('utf8'));
  }
  if (total > MAX_BYTES) fail(base, 1, 'too-large', `a skill may be at most ${MAX_BYTES} bytes`);

  for (const required of ['SKILL.md', 'skill.json']) {
    if (!entries.some((entry) => entry.rel === required)) fail(`${base}/${required}`, 1, 'missing-file', `${required} is required`);
  }
  if (texts.has('SKILL.md')) checkFrontmatter(texts.get('SKILL.md'), id, `${base}/SKILL.md`, fail);
  if (!texts.has('skill.json')) return null;

  const file = `${base}/skill.json`;
  const text = texts.get('skill.json');
  const data = parseSkillJson(text, file, fail);
  if (!data || !checkFields(data, id, text, file, fail)) return null;

  const skill = {};
  for (const key of FIELD_ORDER) if (key in data) skill[key] = data[key];
  skill.files = files.sort((a, b) => byCodePoint(a.path, b.path));
  skill.size = total;
  return skill;
}

function readSkills(root, fail) {
  const dir = join(root, 'skills');
  if (!existsSync(dir)) {
    fail('skills', 1, 'missing-file', 'the skills folder is missing');
    return [];
  }
  const skills = [];
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => byCodePoint(a.name, b.name))) {
    if (entry.isSymbolicLink()) fail(`skills/${entry.name}`, 1, 'symlink', 'symlinks are not allowed');
    else if (!entry.isDirectory()) fail(`skills/${entry.name}`, 1, 'skill-id', 'only skill folders belong in skills/');
    else {
      const skill = readSkill(root, entry.name, fail);
      if (skill) skills.push(skill);
    }
  }
  return skills;
}

// What the working tree cannot show: the modes and line endings git will actually publish.
function checkGitIndex(root, fail) {
  for (const record of gitList(root, ['ls-files', '-s', '-z', '--', 'skills'])) {
    const [meta, path] = record.split('\t');
    const mode = meta.split(' ')[0];
    if (mode === '120000' || mode === '160000') fail(path, 1, 'symlink', 'symlinks and submodules are not allowed');
    if (mode === '100755') fail(path, 1, 'file-type', 'executable bit is set (git update-index --chmod=-x)');
  }
  for (const record of gitList(root, ['ls-files', '--eol', '-z', '--', 'skills'])) {
    const [meta, path] = record.split('\t');
    if (/^i\/(?:crlf|mixed)\s/.test(meta)) fail(path, 1, 'line-endings', 'committed with CRLF (git add --renormalize)');
  }
  for (const path of gitList(root, ['ls-files', '-o', '-i', '--exclude-standard', '-z', '--', 'skills'])) {
    fail(path, 1, 'ignored-file', 'file is git-ignored, so it would be listed but never served');
  }
}

const isAllowedIpv4 = (address) => /^(?:127\.|192\.0\.2\.|198\.51\.100\.|203\.0\.113\.)/.test(address);

function isAllowedIpv6(address) {
  if (address === '::1' || /^(?:0{1,4}:){7}0{0,3}1$/.test(address)) return true;
  const [first, second] = address.split(':').map((group) => parseInt(group, 16));
  return first === 0x2001 && second === 0x0db8;
}

function hasIpAddress(line) {
  for (const [match] of line.matchAll(/(?<!\d|\d\.)(?:\d{1,3}\.){3}\d{1,3}(?!\d|\.\d)/g)) {
    if (match.split('.').every((part) => Number(part) <= 255) && !isAllowedIpv4(match)) return true;
  }
  for (const [match] of line.matchAll(/(?<![A-Za-z0-9_:])[0-9A-Fa-f:]{3,}(?![A-Za-z0-9_:])/g)) {
    if (/\d/.test(match) && isIPv6(match) && !isAllowedIpv6(match)) return true;
  }
  return false;
}

export function findRules(line, privateWords = []) {
  const rules = new Set();
  for (const [rule, pattern] of PATTERN_RULES) if (pattern.test(line)) rules.add(rule);
  if (hasIpAddress(line)) rules.add('ip-address');
  const lower = line.toLowerCase();
  if (privateWords.some((word) => lower.includes(word))) rules.add('private-word');
  return [...rules];
}

function readPrivateWords(root) {
  const path = join(root, '.private-words');
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8')
    .replace(/^\uFEFF/, '')
    .split('\n')
    .map((word) => word.trim().toLowerCase())
    .filter((word) => word && !word.startsWith('#'));
}

// The privacy and secret gate: every file that would be published, not only skills.
function checkPrivacy(root, skip, fail) {
  const words = readPrivateWords(root);
  const paths = isRepo(root)
    ? gitList(root, ['ls-files', '-z', '-co', '--exclude-standard'])
    : walk(root).map((entry) => entry.rel).filter((rel) => rel !== '.private-words');

  for (const rel of paths.sort(byCodePoint)) {
    if (rel === '.private-words') {
      fail(rel, 1, 'private-word', '.private-words must stay git-ignored and uncommitted');
      continue;
    }
    const pathRules = findRules(rel, words);
    // A hit in the path itself must not be echoed back in the report.
    const shown = pathRules.length ? `${rel.slice(0, rel.indexOf('/') + 1)}(name hidden)` : rel;
    for (const rule of pathRules) fail(shown, 1, rule, 'file path matches a privacy rule');
    if (skip.includes(rel)) continue;

    const full = join(root, rel);
    let stat;
    try {
      stat = lstatSync(full);
    } catch {
      continue; // tracked but deleted in the working tree
    }
    if (!stat.isFile()) continue;
    const bytes = readFileSync(full);
    const binary = Object.hasOwn(IMAGE_CHECKS, extensionOf(rel));
    // In images only the readable runs (metadata) are scanned, to avoid noise matches.
    const text = binary ? (bytes.toString('latin1').match(/[\x20-\x7e]{8,}/g) ?? []).join('\n') : bytes.toString('utf8');
    text.split('\n').forEach((line, i) => {
      for (const rule of findRules(line.replace(/\r$/, ''), words)) {
        fail(shown, binary ? 1 : i + 1, rule, 'private or secret looking value (not shown)');
      }
    });
  }
}

function readBaseCatalog(root, base, fail) {
  if (!isRepo(root)) return null;
  const ref = base ?? 'HEAD';
  if (!gitSucceeds(root, ['rev-parse', '--verify', '-q', '--end-of-options', `${ref}^{commit}`])) {
    if (base !== undefined) fail('catalog.json', 1, 'base-ref', 'the --base ref does not name a commit');
    return null;
  }
  if (!gitSucceeds(root, ['cat-file', '-e', `${ref}:catalog.json`])) return null;
  return JSON.parse(git(root, ['show', `${ref}:catalog.json`]));
}

function checkVersions(root, skills, previous, fail) {
  const fingerprint = (skill) => JSON.stringify(skill.files.map((file) => [file.path, file.sha256]));
  const before = new Map((previous?.skills ?? []).map((skill) => [skill.id, skill]));
  for (const skill of skills) {
    const old = before.get(skill.id);
    if (!old || fingerprint(old) === fingerprint(skill) || compareSemver(skill.version, old.version) > 0) continue;
    const file = `skills/${skill.id}/skill.json`;
    const line = lineOfKey(readFileSync(join(root, file), 'utf8'), 'version');
    fail(file, line, 'version-not-raised', 'files changed since the committed catalog.json, so "version" must go up');
  }
}

export function run({ root, check = false, base, now = () => new Date() }) {
  const found = new Map();
  const fail = (file, line, rule, message) => {
    const error = { file, line, rule, message };
    found.set(formatError(error), error);
  };

  const skills = readSkills(root, fail);
  if (isRepo(root)) checkGitIndex(root, fail);
  // When building, the old catalog.json is about to be replaced, so only --check scans it.
  checkPrivacy(root, check ? [] : ['catalog.json'], fail);
  const committed = readBaseCatalog(root, base, fail);
  checkVersions(root, skills, committed, fail);
  if (found.size) return { ok: false, errors: [...found.values()] };

  const path = join(root, 'catalog.json');
  const currentText = existsSync(path) ? readFileSync(path, 'utf8').replace(/\r\n/g, '\n') : null;
  let current = null;
  try {
    current = JSON.parse(currentText);
  } catch {
    // unreadable catalog.json counts as stale
  }
  const unchanged = [current, committed].find(
    (old) => old?.schema === 1 && typeof old.generatedAt === 'string' && JSON.stringify(old.skills) === JSON.stringify(skills),
  );
  const catalog = { schema: 1, generatedAt: unchanged ? unchanged.generatedAt : now().toISOString(), skills };
  const text = serialise(catalog);

  if (check && text !== currentText) {
    fail('catalog.json', 1, 'stale', 'out of date; run node scripts/build-catalog.mjs and commit the result');
    return { ok: false, errors: [...found.values()] };
  }
  const written = !check && text !== currentText;
  if (written) writeFileSync(path, text);
  return { ok: true, errors: [], catalog, written };
}

function main(argv) {
  const options = { root: resolve(fileURLToPath(import.meta.url), '..', '..') };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--check') options.check = true;
    else if (argv[i] === '--base' && argv[i + 1]) options.base = argv[++i];
    else {
      console.error('usage: node scripts/build-catalog.mjs [--check] [--base <ref>]');
      return 2;
    }
  }
  const result = run(options);
  if (!result.ok) {
    for (const error of result.errors) console.error(formatError(error));
    console.error(`${result.errors.length} problem(s) found`);
    return 1;
  }
  const state = options.check ? 'is current' : result.written ? 'written' : 'unchanged';
  console.log(`catalog.json ${state} (${result.catalog.skills.length} skill(s))`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = main(process.argv.slice(2));
}
