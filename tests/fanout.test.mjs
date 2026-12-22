import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { history, record, PlanError, runPlan, validatePlan } from '../skills/usta/scripts/fanout.mjs';
import { initRepo, local, sandbox } from './helpers.mjs';

const fanout = local('../skills/usta/scripts/fanout.mjs');
const json = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const a = { id: 'a', agent: 'codex' };
const b = { id: 'b', agent: 'agy' };
const writers = { access: 'write' };

function project(t) {
  const { root, env } = sandbox(t);
  const work = path.join(root, 'work tree');
  const dir = path.join(work, '.usta');
  const planFile = path.join(dir, 'plan.json');
  const run = (id, file) => path.join(dir, 'runs', id, file);
  fs.mkdirSync(dir, { recursive: true });
  env.FAKE_FANOUT = '1';

  function brief(id, response = {}) {
    const file = run(id, 'task.md');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(response));
  }

  function invoke(plan, code, ...flags) {
    fs.writeFileSync(planFile, JSON.stringify(plan));
    const result = spawnSync(process.execPath, [fanout, '--plan', planFile, ...flags], {
      cwd: root, env, encoding: 'utf8', windowsHide: true, timeout: 20_000,
    });
    assert.ifError(result.error);
    assert.equal(result.status, code, result.stderr + result.stdout);
    return result;
  }

  function execute(plan, code, ...flags) {
    const result = invoke(plan, code, '--json', ...flags);
    const output = JSON.parse(result.stdout);
    assert.equal(output.code, code);
    assert.deepEqual(output.results.map(r => r.id), plan.tasks.map(task => task.id));
    const files = fs.readdirSync(dir).filter(name => /^fanout-.*\.json$/.test(name));
    assert.equal(files.length, 1);
    assert.deepEqual(json(path.join(dir, files[0])), output);
    return output.results;
  }

  return {
    work, dir, brief, invoke, execute, init: () => initRepo(work, env),
    timing: id => json(run(id, 'timing.json')),
    started: id => fs.existsSync(run(id, 'started')),
  };
}

for (const [name, plan, reason] of [
  ['missing tasks', {}, /non-empty "tasks" array/],
  ['empty tasks', { tasks: [] }, /non-empty "tasks" array/],
  ['bad id', { tasks: [{ ...a, id: 'bad/id' }] }, /task #1: "id" must match/],
  ['duplicate id', { tasks: [a, a] }, /duplicate task id: a/],
  ['unknown agent', { tasks: [{ ...a, agent: 'other' }] }, /a: "agent" must be codex or agy/],
  ['unknown key', { tasks: [{ ...a, typo: true }] }, /a: unknown key "typo"/],
  ['unknown dependency', { tasks: [{ ...a, dependsOn: ['lost'] }] }, /a: unknown dependency "lost"/],
  ['invalid dependencies', { tasks: [{ ...a, dependsOn: 'b' }] }, /a: "dependsOn" must be an array/],
  ['cycle', { tasks: [{ ...a, dependsOn: ['b'] }, { ...b, dependsOn: ['a'] }] }, /dependency cycle among: a, b/],
  ['conflicting directories', { tasks: [{ ...a, worktree: true, workDir: '.' }] }, /either "worktree" or "workDir"/],
  ['parallel writers', { defaults: writers, tasks: [a, { ...b, workDir: 'sub/..' }] }, /b and a write to the same tree/],
  ['explicit worktree path', { defaults: writers, tasks: [
    { ...a, worktree: true }, { ...b, workDir: '.usta/wt/a' },
  ] }, /b and a write to the same tree/],
  ['unordered writers in different waves', { tasks: [
    { ...a, ...writers }, b, { id: 'c', agent: 'agy', ...writers, dependsOn: ['b'] },
  ] }, /c and a write to the same tree/],
  ...[0, 1.5, 17].map(maxParallel => ['maxParallel ' + maxParallel, { tasks: [a], maxParallel }, /maxParallel.*1\.\.16/]),
]) {
  test('fanout rejects ' + name + ' with exit 64', t => {
    const result = project(t).invoke(plan, 64);
    assert.match(result.stderr, reason);
    assert.equal(result.stdout, '');
  });
}

test('fanout accepts both parallelism bounds and rejects invalid overrides', async t => {
  const p = project(t);
  p.brief('a');
  for (const maxParallel of [1, 16]) assert.equal(validatePlan({ tasks: [a], maxParallel }).maxParallel, maxParallel);
  for (const args of [[], ['-1'], ['0'], ['1.5'], ['17'], ['many']]) {
    const result = p.invoke({ tasks: [a] }, 64, '--dry-run', '--max-parallel', ...args);
    assert.match(result.stderr, /--max-parallel.*1\.\.16/);
  }
  await assert.rejects(runPlan(validatePlan({ tasks: [a] }), { project: p.work, maxParallel: -1 }), PlanError);
});

test('fanout resolves absolute and relative writer paths against the plan project', t => {
  const p = project(t);
  const tasks = [a, { ...b, workDir: p.work }];
  const result = p.invoke({ defaults: writers, tasks }, 64);
  assert.match(result.stderr, /b and a write to the same tree/);
});

test('fanout checks every brief before starting any tasks', t => {
  const p = project(t);
  p.brief('a');
  const result = p.invoke({ tasks: [a, b] }, 64);
  assert.match(result.stderr, /missing brief: \.usta\/runs\/b\/task\.md/);
  assert.equal(p.started('a'), false);
});

test('fanout dry-run prints dependency waves and creates no worktrees or results', t => {
  const p = project(t);
  const tasks = [
    { id: 'last', agent: 'codex', dependsOn: ['review'] },
    { id: 'review', agent: 'agy', access: 'read', dependsOn: ['a', 'b'] },
    a, { ...b, worktree: true },
  ];
  for (const task of tasks) p.brief(task.id);
  const result = p.invoke({ tasks, defaults: writers }, 0, '--dry-run');
  assert.deepEqual(result.stdout.trimEnd().split(/\r?\n/), [
    'wave 1: a(codex,write)  b(agy,write,wt)',
    'wave 2: review(agy,read)',
    'wave 3: last(codex,write)',
  ]);
  assert.equal(result.stderr, '');
  assert.deepEqual(fs.readdirSync(p.dir).sort(), ['plan.json', 'runs']);
  for (const task of tasks) assert.equal(p.started(task.id), false);
});

test('fanout runs two at once, caps parallelism and waits for all DONE dependencies', t => {
  const p = project(t);
  p.init();
  p.brief('a', { waitFor: 'b' });
  p.brief('b', { waitFor: 'a' });
  p.brief('c');
  p.brief('review');
  const tasks = [
    { id: 'review', agent: 'agy', dependsOn: ['a', 'b', 'c'] },
    a, b, { id: 'c', agent: 'codex' },
  ];
  const results = p.execute({ maxParallel: 2, tasks }, 0);
  assert.deepEqual(results.map(r => [r.status, r.code]), [['DONE', 0], ['DONE', 0], ['DONE', 0], ['DONE', 0]]);
  const [first, second, third, review] = ['a', 'b', 'c', 'review'].map(p.timing);
  assert.ok(Math.max(first.start, second.start) < Math.min(first.end, second.end), 'a and b must overlap');
  assert.ok(third.start >= Math.min(first.end, second.end), 'c needs a free slot');
  assert.ok(review.start >= Math.max(first.end, second.end, third.end), 'review must wait for all inputs');
});

test('fanout creates the requested Git branch and runs the agent in its worktree', t => {
  const p = project(t);
  const git = p.init();
  const head = git('rev-parse', 'HEAD');
  fs.writeFileSync(path.join(p.work, 'tracked.txt'), 'uncommitted\n');
  p.brief('a');
  const [result] = p.execute({ tasks: [{ ...a, access: 'write', worktree: true }] }, 0);
  const tree = path.join(p.dir, 'wt', 'a');
  assert.equal(result.workDir, tree);
  assert.equal(fs.realpathSync(p.timing('a').cwd), fs.realpathSync(tree));
  assert.equal(git('-C', tree, 'branch', '--show-current').trim(), 'usta/a');
  assert.equal(git('-C', tree, 'rev-parse', 'HEAD'), head);
  assert.equal(fs.readFileSync(path.join(tree, 'tracked.txt'), 'utf8').trim(), 'original');
});

test('fanout skips tasks with a blocked dependency but completes independent work', t => {
  const p = project(t);
  p.init();
  p.brief('a', { status: 'BLOCKED' });
  p.brief('b');
  p.brief('c');
  const results = p.execute({ tasks: [a, { ...b, dependsOn: ['a'] }, { id: 'c', agent: 'codex' }] }, 2);
  assert.deepEqual(results.map(r => [r.status, r.code]), [['BLOCKED', 2], ['SKIPPED', 2], ['DONE', 0]]);
  assert.match(results[1].reason, /dependency.*\ba\b/);
  assert.equal(p.started('b'), false);
});

test('fanout quota stops only that agent and --max-parallel overrides the plan', t => {
  const p = project(t);
  p.init();
  p.brief('b', { status: 'BLOCKED', exit: 3 });
  p.brief('later');
  p.brief('a');
  const tasks = [b, { id: 'later', agent: 'agy' }, a];
  const [quota, skipped, other] = p.execute({ maxParallel: 3, tasks }, 3, '--max-parallel', '1');
  assert.equal(quota.code, 3);
  assert.match(quota.quota, /agy quota/);
  assert.equal(skipped.status, 'SKIPPED');
  assert.equal(skipped.code, 3);
  assert.match(skipped.reason, /agy.*quota/);
  assert.equal(p.started('later'), false);
  assert.equal(other.status, 'DONE');
  assert.equal(other.code, 0);
  assert.ok(p.timing('a').start >= p.timing('b').end);
});

test('fanout requires a successful exit even when the report says DONE', t => {
  const p = project(t);
  p.brief('a', { exit: 17 });
  p.brief('b');
  const [failed, skipped] = p.execute({ tasks: [a, { ...b, dependsOn: ['a'] }] }, 2);
  assert.equal(failed.code, 17);
  assert.equal(skipped.status, 'SKIPPED');
  assert.equal(p.started('b'), false);
});

test('fanout detects two paths to one writer directory', t => {
  const p = project(t);
  const alias = path.join(p.dir, 'alias');
  fs.symlinkSync(p.work, alias, 'junction');
  assert.throws(() => validatePlan({ defaults: writers, tasks: [a, { ...b, workDir: alias }] }, p.work), /same tree/);
});

test('fanout refuses ambiguous run directories and malformed defaults before launching', () => {
  for (const id of ['.', '..', 'a.', 'CON', 'aux.txt', 1]) {
    assert.throws(() => validatePlan({ tasks: [{ ...a, id }] }), PlanError);
  }
  for (const defaults of [{ access: 'typo' }, { noSandbox: 'false' }, { worktree: 1 }, { timeoutMin: 0 }, { foo: 1 }]) {
    assert.throws(() => validatePlan({ defaults, tasks: [a] }), PlanError);
  }
});

test('fanout never reuses a plain directory as a worktree', t => {
  const p = project(t);
  p.init();
  p.brief('a');
  fs.mkdirSync(path.join(p.dir, 'wt', 'a'), { recursive: true });
  const [result] = p.execute({ tasks: [{ ...a, worktree: true }] }, 2);
  assert.equal(result.status, 'FAILED');
  assert.equal(p.started('a'), false);
});

test('fanout reuses the correct project worktree and respects an empty command grant', t => {
  const p = project(t);
  const git = p.init();
  const tree = path.join(p.dir, 'wt', 'b');
  git('worktree', 'add', '-q', '-b', 'usta/b', tree);
  p.brief('b');
  const [result] = p.execute({ tasks: [{ ...b, worktree: true, access: 'write', allowCommands: '' }] }, 0);
  assert.equal(result.workDir, tree);
  const { permissions } = json(path.join(p.dir, 'runs', 'b', 'agy-settings.json'));
  assert.ok(!permissions.allow.some(value => value.startsWith('command(')));
});

test('fanout keeps plan order within waves with shared and repeated dependencies', () => {
  const tasks = [a, b, { ...a, id: 'c', dependsOn: ['b', 'b'] }, { ...a, id: 'd', dependsOn: ['a'] },
    { ...a, id: 'e', dependsOn: ['c', 'd'] }];
  assert.deepEqual(validatePlan({ tasks }).waves.map(w => w.map(t => t.id)), [['a', 'b'], ['c', 'd'], ['e']]);
});

test('partial output stops downstream work even if the worker exited cleanly', t => {
  const p = project(t);
  p.brief('a', { status: 'PARTIAL' });
  p.brief('b');
  const results = p.execute({ tasks: [a, { ...b, dependsOn: ['a'] }] }, 2);
  assert.equal(results[1].status, 'SKIPPED');
  assert.equal(p.started('b'), false);
});

test('token budget counts completed tasks before starting independent work', t => {
  const p = project(t);
  p.brief('a', { tokens: 35 });
  p.brief('second', { tokens: 65 });
  p.brief('b');
  const results = p.execute({ tokenBudget: 100, tasks: [a, { ...a, id: 'second' }, b] }, 2);
  assert.match(results[2].reason, /100\/100/);
  assert.equal(p.started('b'), false);
  assert.ok(p.timing('second').start >= p.timing('a').end);
});

test('missing usage pauses budgeted work and invalid token budgets fail before dispatch', t => {
  const p = project(t);
  for (const tokenBudget of [-1, '100', 1.1, 0, null]) assert.throws(() => validatePlan({ tokenBudget, tasks: [a] }), PlanError);
  p.brief('a');
  p.brief('b');
  const results = p.execute({ tokenBudget: 10, tasks: [a, b] }, 2);
  assert.match(results[1].reason, /usage unavailable/);
  assert.equal(p.started('b'), false);
});

test('local history counts independent verdicts once, isolates projects and ignores stale evidence', t => {
  const p = project(t);
  p.init();
  p.brief('a', { tokens: 120 });
  p.brief('b', { status: 'PARTIAL' });
  p.execute({ tasks: [a, b] }, 2);
  assert.deepEqual(history(p.work, 'review'), []);
  const cli = (...args) => spawnSync(process.execPath, [fanout, ...args], { cwd: p.work, encoding: 'utf8' });
  const result = cli('--record', 'a', 'review', 'pass');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(cli('--record', 'a', 'review', 'pass').status, 64);
  assert.throws(() => record(p.work, '../bad', 'review', 'pass'), PlanError);
  assert.throws(() => record(p.work, 'b', 'review', 'pass'), PlanError);
  record(p.work, 'b', 'review', 'fail');
  const rows = JSON.parse(cli('--history', 'review').stdout);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.find(r => r.agent === 'codex'), {
    agent: 'codex', model: null, access: 'read', passed: 1, runs: 1, measured: 1, meanTokens: 120,
  });
  assert.equal(rows.find(r => r.agent === 'agy').passed, 0);
  assert.deepEqual(history(p.work, 'ui'), []);
  assert.deepEqual(history(project(t).work, 'review'), []);
  assert.deepEqual(history(p.work, 'review', Date.now() + 31 * 86400000), []);
  fs.writeFileSync(path.join(p.dir, 'feedback', 'bad.json'), '{');
  const file = path.join(p.dir, 'runs', 'a', 'meta.json');
  fs.writeFileSync(file, JSON.stringify({ ...json(file), when: '2026-01-01T00:00:00Z' }));
  assert.equal(history(p.work, 'review').length, 1);
});

const build = { ...a, access: 'write', worktree: true, outputs: ['api example.txt'] };
const inspect = { ...b, from: 'a' };

test('review runs in the exact producer tree and sees its validated file, even in reverse plan order', t => {
  const p = project(t);
  p.init();
  p.brief('a', { files: { 'api example.txt': 'v1' } });
  p.brief('b', { expectFile: ['api example.txt', 'v1'] });
  const [review, source] = p.execute({ tasks: [inspect, build] }, 0);
  assert.equal(review.status, 'DONE');
  assert.equal(source.workDir, review.workDir);
  assert.equal(p.timing('a').cwd, p.timing('b').cwd);
  assert.ok(p.timing('b').start >= p.timing('a').end);
  assert.equal(source.delivery.files.length, 1);
  assert.equal(source.delivery.files[0].name, 'api example.txt');
  assert.match(source.delivery.files[0].digest, /^[a-f0-9]{64}$/);
});

for (const [name, files, expected] of [
  ['missing output', {}, /missing/i],
  ['extra edit', { 'api example.txt': 'v1', 'tracked.txt': 'bad' }, /undeclared/i],
  ['empty output', { 'api example.txt': '' }, /empty/i],
]) {
  test('delivery blocks ' + name + ' despite a DONE report', t => {
    const p = project(t);
    p.init();
    p.brief('a', { files });
    p.brief('b');
    const [source, next] = p.execute({ tasks: [build, inspect] }, 2);
    assert.equal(source.status, 'FAILED');
    assert.match(source.error, expected);
    assert.equal(next.status, 'SKIPPED');
    assert.equal(p.started('b'), false);
    assert.throws(() => record(p.work, 'a', 'implementation', 'pass'), PlanError);
    assert.equal(fs.readFileSync(path.join(p.work, 'tracked.txt'), 'utf8').trim(), 'original');
  });
}

test('review cannot silently change its input', t => {
  const p = project(t);
  p.init();
  p.brief('a', { files: { 'api example.txt': 'v1' } });
  p.brief('b', { files: { 'api example.txt': 'v2' } });
  const [, review] = p.execute({ tasks: [build, inspect] }, 2);
  assert.equal(review.status, 'FAILED');
  assert.match(review.error, /changed/i);
});

test('reject unsafe or ambiguous output and review declarations before dispatch', () => {
  for (const outputs of [[], ['../x'], ['a/../../x'], ['/file'], ['a\\b'], ['a//b'], ['C:foo'], ['.git/config'], ['.usta/a'], ['a', 'a'], [false]]) {
    assert.throws(() => validatePlan({ tasks: [{ ...build, outputs }] }), PlanError);
  }
  for (const bad of [{ ...inspect, access: 'write' }, { ...inspect, workDir: '.' }, { ...inspect, from: 'other' },
    { ...inspect, agent: 'codex' }, { ...inspect, worktree: true }]) {
    assert.throws(() => validatePlan({ tasks: [build, bad] }), PlanError);
  }
  assert.throws(() => validatePlan({ tasks: [a, inspect] }), PlanError);
  assert.throws(() => validatePlan({ tasks: [{ ...build, worktree: false }] }), PlanError);
});

test('reuse accepts only an explicitly named intact delivery, charges no previous tokens and runs a new reviewer', t => {
  const p = project(t);
  p.init();
  p.brief('a', { files: { 'api example.txt': 'v1' }, tokens: 400 });
  p.invoke({ tasks: [build] }, 0);
  const timing = p.timing('a');
  p.brief('b', { expectFile: ['api example.txt', 'v1'] });
  const plan = { tokenBudget: 10, tasks: [build, inspect] };
  const out = JSON.parse(p.invoke(plan, 0, '--reuse', 'a', '--json').stdout);
  assert.equal(out.results[0].reused, true);
  assert.equal(out.results[1].status, 'DONE');
  assert.deepEqual(p.timing('a'), timing);
  assert.equal(out.budget.reported, 0);
  assert.ok(p.started('b'));
});

test('reuse refuses stale evidence before any task starts', t => {
  const p = project(t);
  const git = p.init();
  const data = { files: { 'api example.txt': 'v1' } };
  p.brief('a', data);
  p.brief('b');
  const plan = { tasks: [inspect, build] };
  p.invoke({ tasks: [build] }, 0);
  const refuse = (reason, value = plan) => {
    const result = p.invoke(value, 64, '--reuse', 'a');
    assert.match(result.stderr, reason);
    assert.equal(p.started('b'), false);
  };
  refuse(/task or brief/, { tasks: [inspect, { ...build, model: 'other' }] });
  p.brief('a', { changed: true });
  refuse(/task or brief/);
  p.brief('a', data);
  const file = path.join(p.dir, 'wt', 'a', 'api example.txt');
  fs.writeFileSync(file, 'v2');
  refuse(/changed/);
  fs.writeFileSync(file, 'v1');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-qm', 'new base');
  refuse(/HEAD/);
});

test('reuse never silently starts a missing or unverified worker', t => {
  const p = project(t);
  p.init();
  p.brief('a');
  for (const flags of [['--reuse'], ['--reuse', 'unknown'], ['--reuse', 'a'], ['--reuse', 'a,a']]) {
    p.invoke({ tasks: [build] }, 64, ...flags);
    assert.equal(p.started('a'), false);
  }
});

test('typos in budget or dry-run never turn a preview into paid execution', t => {
  const p = project(t);
  p.brief('a');
  for (const argv of [['--dryrun'], ['--reusee', 'a'], ['--dry-run', '--dry-run'], ['--max-parallel', '2', '--max-parallel', '1'],
    ['--reuse', '--json'], ['--plan', 'another.json'], ['--json', 'extra']]) {
    p.invoke({ tasks: [a] }, 64, ...argv);
    assert.equal(p.started('a'), false);
  }
  p.invoke({ tasks: [a], tokenBuget: 20 }, 64);
  assert.equal(p.started('a'), false);
});

test('a locked run prevents the rest of a new plan from starting', t => {
  const p = project(t);
  p.brief('a');
  p.brief('b');
  fs.writeFileSync(path.join(p.dir, 'runs', 'b', 'running.json'), '{"pid":123}');
  const result = p.invoke({ tasks: [a, b] }, 64);
  assert.match(result.stderr, /active or interrupted/);
  assert.equal(p.started('a'), false);
});

test('a reserved worktree cannot have a second writer through a nested path or alias', t => {
  const p = project(t);
  const tree = path.join(p.dir, 'wt', 'a');
  const alias = path.join(p.dir, 'alias');
  fs.mkdirSync(tree, { recursive: true });
  fs.symlinkSync(tree, alias, 'junction');
  for (const workDir of [tree, path.join(tree, 'nested'), alias, path.join(alias, 'new')]) {
    assert.throws(() => validatePlan({ tasks: [build, { ...b, ...writers, workDir, dependsOn: ['a'] }] }, p.work), /reserved/);
  }
});

test('a stale completed delivery never gets silently regenerated in a new plan', t => {
  const p = project(t);
  p.init();
  p.brief('a', { files: { 'api example.txt': 'v1' } });
  p.brief('b');
  p.invoke({ tasks: [build] }, 0);
  const r = p.invoke({ tasks: [b, build] }, 64);
  assert.match(r.stderr, /prior delivery/);
  assert.equal(p.started('b'), false);
});

test('producer cannot start from an older checkout even when its worktree is clean', t => {
  const p = project(t);
  const git = p.init();
  p.brief('a', { files: { 'api example.txt': 'v1' } });
  git('worktree', 'add', '-q', '-b', 'usta/a', path.join(p.dir, 'wt', 'a'));
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-qm', 'new revision');
  const [result] = p.execute({ tasks: [build] }, 2);
  assert.match(result.error, /HEAD/);
  assert.equal(p.started('a'), false);
});

test('reuse refuses a different staged version hiding behind the expected working file', t => {
  const p = project(t);
  const git = p.init();
  p.brief('a', { files: { 'api example.txt': 'approved' } });
  p.invoke({ tasks: [build] }, 0);
  const root = path.join(p.dir, 'wt', 'a');
  const file = path.join(root, 'api example.txt');
  fs.writeFileSync(file, 'staged alternative');
  git('-C', root, 'add', 'api example.txt');
  fs.writeFileSync(file, 'approved');
  assert.match(p.invoke({ tasks: [build] }, 64, '--reuse', 'a').stderr, /staged/);
});

test('reuse rejects an output replaced with a link', { skip: process.platform === 'win32' }, t => {
  const p = project(t);
  p.init();
  p.brief('a', { files: { 'api example.txt': 'approved' } });
  p.invoke({ tasks: [build] }, 0);
  const file = path.join(p.dir, 'wt', 'a', 'api example.txt');
  const moved = path.join(p.dir, 'unrelated.txt');
  fs.renameSync(file, moved);
  fs.symlinkSync(moved, file);
  assert.match(p.invoke({ tasks: [build] }, 64, '--reuse', 'a').stderr, /symlink/);
});
