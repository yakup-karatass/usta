// Packaging checks: versions agree, SKILL.md frontmatter is valid, every referenced file exists.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { VERSION } from '../skills/usta/scripts/delegate.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const skillDir = path.join(root, 'skills', 'usta');
const skill = fs.readFileSync(path.join(skillDir, 'SKILL.md'), 'utf8');
const frontmatter = skill.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? '';
const field = (name) => frontmatter.match(new RegExp(`^${name}:\\s*(.*)$`, 'm'))?.[1]?.trim();

test('SKILL.md frontmatter follows the Agent Skills spec', () => {
  assert.equal(field('name'), 'usta');
  const description = field('description');
  assert.ok(description, 'description present');
  assert.ok(description.length <= 1024, `description is ${description.length} chars`);
  assert.match(description, /^Use when/, 'description starts with "Use when"');
  assert.match(description, /Not for /, 'description names when not to use it');
  assert.equal(field('license'), 'MIT');
  assert.ok(field('compatibility'));
});

test('versions agree across SKILL.md, plugin.json and scripts', () => {
  const plugin = JSON.parse(fs.readFileSync(path.join(root, '.claude-plugin', 'plugin.json'), 'utf8'));
  const skillVersion = frontmatter.match(/^\s+version:\s*(\S+)/m)?.[1];
  assert.equal(skillVersion, VERSION);
  assert.equal(plugin.version, VERSION);
  JSON.parse(fs.readFileSync(path.join(root, '.claude-plugin', 'marketplace.json'), 'utf8'));
});

test('every references/ assets/ scripts/ path named in SKILL.md exists', () => {
  const named = new Set([...skill.matchAll(/`((?:references|assets|scripts)\/[\w./-]+)`/g)].map((m) => m[1]));
  const linked = [...skill.matchAll(/<skill>\/((?:references|assets|scripts)\/[\w./-]+)/g)].map((m) => m[1]);
  for (const p of linked) named.add(p);
  assert.ok(named.size >= 5, `found ${named.size} paths`);
  for (const p of named) assert.ok(fs.existsSync(path.join(skillDir, p)), `missing ${p}`);
});

test('skill files use LF line endings', () => {
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  for (const f of walk(skillDir).filter((f) => /\.(md|mjs|json)$/.test(f))) {
    assert.ok(!fs.readFileSync(f, 'utf8').includes('\r\n'), `CRLF in ${path.relative(root, f)}`);
  }
});

test('trigger eval set is well formed and balanced', () => {
  const evals = JSON.parse(fs.readFileSync(path.join(root, 'evals', 'triggers.json'), 'utf8'));
  const yes = evals.cases.filter((c) => c.should_trigger === true).length;
  const no = evals.cases.filter((c) => c.should_trigger === false).length;
  assert.equal(yes + no, evals.cases.length);
  assert.ok(yes >= 6 && no >= 6, `${yes} positive, ${no} negative`);
});

test('visual probe only accepts local HTTP servers without embedded credentials', async () => {
  const { localPage } = await import('../skills/usta/scripts/ui-check.mjs');
  for (const host of ['localhost', '127.0.0.1', '[::1]']) assert.equal(localPage('http://' + host + ':4321/cart').port, '4321');
  for (const url of ['https://example.org', 'file:///tmp/test.html', 'http://user:pass@localhost', 'https://localhost.example.org']) {
    assert.throws(() => localPage(url));
  }
});
