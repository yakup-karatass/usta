import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { VERSION } from '../skills/usta/scripts/delegate.mjs';
import { checks } from '../skills/usta/scripts/preflight.mjs';
import { local, sandbox } from './helpers.mjs';

const preflight = local('../skills/usta/scripts/preflight.mjs');
const names = ['node', 'git', 'codex', 'agy', 'path', 'models'];
const byName = rows => Object.fromEntries(rows.map(row => [row.name, row]));
const levels = rows => rows.map(row => row.level);

function project(t) {
  const { root, env } = sandbox(t);
  const home = path.join(root, 'home');
  const registry = path.join(home, '.usta', 'models.md');
  const missing = path.join(root, 'missing-agy.exe');
  const short = path.parse(root).root;
  Object.assign(env, { HOME: home, USERPROFILE: home, FAKE_LOGIN_EXIT: '0' });
  fs.mkdirSync(home);

  function age(days) {
    fs.mkdirSync(path.dirname(registry), { recursive: true });
    fs.writeFileSync(registry, 'test models');
    const time = new Date(Date.now() - (days + 0.5) * 86_400_000);
    fs.utimesSync(registry, time, time);
  }

  function inspect(options = {}) {
    const keys = ['USTA_CODEX_BIN', 'USTA_AGY_BIN', 'FAKE_LOGIN_EXIT'];
    const saved = keys.map(key => [key, process.env[key]]);
    try {
      for (const key of keys) process.env[key] = env[key];
      return checks({ home, cwd: short, ...options });
    } finally {
      for (const [key, value] of saved) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  }

  function cli(code, ...flags) {
    const result = spawnSync(process.execPath, [preflight, '--json', ...flags], {
      cwd: root, env, encoding: 'utf8', windowsHide: true, timeout: 10_000,
    });
    assert.ifError(result.error);
    assert.equal(result.status, code, result.stdout + result.stderr);
    assert.equal(result.stderr, '');
    const output = JSON.parse(result.stdout);
    assert.deepEqual(output, { version: VERSION, platform: process.platform, checks: output.checks });
    assert.deepEqual(output.checks.map(row => row.name), names);
    for (const row of output.checks) {
      assert.deepEqual(Object.keys(row).sort(), ['detail', 'level', 'name']);
      assert.match(row.level, /^(OK|WARN|FAIL)$/);
      assert.match(row.detail, /\S/);
    }
    return byName(output.checks);
  }

  return { env, home, missing, short, age, inspect, cli };
}

test('preflight checks versions, Codex login and visible agy models', t => {
  const p = project(t);
  p.age(0);
  const rows = p.inspect();
  assert.deepEqual(rows.map(row => row.name), names);
  assert.deepEqual(levels(rows), names.map(() => 'OK'));
  const result = byName(rows);
  assert.equal(result.node.detail, process.version);
  assert.match(result.git.detail, /git version/);
  assert.equal(result.codex.detail, 'codex 1.0 | Logged in');
  assert.equal(result.agy.detail, 'agy 1.0 | models visible: 2');
});

test('preflight warns when agy is missing and fails when Codex login fails', t => {
  const p = project(t);
  p.age(0);
  p.env.USTA_AGY_BIN = p.missing;
  const rows = p.inspect();
  assert.deepEqual(levels(rows), ['OK', 'OK', 'OK', 'WARN', 'OK', 'OK']);
  assert.match(byName(rows).agy.detail, /not found/);
  p.env.FAKE_LOGIN_EXIT = '1';
  const result = byName(p.inspect());
  assert.equal(result.codex.level, 'FAIL');
  assert.match(result.codex.detail, /Not logged in.*codex login/);
  assert.equal(result.agy.level, 'WARN');
});

test('preflight warns only above 80 resolved characters on Windows', t => {
  const p = project(t);
  for (const [platform, length, level] of [['win32', 80, 'OK'], ['win32', 81, 'WARN'], ['linux', 81, 'OK']]) {
    const cwd = p.short.padEnd(length, 'x');
    const result = byName(p.inspect({ cwd, platform, quick: true })).path;
    assert.equal(result.level, level, platform + ' ' + length);
    assert.ok(result.detail.startsWith(length + ' chars'));
    assert.equal(result.detail.includes('MAX_PATH'), level === 'WARN');
  }
});

test('preflight warns about a missing registry or one older than seven whole days', t => {
  const p = project(t);
  const models = () => byName(p.inspect({ quick: true })).models;
  const missing = models();
  assert.equal(missing.level, 'WARN');
  assert.match(missing.detail, /no registry.*models\.md/);
  p.age(7);
  assert.deepEqual(models(), { name: 'models', level: 'OK', detail: 'registry age 7 day(s)' });
  p.age(8);
  const stale = models();
  assert.equal(stale.level, 'WARN');
  assert.match(stale.detail, /registry age 8 day.*refresh/);
});

test('preflight --json exits 0 on warnings and 1 on failed login, while --quick skips login', t => {
  const p = project(t);
  p.age(0);
  const ready = p.cli(0);
  assert.equal(ready.agy.level, 'OK');
  assert.equal(ready.models.level, 'OK');
  p.age(8);
  p.env.USTA_AGY_BIN = p.missing;
  const warnings = p.cli(0);
  assert.equal(warnings.agy.level, 'WARN');
  assert.equal(warnings.models.level, 'WARN');
  assert.equal(warnings.codex.level, 'OK');
  p.env.FAKE_LOGIN_EXIT = '1';
  assert.equal(p.cli(1).codex.level, 'FAIL');
  const quick = p.cli(0, '--quick');
  assert.equal(quick.codex.level, 'OK');
  assert.equal(quick.codex.detail, 'codex 1.0');
  assert.equal(quick.agy.level, 'WARN');
});

test('parseAgyUsage keeps Gemini rows only and reads percentages', async () => {
  const { parseAgyUsage } = await import('../skills/usta/scripts/preflight.mjs');
  const out = 'Gemini Models\tWeekly Limit Remaining\t83%\t2026-12-22T20:44:50Z\r\nGemini Models\tFive Hour Limit Remaining\t9%\t2026-12-21T02:23:10Z\nClaude and GPT models\tWeekly Limit Remaining\t100%\t\n';
  const rows = parseAgyUsage(out);
  assert.deepEqual(rows.map((r) => [r.window, r.remaining]), [['weekly', 83], ['five hour', 9]]);
  assert.equal(rows[1].resets, '2026-12-21T02:23:10Z');
  assert.deepEqual(parseAgyUsage('garbage'), []);
});

test('preflight lists local lessons only when ~/.usta/lessons.md has entries', t => {
  const p = project(t);
  const lessons = () => byName(p.inspect({ quick: true })).lessons;
  assert.equal(lessons(), undefined);
  const file = path.join(p.home, '.usta', 'lessons.md');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '# Usta lessons\n');
  assert.equal(lessons(), undefined);
  fs.writeFileSync(file, '# Usta lessons\n\n## 2026-12-21 agy flag renamed\nevidence\r\n## 2026-12-22 second\n');
  assert.deepEqual(lessons(), { name: 'lessons', level: 'OK', detail: `2 local lesson(s) in ${file} -> read before delegating` });
});

test('preflight fails broken version probes even in quick mode', t => {
  const p = project(t);
  const broken = path.join(p.home, 'broken cli.mjs');
  fs.writeFileSync(broken, "console.error('unavailable'); process.exitCode = 1;");
  p.env.USTA_CODEX_BIN = p.env.USTA_AGY_BIN = broken;
  const rows = byName(p.inspect({ quick: true }));
  for (const name of ['codex', 'agy']) assert.equal(rows[name].level, 'FAIL');
});

test('POSIX lookup skips non-executable files and resolves relative PATH before changing cwd', { skip: process.platform === 'win32' }, t => {
  const p = project(t);
  delete p.env.USTA_CODEX_BIN;
  delete p.env.USTA_AGY_BIN;
  const first = path.join(p.home, 'first');
  const second = path.join(p.home, 'second dir');
  for (const dir of [first, second]) {
    fs.mkdirSync(dir);
    for (const agent of ['codex', 'agy']) fs.writeFileSync(path.join(dir, agent), '#!/bin/sh\necho ready\n', { mode: dir === first ? 0o600 : 0o700 });
  }
  p.env.PATH = ['home/first', 'home/second dir', p.env.PATH].join(path.delimiter);
  const rows = p.cli(0, '--quick');
  for (const name of ['codex', 'agy']) assert.equal(rows[name].detail, 'ready');
});

test('Windows CLI shims with spaces use the same launch path for version and login', { skip: process.platform !== 'win32' }, t => {
  const p = project(t);
  const shim = path.join(p.home, 'test codex.cmd');
  fs.writeFileSync(shim, '@echo off\r\nif "%~1"=="--version" echo codex test\r\nif "%~1"=="login" echo Logged in\r\n');
  p.env.USTA_CODEX_BIN = shim;
  assert.equal(byName(p.inspect()).codex.detail, 'codex test | Logged in');
});

test('preflight keeps a healthy agy available when Codex is missing', t => {
  const p = project(t);
  p.env.USTA_CODEX_BIN = p.missing;
  const rows = p.cli(0);
  assert.equal(rows.codex.level, 'WARN');
  assert.equal(rows.agy.level, 'OK');
  p.env.USTA_AGY_BIN = p.missing;
  assert.equal(p.cli(1).codex.level, 'FAIL');
});

test('route preflight uses logged-in workers and never spawns delegation', t => {
  const p = project(t);
  const run = (...flags) => spawnSync(process.execPath, [preflight, '--json', '--route', ...flags], {
    cwd: p.home, env: p.env, timeout: 10000, encoding: 'utf8', windowsHide: true,
  });
  const first = run('ui', '--units', '3');
  assert.equal(first.status, 0, first.stderr);
  assert.deepEqual(JSON.parse(first.stdout).route.workers.map(r => r.agent), ['agy', 'codex']);
  p.env.FAKE_LOGIN_EXIT = '1';
  const second = run('implementation', '--units', '3');
  assert.deepEqual(JSON.parse(second.stdout).route.workers.map(r => r.agent), ['agy']);
  assert.equal(run('review').status, 64);
  assert.equal(run('implementation', '--quick').status, 64);
  assert.equal(fs.existsSync(path.join(p.home, '.usta', 'runs')), false);
});
