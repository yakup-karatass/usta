#!/usr/bin/env node
// Usta preflight: are codex, agy, git and node ready? Is the project path safe? Is the model registry fresh?
// Read-only except creating ~/.usta if missing. Zero dependencies. Prints one line per check.
//   node preflight.mjs [--json] [--quick]     (--quick skips the slower sign-in probes)
// Exit code: 0 all OK, 1 at least one FAIL (WARN does not fail).

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { routeRequest } from './routing.mjs';
import { launchArgs, resolveAgent, VERSION } from './delegate.mjs';

const REGISTRY_MAX_DAYS = 7;
const QUOTA_WARN_PCT = 15;

/** Parses `agy usage` (tab-separated: group, window, NN%, reset ISO). Only Gemini rows matter: Usta never routes to other models through agy. */
export function parseAgyUsage(out) {
  return String(out || '').split(/\r?\n/).map((l) => l.split('\t').map((c) => c.trim()))
    .filter((c) => c.length >= 3 && /gemini/i.test(c[0]) && /^\d+%$/.test(c[2]))
    .map((c) => ({ window: c[1].replace(/ Limit Remaining$/i, '').toLowerCase(), remaining: Number(c[2].slice(0, -1)), resets: c[3] || null }));
}

function runAgent(launchers, agent, args, timeout = 20_000) {
  try {
    const l = launchers[agent] ??= resolveAgent(agent);
    const r = spawnSync(l.cmd, launchArgs(l, args), { windowsVerbatimArguments: !!l.viaCmd, encoding: 'utf8', timeout, windowsHide: true });
    return { ok: r.status === 0, out: r.error?.message || `${r.stdout || ''}${r.stderr || ''}`.trim(), status: r.status, missing: r.error?.code === 'ENOENT' };
  } catch (e) {
    return { ok: false, out: e.message, missing: true };
  }
}

export function checks({ quick = false, cwd = process.cwd(), home = os.homedir(), platform = process.platform } = {}) {
  const res = [];
  const launchers = {};
  const add = (level, name, detail) => res.push({ level, name, detail });

  const [maj] = process.versions.node.split('.').map(Number);
  add(maj >= 18 ? 'OK' : 'FAIL', 'node', `v${process.versions.node}${maj < 18 ? ' (need >= 18)' : ''}`);

  const g = spawnSync('git', ['--version'], { encoding: 'utf8', timeout: 5000, windowsHide: true });
  add(g.status === 0 ? 'OK' : 'FAIL', 'git', g.status === 0 ? g.stdout.trim() : 'not on PATH (needed for scope checks and worktrees)');

  const cv = runAgent(launchers, 'codex', ['--version']);
  if (cv.missing) add('FAIL', 'codex', 'not found: npm install -g @openai/codex');
  else if (!cv.ok || !cv.out) add('FAIL', 'codex', cv.out.split(/\r?\n/)[0] || '--version returned no output');
  else {
    let detail = cv.out.split(/\r?\n/)[0];
    if (!quick) {
      const li = runAgent(launchers, 'codex', ['login', 'status']);
      detail += ` | ${li.out.split('\n')[0] || 'login status unknown'}`;
      if (!li.ok) { add('FAIL', 'codex', `${detail} -> run \`codex login\``); detail = null; }
    }
    if (detail) add('OK', 'codex', detail);
  }

  const av = runAgent(launchers, 'agy', ['--version']);
  if (av.missing) add('WARN', 'agy', 'not found: see https://antigravity.google (Usta works with Codex alone, without cross-review diversity)');
  else if (!av.ok || !av.out) add('FAIL', 'agy', av.out.split(/\r?\n/)[0] || '--version returned no output');
  else {
    let detail = av.out.split(/\r?\n/)[0];
    if (!quick) {
      const m = runAgent(launchers, 'agy', ['models'], 60_000);
      const n = m.out.split('\n').filter((l) => /\t/.test(l)).length;
      if (!m.ok || n === 0) { add('FAIL', 'agy', `${detail} | no models visible -> run \`agy\` once to sign in`); detail = null; }
      else detail += ` | models visible: ${n}`;
    }
    if (detail) add('OK', 'agy', detail);
    if (!quick && detail) {
      const q = parseAgyUsage(runAgent(launchers, 'agy', ['usage'], 30_000).out);
      if (q.length) {
        const low = q.filter((r) => r.remaining < QUOTA_WARN_PCT);
        const text = q.map((r) => `${r.window} ${r.remaining}%${r.resets ? ` (resets ${r.resets})` : ''}`).join(', ');
        add(low.length ? 'WARN' : 'OK', 'agy quota', low.length ? `${text} -> nearly spent: route new work to Codex or wait` : text);
      }
    }
  }

  // Either signed-in worker is sufficient. Leave a failure if neither can work.
  const workers = res.filter(r => r.name === 'codex' || r.name === 'agy');
  if (workers.some(r => r.level === 'OK')) {
    for (const worker of workers) if (worker.level === 'FAIL') worker.level = 'WARN';
  }

  const len = path.resolve(cwd).length;
  const longPath = platform === 'win32' && len > 80;
  add(longPath ? 'WARN' : 'OK', 'path', `${len} chars${longPath ? ' -> worktrees/node_modules may exceed MAX_PATH; use a short root like C:\\dev\\<proj>' : ''}`);

  const dir = path.join(home, '.usta');
  try { fs.mkdirSync(dir, { recursive: true }); } catch { /* read-only home */ }
  const reg = path.join(dir, 'models.md');
  if (fs.existsSync(reg)) {
    const age = Math.floor((Date.now() - fs.statSync(reg).mtimeMs) / 86_400_000);
    add(age <= REGISTRY_MAX_DAYS ? 'OK' : 'WARN', 'models', `registry age ${age} day(s)${age > REGISTRY_MAX_DAYS ? ' -> refresh (references/model-registry.md)' : ''}`);
  } else {
    add('WARN', 'models', `no registry at ${reg} -> copy references/models.seed.md there, then refresh`);
  }
  // Lessons recorded on this machine but not shipped yet (references/self-improve.md).
  const lessons = path.join(dir, 'lessons.md');
  if (fs.existsSync(lessons)) {
    const n = fs.readFileSync(lessons, 'utf8').split(/\r?\n/).filter(l => /^## /.test(l)).length;
    if (n > 0) add('OK', 'lessons', `${n} local lesson(s) in ${lessons} -> read before delegating`);
  }
  return res;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const json = process.argv.includes('--json');
  const args = process.argv.slice(2);
  if (args.includes('--help')) {
    console.log('preflight.mjs [--json] [--quick | --route <kind> [--units N] [--size small|medium|large] [--author claude|codex|agy] [--codex-model slug] [--agy-model slug]]');
    process.exit(0);
  }
  const res = checks({ quick: args.includes('--quick') });
  let route;
  if (args.includes('--route')) {
    try { route = routeRequest(args, res, process.cwd()); }
    catch (e) { console.error(e.message); process.exit(64); }
  }
  if (json) console.log(JSON.stringify({ version: VERSION, platform: process.platform, checks: res, route }, null, 2));
  else {
    console.log(`usta ${VERSION} on ${process.platform}`);
    for (const r of res) console.log(`${r.level.padEnd(4)} ${r.name.padEnd(7)} ${r.detail}`);
  }
  if (route && !json) console.log('route   ' + JSON.stringify(route));
  process.exitCode = res.some((r) => r.level === 'FAIL') ? 1 : 0;
}
