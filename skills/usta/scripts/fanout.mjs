#!/usr/bin/env node
// Usta fanout: run many briefs from one plan file, in dependency order, with a parallel limit.
// Zero dependencies. Node >= 18. Each task runs through delegate.mjs in its own process.
//
//   node fanout.mjs --plan .usta/plan.json [--max-parallel 3] [--dry-run] [--json]
//
// plan.json:
// {
//   "maxParallel": 3,
//   "defaults": { "access": "write", "timeoutMin": 45 },
//   "tasks": [
//     { "id": "01-api", "agent": "codex", "model": "gpt-6.3-astra", "effort": "high", "worktree": true },
//     { "id": "02-web", "agent": "agy",   "model": "gemini-4-neon-high", "worktree": true },
//     { "id": "03-review-api", "agent": "agy", "access": "read", "workDir": ".usta/wt/01-api", "dependsOn": ["01-api"] }
//   ]
// }
// Brief: <project>/.usta/runs/<id>/task.md must exist. "worktree": true creates .usta/wt/<id> on branch usta/<id>
// from HEAD (committed files only) unless it exists. Paths in the plan are relative to the project (the plan's
// grandparent when the plan lives in .usta/, else the cwd).
// A task whose dependency did not finish DONE with exit 0 is SKIPPED. After a quota/auth stop (exit 3) no new task
// starts on that agent. Exit: 0 all DONE, 2 any BLOCKED/SKIPPED/failed, 3 a quota stop happened, 64 bad plan.

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beginDelivery, delivery, reuseDelivery, saveDelivery, taskDigest, validateDelivery, verifyDelivery } from './delivery.mjs';
import { PlanError, record, history } from './routing.mjs';
import { parseArgs } from './delegate.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DELEGATE = path.join(HERE, 'delegate.mjs');
const TASK_KEYS = new Set(['id', 'agent', 'access', 'model', 'effort', 'timeoutMin', 'workDir', 'worktree', 'dependsOn',
  'allowCommands', 'allowUrls', 'noSandbox', 'resume', 'message', 'outputs', 'from']);

export { PlanError, record, history };

export function loadPlan(planPath) {
  let raw;
  try { raw = JSON.parse(fs.readFileSync(planPath, 'utf8')); } catch (e) { throw new PlanError(`cannot read plan ${planPath}: ${e.message}`); }
  return validatePlan(raw, projectFor(planPath));
}

function parallelLimit(value, name) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 16) throw new PlanError(`${name} must be an integer in 1..16`);
  return n;
}

function dependsOn(task, id, byId) {
  const pending = new Set(task.dependsOn);
  // Iterating a Set also visits dependencies added during the traversal.
  for (const dep of pending) {
    if (dep === id) return true;
    for (const parent of byId.get(dep).dependsOn) pending.add(parent);
  }
  return false;
}

function treeKey(dir) {
  const stat = fs.statSync(dir, { bigint: true, throwIfNoEntry: false });
  if (stat?.ino) return `${stat.dev}:${stat.ino}`;
  return process.platform === 'linux' ? dir : dir.toLowerCase();
}

export function validatePlan(raw, project = process.cwd()) {
  if (!raw || !Array.isArray(raw.tasks) || raw.tasks.length === 0) throw new PlanError('plan needs a non-empty "tasks" array');
  for (const key of Object.keys(raw)) {
    if (!['tasks', 'defaults', 'maxParallel', 'tokenBudget'].includes(key)) throw new PlanError(`unknown plan key "${key}"`);
  }
  const defaults = raw.defaults ?? {};
  if (typeof defaults !== 'object' || Array.isArray(defaults)) throw new PlanError('invalid defaults');
  for (const key of Object.keys(defaults)) if (!TASK_KEYS.has(key)) throw new PlanError(`unknown default "${key}"`);
  const ids = new Set();
  const tasks = raw.tasks.map((t, i) => {
    if (!t || typeof t !== 'object' || Array.isArray(t)) throw new PlanError(`invalid task #${i + 1}`);
    const task = { access: 'read', dependsOn: [], ...defaults, ...t };
    if (typeof task.id !== 'string' || !/^[A-Za-z0-9._-]+$/.test(task.id)) throw new PlanError(`task #${i + 1}: "id" must match [A-Za-z0-9._-]+`);
    if (/\.$|^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(task.id)) throw new PlanError(`invalid task directory: ${task.id}`);
    const key = process.platform === 'linux' ? task.id : task.id.toLowerCase();
    if (ids.has(key)) throw new PlanError(`duplicate task id: ${task.id}`);
    ids.add(key);
    if (!['codex', 'agy'].includes(task.agent)) throw new PlanError(`${task.id}: "agent" must be codex or agy`);
    for (const k of Object.keys(t)) if (!TASK_KEYS.has(k)) throw new PlanError(`${task.id}: unknown key "${k}"`);
    if (task.worktree && task.workDir) throw new PlanError(`${task.id}: use either "worktree" or "workDir", not both`);
    if (!Array.isArray(task.dependsOn)) throw new PlanError(`${task.id}: "dependsOn" must be an array`);
    for (const flag of ['worktree', 'noSandbox']) {
      if (flag in task && typeof task[flag] !== 'boolean') throw new PlanError(`${task.id}: invalid ${flag}`);
    }
    for (const field of ['workDir', 'access', 'model', 'effort', 'allowCommands', 'allowUrls', 'resume', 'message']) {
      if (field in task && (typeof task[field] !== 'string' || task[field].includes('\0'))) throw new PlanError(`${task.id}: invalid ${field}`);
    }
    try { parseArgs(delegateArgs(project, task, task.workDir || project).slice(1)); }
    catch (e) { throw new PlanError(`${task.id}: ${e.message}`); }
    return task;
  });
  const byId = new Map(tasks.map(t => [t.id, t]));
  for (const task of tasks) validateDelivery(task, byId, PlanError);
  for (const t of tasks) for (const d of t.dependsOn) if (!byId.has(d)) throw new PlanError(`${t.id}: unknown dependency "${d}"`);
  const waves = toWaves(tasks);
  const maxParallel = parallelLimit(raw.maxParallel ?? 3, '"maxParallel"');
  // Greedy scheduling can overlap waves. Writers to a tree must form a
  // dependency chain, possibly through intervening read-only tasks.
  const lastWriter = new Map();
  const reserved = new Set(tasks.filter(t => t.outputs).map(t => treeKey(path.resolve(project, '.usta', 'wt', t.id))));
  for (const t of waves.flat()) {
    if (t.access !== 'write') continue;
    const dir = path.resolve(project, t.worktree ? path.join('.usta', 'wt', t.id) : t.workDir || '.');
    if (!t.outputs && reserved.size) {
      for (let parent = dir;; parent = path.dirname(parent)) {
        if (reserved.has(treeKey(parent))) throw new PlanError('delivery worktrees are reserved for their producer');
        if (path.dirname(parent) === parent) break;
      }
    }
    const tree = treeKey(dir);
    const previous = lastWriter.get(tree);
    if (previous && !dependsOn(t, previous, byId)) throw new PlanError(`${t.id} and ${previous} write to the same tree in parallel; give each "worktree": true`);
    lastWriter.set(tree, t.id);
  }
  const { tokenBudget } = raw;
  if (tokenBudget !== undefined && (!Number.isSafeInteger(tokenBudget) || tokenBudget < 1)) {
    throw new PlanError('tokenBudget must be a positive integer');
  }
  return { tasks, waves, maxParallel, tokenBudget };
}

// Kahn's algorithm; throws on cycles. Waves are for display and the same-tree check; scheduling is greedy.
export function toWaves(tasks) {
  const left = new Map();
  const children = new Map();
  const order = new Map(tasks.map((t, i) => [t.id, i]));
  for (const task of tasks) {
    const deps = new Set(task.dependsOn);
    left.set(task.id, deps.size);
    for (const dep of deps) {
      if (!children.has(dep)) children.set(dep, []);
      children.get(dep).push(task);
    }
  }
  const waves = [];
  let ready = tasks.filter(t => left.get(t.id) === 0);
  while (ready.length) {
    waves.push(ready);
    const next = [];
    for (const task of ready) {
      left.delete(task.id);
      for (const child of children.get(task.id) || []) {
        const n = left.get(child.id) - 1;
        left.set(child.id, n);
        if (!n) next.push(child);
      }
    }
    ready = next.sort((a, b) => order.get(a.id) - order.get(b.id));
  }
  if (left.size) throw new PlanError(`dependency cycle among: ${[...left.keys()].join(', ')}`);
  return waves;
}

// Git for Windows expands 8.3 path components that Node may preserve.
function sameDirectory(a, b) {
  const left = fs.statSync(a, { bigint: true });
  const right = fs.statSync(b, { bigint: true });
  if (left.ino && right.ino) return left.dev === right.dev && left.ino === right.ino;
  return path.relative(fs.realpathSync.native(a), fs.realpathSync.native(b)) === '';
}

function ensureWorktree(project, id, existingOnly = false) {
  const rel = path.join('.usta', 'wt', id);
  const abs = path.join(project, rel);
  if (fs.existsSync(abs)) {
    const probe = (cwd, ...args) => spawnSync('git', ['rev-parse', ...args], { cwd, encoding: 'utf8', windowsHide: true, timeout: 5000 });
    const current = probe(abs, '--path-format=absolute', '--git-common-dir', '--show-toplevel', '--abbrev-ref', 'HEAD');
    const base = probe(project, '--path-format=absolute', '--git-common-dir');
    const [common, root, branch] = (current.stdout || '').trim().split(/\r?\n/);
    if (current.status !== 0 || base.status !== 0 || branch !== `usta/${id}` ||
        !sameDirectory(common, base.stdout.trim()) || !sameDirectory(root, abs)) {
      throw new Error(`expected project worktree on usta/${id} at ${abs}`);
    }
    return abs;
  }
  if (existingOnly) throw new Error(`missing worktree for ${id}`);
  const r = spawnSync('git', ['worktree', 'add', rel, '-b', `usta/${id}`], { cwd: project, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git worktree add failed for ${id}: ${(r.stderr || '').trim()}`);
  return abs;
}

function delegateArgs(project, t, workDir) {
  const a = [DELEGATE, '--agent', t.agent, '--run-dir', path.join(project, '.usta', 'runs', t.id), '--work-dir', workDir,
    '--access', t.access, '--json'];
  const opt = { model: '--model', effort: '--effort', timeoutMin: '--timeout-min', allowCommands: '--allow-commands',
    allowUrls: '--allow-urls', resume: '--resume', message: '--message' };
  for (const [k, flag] of Object.entries(opt)) if (t[k] !== undefined && (t[k] !== '' || k === 'allowCommands')) a.push(flag, String(t[k]));
  if (t.noSandbox) a.push('--no-sandbox');
  return a;
}

function runOne(project, t, onLine, source) {
  return new Promise((resolve) => {
    let workDir, base, fingerprint;
    const verifySource = () => verifyDelivery(workDir, source.delivery.files.map(f => f.name), source.delivery);
    try {
      workDir = source ? source.workDir : t.worktree ? ensureWorktree(project, t.id) : path.resolve(project, t.workDir || '.');
      if (source) verifySource();
      if (t.outputs) {
        if (fs.existsSync(path.join(project, '.usta', 'runs', t.id, 'delivery.json'))) throw new Error('prior delivery exists, use --reuse or a new id');
        base = beginDelivery(workDir, project);
        fingerprint = taskDigest(project, t);
      }
    }
    catch (e) { resolve({ id: t.id, agent: t.agent, status: 'FAILED', code: 1, error: e.message }); return; }
    const child = spawn(process.execPath, delegateArgs(project, t, workDir), { cwd: project, windowsHide: true });
    let out = '';
    let err = '';
    child.once('error', e => { err = e.message; });
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('close', (code) => {
      let r;
      try { r = JSON.parse(out); } catch { r = { status: 'FAILED', error: (err || out).trim().split('\n').slice(-3).join(' | ') }; }
      const res = { id: t.id, agent: t.agent, workDir, ...r, code };
      if ((source || t.outputs) && code === 0 && r.status === 'DONE') {
        try {
          if (!r.gitChecked) throw new Error('missing Git snapshot');
          if (source) {
            if (r.changed !== 0) throw new Error('read-only worker changed files');
            verifySource();
          } else {
            res.delivery = delivery(workDir, t.outputs, base);
            saveDelivery(project, t, res, fingerprint);
          }
        } catch (e) {
          Object.assign(res, { code: 2, status: 'FAILED', error: e.message });
          const meta = path.join(project, '.usta', 'runs', t.id, 'meta.json');
          try {
            const data = JSON.parse(fs.readFileSync(meta, 'utf8'));
            fs.writeFileSync(meta, JSON.stringify({ ...data, code: 2, status: 'BLOCKED', deliveryError: e.message }, null, 2));
          } catch { /* the fanout result remains authoritative */ }
        }
      }
      onLine(`[${new Date().toISOString().slice(11, 19)}] done ${t.id} (${t.agent}) ${res.status} code=${res.code} ${res.minutes ?? '?'} min`);
      resolve(res);
    });
  });
}

function restore(plan, project, reuse) {
  const restored = new Map();
  for (const id of reuse) {
    const t = plan.tasks.find(task => task.id === id);
    if (restored.has(id) || !t?.outputs || t.dependsOn.length) {
      throw new PlanError('--reuse needs distinct, independent producers with outputs');
    }
    const root = ensureWorktree(project, id, true);
    restored.set(id, reuseDelivery(project, t, root));
  }
  return restored;
}

export async function runPlan(plan, { project, maxParallel, onLine = console.error, reuse = [] } = {}) {
  const requested = maxParallel === undefined ? plan.maxParallel : parallelLimit(maxParallel, 'maxParallel');
  // Usage is available only on completion. With a budget, never start a second job blind.
  const limit = plan.tokenBudget ? 1 : requested;
  let spent = 0, budgetStop = '';
  const results = restore(plan, project, reuse);
  const pending = new Map(plan.tasks.filter(t => !results.has(t.id)).map((t) => [t.id, t]));
  const running = new Map();
  const stoppedAgents = new Set();
  const ok = (id) => results.get(id)?.code === 0 && results.get(id)?.status === 'DONE';

  while (pending.size || running.size) {
    for (const [id, t] of pending) {
      if (running.size >= limit) break;
      const deps = t.dependsOn;
      if (!deps.every((d) => results.has(d))) continue;
      pending.delete(id);
      if (!deps.every(ok)) { results.set(id, { id, agent: t.agent, status: 'SKIPPED', code: 2, reason: `dependency not DONE: ${deps.filter((d) => !ok(d)).join(', ')}` }); continue; }
      if (stoppedAgents.has(t.agent)) { results.set(id, { id, agent: t.agent, status: 'SKIPPED', code: 3, reason: `${t.agent} hit quota/auth earlier` }); continue; }
      if (budgetStop) {
        results.set(id, { id, agent: t.agent, status: 'SKIPPED', code: 2, reason: budgetStop });
        continue;
      }
      onLine(`[${new Date().toISOString().slice(11, 19)}] start ${id} (${t.agent} ${t.model || 'default'} ${t.access})`);
      running.set(id, runOne(project, t, onLine, results.get(t.from)).then((r) => {
        if (r.code === 3) stoppedAgents.add(t.agent);
        if (plan.tokenBudget) {
          const total = r.tokens?.total;
          if (!Number.isSafeInteger(total) || total <= 0) budgetStop = 'token usage unavailable';
          else if ((spent += total) >= plan.tokenBudget) budgetStop = `token budget reached (${spent}/${plan.tokenBudget})`;
        }
        results.set(id, r);
        running.delete(id);
      }));
    }
    if (running.size) await Promise.race(running.values());
    else if (pending.size) {
      // Everything left waits on something that can never finish (should not happen after validation).
      for (const [id, t] of pending) results.set(id, { id, agent: t.agent, status: 'SKIPPED', code: 2, reason: 'unreachable' });
      pending.clear();
    }
  }
  const list = plan.tasks.map((t) => results.get(t.id));
  const code = list.some((r) => r.code === 3) ? 3 : list.every(r => ok(r.id)) ? 0 : 2;
  return { code, results: list, ...(plan.tokenBudget && {
    budget: { limit: plan.tokenBudget, reported: spent, stop: budgetStop || null },
  }) };
}

export function formatTable(results) {
  const rows = results.map((r) => `| ${r.id} | ${r.agent} | ${r.status} | ${r.code} | ${r.minutes ?? '–'} | ${r.changed ?? '–'} | ${(r.reason || r.error || r.quota || '').replace(/\|/g, '/')} |`);
  return ['| task | agent | status | code | min | changed | note |', '|---|---|---|---|---|---|---|', ...rows].join('\n');
}

function projectFor(planPath) {
  const dir = path.dirname(path.resolve(planPath));
  return path.basename(dir) === '.usta' ? path.dirname(dir) : process.cwd();
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv[0] === '--record' || argv[0] === '--history') {
    try {
      if (argv[0] === '--record' && (argv.length === 4 || (argv.length === 6 && argv[4] === '--size'))) {
        record(process.cwd(), argv[1], argv[2], argv[3], argv[5]);
      }
      else if (argv[0] === '--history' && argv.length === 2) console.log(JSON.stringify(history(process.cwd(), argv[1])));
      else throw new PlanError('expected --record <run-id> <kind> pass|fail [--size small|medium|large] or --history <kind>');
    } catch (e) { console.error(e.message); process.exitCode = 64; }
    return;
  }
  if (!argv.length || argv.includes('-h') || argv.includes('--help')) {
    console.log('fanout.mjs --record <run-id> <kind> pass|fail [--size small|medium|large] | --history <kind>');
    console.log('usage: node fanout.mjs --plan <plan.json> [--max-parallel N] [--reuse id,id] [--dry-run] [--json]');
    process.exitCode = argv.length ? 0 : 64;
    return;
  }
  const opts = new Map();
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (opts.has(flag)) throw new PlanError(`duplicate option: ${flag}`);
    if (['--json', '--dry-run'].includes(flag)) opts.set(flag, true);
    else if (['--plan', '--reuse', '--max-parallel'].includes(flag)) {
      const value = argv[++i];
      if (flag === '--max-parallel') parallelLimit(value, flag);
      if (!value || value.startsWith('--')) throw new PlanError(`${flag} needs a value`);
      opts.set(flag, value);
    } else throw new PlanError(`unknown option: ${flag}`);
  }
  if (!opts.has('--plan')) throw new PlanError('missing --plan');
  const plan = loadPlan(opts.get('--plan'));
  if (opts.has('--max-parallel')) plan.maxParallel = Number(opts.get('--max-parallel'));
  const project = projectFor(opts.get('--plan'));
  const reuse = opts.get('--reuse')?.split(',') ?? [];
  for (const t of plan.tasks) {
    const dir = path.join(project, '.usta', 'runs', t.id);
    if (!fs.statSync(path.join(dir, 'task.md'), { throwIfNoEntry: false })?.isFile()) throw new PlanError(`missing brief: .usta/runs/${t.id}/task.md`);
    if (fs.existsSync(path.join(dir, 'running.json'))) throw new PlanError(`${t.id}: active or interrupted run`);
    if (!reuse.includes(t.id) && fs.existsSync(path.join(dir, 'delivery.json'))) throw new PlanError(`${t.id}: prior delivery, use --reuse or a new id`);
  }
  if (argv.includes('--dry-run')) {
    restore(plan, project, reuse);
    plan.waves.forEach((w, i) => console.log(`wave ${i + 1}: ${w.map((t) => `${t.id}(${reuse.includes(t.id) ? 'reused,' : ''}${t.agent},${t.access}${t.worktree ? ',wt' : ''})`).join('  ')}`));
    return;
  }
  const res = await runPlan(plan, { project, reuse });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  fs.writeFileSync(path.join(project, '.usta', `fanout-${stamp}.json`), JSON.stringify(res, null, 2));
  if (res.budget) console.error(`Reported tokens: ${res.budget.reported}/${res.budget.limit}. ${res.budget.stop || ''}`);
  console.log(argv.includes('--json') ? JSON.stringify(res, null, 2) : formatTable(res.results));
  process.exitCode = res.code;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main().catch(e => { console.error(e.message); process.exitCode = 64; });
