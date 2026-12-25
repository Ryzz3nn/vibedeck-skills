// Private and secret looking samples are assembled at run time, so this file passes the gate itself.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { compareSemver, findRules, formatError, MAX_BYTES, MAX_FILES, pathProblem, run } from './build-catalog.mjs';

const scripts = dirname(fileURLToPath(import.meta.url));
const temporary = [];
after(() => temporary.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const META = {
  id: 'demo',
  title: 'Demo',
  summary: 'A demo skill.',
  category: 'other',
  tags: ['demo'],
  version: '1.0.0',
  author: 'Someone',
  license: 'MIT',
  agents: ['claude'],
};
const SKILL_MD = '---\nname: demo\ndescription: A demo skill.\n---\n\n# Demo\n';
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

function put(root, path, content) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
}

// A throwaway repo holding one good skill; `files` adds, replaces or (with null) drops files.
function fixture(files = {}) {
  const root = mkdtempSync(join(tmpdir(), 'skills-test-'));
  temporary.push(root);
  const all = { 'skills/demo/SKILL.md': SKILL_MD, 'skills/demo/skill.json': json(META), ...files };
  for (const [path, content] of Object.entries(all)) if (content !== null) put(root, path, content);
  return root;
}

const meta = (changes) => fixture({ 'skills/demo/skill.json': json({ ...META, ...changes }) });

function expectRule(root, rule, file, line) {
  const result = run({ root });
  assert.equal(result.ok, false, `expected ${rule}`);
  const hit = result.errors.find((e) => e.rule === rule && (!file || e.file === file));
  assert.ok(hit, `no ${rule} error in: ${result.errors.map(formatError).join(' | ')}`);
  if (line) assert.equal(hit.line, line);
  return result;
}

const git = (root, ...args) =>
  execFileSync('git', ['-C', root, '-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false',
    '-c', 'core.hooksPath=no-hooks', '-c', 'user.name=Test', '-c', `user.email=${['test', 'example.invalid'].join('@')}`,
    ...args], { stdio: ['ignore', 'pipe', 'pipe'] });

function commit(root) {
  git(root, 'add', '.');
  git(root, 'commit', '-q', '-m', 'snapshot');
}

describe('a good skill', () => {
  test('is listed with hashes and sizes', () => {
    const root = fixture();
    const result = run({ root });
    assert.deepEqual(result.errors, []);
    const [skill] = result.catalog.skills;
    assert.equal(result.catalog.schema, 1);
    assert.equal(skill.id, 'demo');
    assert.deepEqual(skill.files.map((f) => f.path), ['SKILL.md', 'skill.json']);
    assert.equal(skill.files[0].sha256, createHash('sha256').update(SKILL_MD).digest('hex'));
    assert.equal(skill.size, skill.files[0].size + skill.files[1].size);
    assert.equal(run({ root, check: true }).ok, true);
  });

  test('accepts images, nested files and block descriptions', () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    const root = fixture({
      'skills/demo/assets/icon.png': png,
      'skills/demo/reference/notes.md': 'Notes\n',
      'skills/demo/SKILL.md': '---\nname: demo\ndescription: >-\n  Folded over\n  two lines.\n---\n',
    });
    const result = run({ root });
    assert.deepEqual(result.errors, []);
    const icon = result.catalog.skills[0].files.find((f) => f.path === 'assets/icon.png');
    assert.equal(icon.size, png.length, 'binary files are not line ending normalised');
  });

  test('accepts lua and luau source templates as text', () => {
    const root = fixture({
      'skills/demo/templates/a.lua': 'return 1\r\n',
      'skills/demo/templates/b.luau': '--!strict\r\nreturn 2\r\n',
    });
    const result = run({ root });
    assert.deepEqual(result.errors, []);
    const sizes = Object.fromEntries(result.catalog.skills[0].files.map((f) => [f.path, f.size]));
    assert.equal(sizes['templates/a.lua'], 'return 1\n'.length, 'line endings are normalised');
    assert.equal(sizes['templates/b.luau'], '--!strict\nreturn 2\n'.length);
  });
});

describe('validation rules', () => {
  test('id must be kebab-case and equal the folder name', () => {
    expectRule(meta({ id: 'other' }), 'skill-json', 'skills/demo/skill.json', 2);
    const root = fixture({
      'skills/Bad_Name/SKILL.md': SKILL_MD.replace('demo', 'Bad_Name'),
      'skills/Bad_Name/skill.json': json({ ...META, id: 'Bad_Name' }),
    });
    expectRule(root, 'skill-id', 'skills/Bad_Name');
  });

  test('frontmatter must be present and complete', () => {
    expectRule(fixture({ 'skills/demo/SKILL.md': '# Demo\n' }), 'frontmatter', 'skills/demo/SKILL.md', 1);
    expectRule(fixture({ 'skills/demo/SKILL.md': '---\nname: demo\n---\n' }), 'frontmatter');
    expectRule(fixture({ 'skills/demo/SKILL.md': SKILL_MD.replace('name: demo', 'name: else') }), 'frontmatter', undefined, 2);
  });

  test('SKILL.md and skill.json are required', () => {
    expectRule(fixture({ 'skills/demo/SKILL.md': null }), 'missing-file', 'skills/demo/SKILL.md');
    expectRule(fixture({ 'skills/demo/skill.json': null }), 'missing-file', 'skills/demo/skill.json');
  });

  test('skill.json fields are checked', () => {
    for (const changes of [
      { summary: 'x'.repeat(141) },
      { category: 'nope' },
      { tags: ['Not Kebab'] },
      { version: '1.0' },
      { author: '' },
      { agents: [] },
      { agents: ['claude', 'other'] },
      { homepage: 'http://example.com' },
      { extra: true },
      { title: undefined },
    ]) {
      expectRule(meta(changes), 'skill-json', 'skills/demo/skill.json');
    }
    expectRule(fixture({ 'skills/demo/skill.json': '{\n  "id": "demo",\n}\n' }), 'skill-json');
  });

  test('symlinks are rejected', () => {
    const root = fixture({ 'outside/file.md': 'x\n' });
    // A junction needs no special rights on Windows; elsewhere the type is ignored.
    symlinkSync(join(root, 'outside'), join(root, 'skills/demo/linked'), 'junction');
    expectRule(root, 'symlink', 'skills/demo/linked');
  });

  test('symlinks and executables recorded in git are rejected', () => {
    const root = fixture({ 'skills/demo/link.md': 'SKILL.md', 'skills/demo/run.md': 'x\n' });
    git(root, 'init', '-q');
    git(root, 'add', '.');
    const blob = git(root, 'hash-object', 'skills/demo/link.md').toString().trim();
    git(root, 'update-index', '--cacheinfo', `120000,${blob},skills/demo/link.md`);
    git(root, 'update-index', '--chmod=+x', 'skills/demo/run.md');
    expectRule(root, 'symlink', 'skills/demo/link.md');
    expectRule(root, 'file-type', 'skills/demo/run.md');
  });

  test('absolute and parent paths are rejected', () => {
    assert.equal(pathProblem('/etc/thing')[0], 'absolute-path');
    assert.equal(pathProblem('C:/thing')[0], 'absolute-path');
    assert.equal(pathProblem('\\\\server\\share')[0], 'absolute-path');
    assert.equal(pathProblem('a/../b')[0], 'parent-path');
    assert.equal(pathProblem('a\\..\\b')[0], 'parent-path');
    assert.equal(pathProblem('a\\b')[0], 'bad-name');
    assert.equal(pathProblem('a b.md')[0], 'bad-name');
    assert.equal(pathProblem('dir./a.md')[0], 'bad-name');
    assert.equal(pathProblem('.vibedeck-skill.json')[0], 'hidden-file');
    assert.equal(pathProblem('reference/notes.md'), null);
  });

  test('Windows reserved names are rejected', () => {
    for (const name of ['con', 'NUL.md', 'com1.txt', 'sub/lpt9', 'aux.tar.md']) {
      assert.equal(pathProblem(name)[0], 'reserved-name', name);
    }
    assert.equal(pathProblem('console.md'), null);
    const root = fixture({
      'skills/aux-demo/SKILL.md': SKILL_MD.replace('demo', 'aux-demo'),
      'skills/aux-demo/skill.json': json({ ...META, id: 'aux-demo' }),
    });
    assert.deepEqual(run({ root }).errors, []);
  });

  test('at most 100 files', () => {
    const extra = Object.fromEntries(Array.from({ length: MAX_FILES - 1 }, (_, i) => [`skills/demo/f/${i}.txt`, 'x\n']));
    expectRule(fixture(extra), 'too-many-files', 'skills/demo');
  });

  test('at most 2 MB', () => {
    expectRule(fixture({ 'skills/demo/big.txt': 'x'.repeat(MAX_BYTES) }), 'too-large', 'skills/demo');
  });

  test('executables and binaries are rejected', () => {
    for (const [name, content] of [
      ['tool.exe', 'MZ'],
      ['run.sh', 'echo hi\n'],
      ['run.ps1', 'Get-Date\n'],
      ['photo.PNG', 'x'],
      ['fake.png', 'MZ not an image'],
      ['blob.txt', Buffer.from([0x4d, 0x5a, 0x00, 0x01])],
      ['bad.md', Buffer.from([0xff, 0xfe, 0x41])],
      ['icon.svg', '<svg><script>x()</script></svg>\n'],
    ]) {
      expectRule(fixture({ [`skills/demo/${name}`]: content }), 'file-type', `skills/demo/${name}`);
    }
  });

  test('version must go up when files change', () => {
    const root = fixture();
    git(root, 'init', '-q');
    assert.equal(run({ root }).ok, true);
    commit(root);

    put(root, 'skills/demo/SKILL.md', `${SKILL_MD}More.\n`);
    expectRule(root, 'version-not-raised', 'skills/demo/skill.json', 9);
    put(root, 'skills/demo/skill.json', json({ ...META, version: '0.9.0' }));
    expectRule(root, 'version-not-raised');
    put(root, 'skills/demo/skill.json', json({ ...META, version: '1.0.1' }));
    assert.equal(run({ root }).ok, true);
  });

  test('--base compares against an older commit, as CI does', () => {
    const root = fixture();
    git(root, 'init', '-q');
    run({ root });
    commit(root);

    // Change a file without raising the version, then force the catalog through and commit it.
    put(root, 'skills/demo/SKILL.md', `${SKILL_MD}More.\n`);
    const catalog = JSON.parse(readFileSync(join(root, 'catalog.json'), 'utf8'));
    const bytes = Buffer.from(`${SKILL_MD}More.\n`);
    Object.assign(catalog.skills[0].files[0], { size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
    put(root, 'catalog.json', json(catalog));
    commit(root);

    const errors = run({ root, check: true, base: 'HEAD^' }).errors.map((e) => e.rule);
    assert.deepEqual(errors, ['version-not-raised']);
    assert.equal(run({ root, base: 'no-such-ref' }).errors[0].rule, 'base-ref');
  });

  test('compareSemver follows semver order', () => {
    const ordered = ['0.9.9', '1.0.0-alpha', '1.0.0-alpha.1', '1.0.0-beta.2', '1.0.0-beta.11', '1.0.0', '1.0.1', '1.10.0'];
    for (let i = 1; i < ordered.length; i += 1) {
      assert.equal(compareSemver(ordered[i], ordered[i - 1]), 1, ordered[i]);
      assert.equal(compareSemver(ordered[i - 1], ordered[i]), -1, ordered[i]);
    }
    assert.equal(compareSemver('1.0.0+a', '1.0.0+b'), 0);
  });
});

describe('privacy and secret gate', () => {
  const join_ = (separator, ...parts) => parts.join(separator);
  const samples = {
    'home-path': [
      join_('\\', 'C:', 'Users', 'someone', 'file'),
      join_('\\\\', 'D:', 'Users', 'someone'),
      join_('/', '', 'home', 'someone', 'file'),
      join_('/', '', 'Users', 'someone'),
      join_('/', '', 'c', 'Users', 'someone'),
    ],
    'ip-address': [
      `host ${join_('.', 10, 0, 0, 5)}.`,
      join_('.', 100, 64, 1, 2),
      join_(':', 'fd7a', '115c', '', '1'),
      join_(':', '2600', '1f18', '', 'ab'),
    ],
    'email-address': [join_('@', 'first.last', 'mail.example.org')],
    'discord-webhook': [`https://discord.com/api/${join_('/', 'webhooks', '123456', 'abc')}`],
    'private-key': [`-----BEGIN ${'OPENSSH'} PRIVATE ${'KEY'}-----`],
    token: [
      `sk-${'a1'.repeat(12)}`,
      `ghp_${'a1'.repeat(18)}`,
      `github_pat_${'a1'.repeat(20)}`,
      `AKIA${'A1'.repeat(8)}`,
      `Authorization: Bearer ${'a1'.repeat(20)}`,
    ],
  };

  for (const [rule, values] of Object.entries(samples)) {
    test(`${rule} fails with file and line, without printing the value`, () => {
      for (const value of values) {
        const result = expectRule(fixture({ 'skills/demo/notes.md': `ok\n${value}\n` }), rule, 'skills/demo/notes.md', 2);
        assert.ok(!result.errors.map(formatError).join('\n').includes(value));
      }
    });
  }

  test('files outside skills/ are scanned too', () => {
    expectRule(fixture({ 'README.md': `${samples['home-path'][0]}\n` }), 'home-path', 'README.md', 1);
  });

  test('a match in a file name is hidden in the report', () => {
    const root = fixture({ '.private-words': 'zebracorn\n', 'docs/zebracorn.md': 'x\n' });
    const result = expectRule(root, 'private-word', 'docs/(name hidden)');
    assert.ok(!result.errors.map(formatError).join('\n').includes('zebracorn'));
  });

  test('image metadata is scanned', () => {
    const png = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]),
      Buffer.from(samples['home-path'][0]),
    ]);
    expectRule(fixture({ 'skills/demo/icon.png': png }), 'home-path', 'skills/demo/icon.png');
  });

  test('documentation addresses, localhost and placeholders pass', () => {
    for (const line of [
      '127.0.0.1 192.0.2.10 198.51.100.7 203.0.113.9',
      '::1 2001:db8::1 localhost',
      'std::vector a::before 12:30:45 version 1.2.3',
      'C:\\Users\\<name> /home/<name> ~/.claude/skills actions/checkout@v5',
      'task-runner Bearer <token> sk-...',
    ]) {
      assert.deepEqual(findRules(line), [], line);
    }
  });

  test('a very long line is scanned quickly', () => {
    const started = Date.now();
    for (const unit of ['x', 'a.', 'a@', '1.', 'a:', '-----BEGIN ']) {
      findRules(unit.repeat(Math.ceil(200_000 / unit.length)));
    }
    assert.ok(Date.now() - started < 10_000);
  });

  test('.private-words fails on listed words in any letter case', () => {
    const root = fixture({ '.private-words': '# comment\nZebraCorn\n', 'skills/demo/notes.md': 'the zebracorn thing\n' });
    const result = expectRule(root, 'private-word', 'skills/demo/notes.md', 1);
    assert.equal(result.errors.length, 1);
  });

  test('.private-words must not be committed', () => {
    const root = fixture({ '.private-words': 'zebracorn\n' });
    git(root, 'init', '-q');
    expectRule(root, 'private-word', '.private-words');
    put(root, '.gitignore', '.private-words\n');
    assert.deepEqual(run({ root }).errors, []);
  });

  test('git-ignored files inside a skill are rejected', () => {
    const root = fixture({ '.gitignore': 'secret.txt\n', 'skills/demo/secret.txt': 'x\n' });
    git(root, 'init', '-q');
    expectRule(root, 'ignored-file', 'skills/demo/secret.txt');
  });
});

describe('determinism', () => {
  test('two builds give the same text and generatedAt only moves with content', () => {
    const root = fixture({ 'skills/demo/b.md': 'b\n', 'skills/demo/A.md': 'a\n' });
    const at = (iso) => () => new Date(iso);
    const path = join(root, 'catalog.json');

    run({ root, now: at('2026-01-01T00:00:00Z') });
    const first = readFileSync(path, 'utf8');
    assert.equal(run({ root, now: at('2026-02-02T00:00:00Z') }).written, false);
    assert.equal(readFileSync(path, 'utf8'), first);
    assert.deepEqual(JSON.parse(first).skills[0].files.map((f) => f.path), ['A.md', 'SKILL.md', 'b.md', 'skill.json']);

    put(root, 'skills/demo/b.md', 'changed\n');
    assert.equal(run({ root, check: true }).errors[0].rule, 'stale');
    assert.equal(readFileSync(path, 'utf8'), first, '--check never writes');
    assert.equal(run({ root, now: at('2026-03-03T00:00:00Z') }).catalog.generatedAt, '2026-03-03T00:00:00.000Z');
  });

  test('CRLF and LF give the same hashes and sizes', () => {
    const lf = run({ root: fixture() }).catalog.skills;
    const crlf = run({
      root: fixture({
        'skills/demo/SKILL.md': SKILL_MD.replaceAll('\n', '\r\n'),
        'skills/demo/skill.json': json(META).replaceAll('\n', '\r\n'),
      }),
    }).catalog.skills;
    assert.deepEqual(crlf, lf);
  });

  test('hashes match the bytes git stores for a CRLF checkout', () => {
    const root = fixture({ 'skills/demo/SKILL.md': SKILL_MD.replaceAll('\n', '\r\n') });
    cpSync(join(scripts, '..', '.gitattributes'), join(root, '.gitattributes'));
    git(root, 'init', '-q');
    const { catalog } = run({ root });
    commit(root);
    for (const file of catalog.skills[0].files) {
      const stored = git(root, 'show', `HEAD:skills/demo/${file.path}`);
      assert.equal(createHash('sha256').update(stored).digest('hex'), file.sha256, file.path);
    }
    assert.equal(run({ root, check: true }).ok, true);
  });
});

describe('command line', () => {
  test('--check exits 1 on a stale catalog and 0 after a build', () => {
    const root = fixture();
    mkdirSync(join(root, 'scripts'));
    cpSync(join(scripts, 'build-catalog.mjs'), join(root, 'scripts', 'build-catalog.mjs'));
    const cli = (...args) => spawnSync(process.execPath, [join(root, 'scripts', 'build-catalog.mjs'), ...args], { encoding: 'utf8' });

    const stale = cli('--check');
    assert.equal(stale.status, 1);
    assert.match(stale.stderr, /catalog\.json:1: \[stale\]/);
    assert.equal(cli().status, 0);
    assert.equal(cli('--check').status, 0);
    assert.equal(cli('--nope').status, 2);
  });
});
