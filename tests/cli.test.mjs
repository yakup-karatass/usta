import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { READ_ALLOW, STATUS_RULE, VERSION } from '../skills/usta/scripts/delegate.mjs';
import { initRepo, local, sandbox } from './helpers.mjs';

const delegate = local('../skills/usta/scripts/delegate.mjs');
const agy = local('./fixtures/agy.mjs');
const done = 'STATUS: DONE\nAll checks passed.';
const previousLog = '- earlier run\n';
const read = file => fs.readFileSync(file, 'utf8');
const json = file => JSON.parse(read(file));

function project(t) {
  const { root, env } = sandbox(t);
  const work = path.join(root, 'work tree');
  const run = path.join(work, '.usta', 'runs', '01-test');
  const artifact = file => path.join(run, file);
  const log = path.join(work, '.usta', 'log.md');
  const argv = path.join(root, 'argv.json');

  Object.assign(env, { FAKE_ARGV: argv, FAKE_REPORT: done });
  fs.mkdirSync(work);
  initRepo(work, env);

  fs.mkdirSync(run, { recursive: true });
  fs.writeFileSync(artifact('task.md'), 'Work only in the test project.\n');
  fs.writeFileSync(log, previousLog);

  function invoke(agent, flags = [], fake = {}, nodeArgs = []) {
    // Only the caller's cwd resolves this relative path to the brief.
    const args = [delegate, '--agent', agent, '--work-dir', work, '--run-dir', path.relative(root, run), ...flags];
    return spawnSync(process.execPath, [...nodeArgs, ...args], {
      cwd: root, encoding: 'utf8', env: { ...env, ...fake }, timeout: 8_000, windowsHide: true,
    });
  }

  function check(result, {
    agent = 'codex', access = 'read', model = null, effort = null,
    status = 'DONE', code = 0, exit = 0, timedOut = false, quota = null,
    report = done, changes = [], gitChecked = true, asJson = false,
    sessionId = null, resumed = null, recovered = null,
  } = {}) {
    assert.ifError(result.error);
    assert.equal(result.status, code, result.stderr + result.stdout);
    assert.equal(result.stderr, '');
    const text = read(artifact('report.md'));
    if (report instanceof RegExp) assert.match(text, report);
    else assert.equal(text, report);
    const meta = json(artifact('meta.json'));
    assert.equal(new Date(meta.when).toISOString(), meta.when);
    assert.ok(Number.isFinite(meta.minutes) && meta.minutes >= 0);
    if (quota) assert.match(meta.quota, quota);
    if (timedOut) assert.notEqual(meta.exit, 0);
    assert.deepEqual(meta, {
      agent, access, model, effort, version: VERSION, platform: process.platform,
      status, code, exit: timedOut ? meta.exit : exit, timedOut, quota: quota ? meta.quota : null,
      gitChecked, changed: changes.length, when: meta.when, minutes: meta.minutes, sessionId, resumed,
      ...(recovered ? { recovered } : {}),
    });
    const statusLine = status === 'UNKNOWN' ? 'STATUS: (not stated)' : text.split('\n')[0];
    const summary = result.stdout.trimEnd();
    if (asJson) {
      const { changedList, runDir, statusLine: line, stderrTail, ...fields } = JSON.parse(summary);
      assert.deepEqual(fields, meta);
      assert.equal(runDir, run);
      assert.equal(line, statusLine);
      assert.deepEqual(changedList, changes);
      assert.deepEqual(stderrTail, read(artifact('stderr.log')).trim().split(/\r?\n/).slice(-5));
    } else {
      const lines = summary.split(/\r?\n/);
      assert.ok(lines[0].startsWith(`[${agent}] code=${code} exit=${meta.exit} timedOut=${timedOut} `), summary);
      assert.equal(lines[1], statusLine);
      assert.deepEqual(lines.filter(line => line.startsWith('resume:')), code && sessionId
        ? [`resume: add --resume ${sessionId} [--message "<what to do next>"] to continue this session`] : []);
      assert.ok(lines.includes(`changed entries: ${changes.length}`));
      for (const entry of changes) assert.ok(lines.includes('  ' + entry));
      if (quota) assert.ok(lines.includes(`QUOTA/AUTH: ${meta.quota} Stop using this agent for the session; tell the user.`));
      assert.equal(lines.some(line => line.startsWith('WARNING: no git snapshot')), !gitChecked);
      assert.equal(lines.at(-1), 'run dir: ' + run);
    }

    if (gitChecked) {
      const diff = read(artifact('diff-stat.txt'));
      assert.ok(diff.endsWith('\n--- new/changed vs. before run ---\n' + changes.join('\n') + '\n'), diff);
      for (const entry of changes) assert.ok(read(artifact('git-after.txt')).split('\n').includes(entry));
    } else {
      for (const name of ['git-before.txt', 'git-after.txt', 'diff-stat.txt']) {
        assert.equal(fs.existsSync(artifact(name)), false, name);
      }
    }
    const label = `${agent} ${model || 'default'}/${effort || 'default'} ${access}`;
    assert.equal(read(log), previousLog +
      `- ${meta.when} | 01-test | ${label} | ${status} | exit ${code} | ${meta.minutes} min | ${changes.length} changed\n`);
    return json(argv);
  }

  return { root, work, run, argv, artifact, invoke, check };
}

test('Codex defaults to read-only and resolves a relative run directory from the caller', t => {
  const p = project(t);
  const args = p.check(p.invoke('codex'));
  assert.deepEqual(args.slice(0, -1), [
    'exec', '--skip-git-repo-check', '--sandbox', 'read-only', '-c', 'approval_policy=never',
    '-o', p.artifact('report.md'),
  ]);
  assert.ok(args.at(-1).includes(p.artifact('task.md')));
  if (process.platform === 'win32') assert.match(args.at(-1), /npm\.cmd/);
  assert.equal(read(p.artifact('stdout.log')), done + '\n');
  assert.equal(read(p.artifact('stderr.log')), '');
  assert.equal(fs.existsSync(p.artifact('agy-settings.json')), false);
});

test('Codex write forwards model and effort and scopes JSON changes to this run', t => {
  const p = project(t);
  fs.writeFileSync(path.join(p.work, 'existing.txt'), 'local edits\n');
  fs.writeFileSync(path.join(p.work, 'untracked.txt'), 'untracked\n');
  const result = p.invoke('codex', [
    '--access', 'write', '--model', 'test-model', '--effort', 'xhigh', '--json',
  ], { FAKE_FILE: 'tracked.txt' });
  const args = p.check(result, {
    access: 'write', model: 'test-model', effort: 'xhigh', changes: [' M tracked.txt'], asJson: true,
  });
  assert.deepEqual(args.slice(0, -1), [
    'exec', '--skip-git-repo-check', '--sandbox', 'workspace-write', '-c', 'approval_policy=never', '-m', 'test-model',
    '-c', 'model_reasoning_effort=xhigh', '-o', p.artifact('report.md'),
  ]);
  assert.equal(read(p.artifact('git-before.txt')), ' M existing.txt\n?? untracked.txt\n');
  assert.match(read(p.artifact('diff-stat.txt')), /tracked\.txt\s+\|/);
  assert.doesNotMatch(result.stdout, /existing\.txt|untracked\.txt/);
});

test('summary lists newly created files and excludes unrelated local work', t => {
  const p = project(t);
  fs.writeFileSync(path.join(p.work, 'existing.txt'), 'unrelated edit\n');
  const result = p.invoke('codex', ['--access', 'write'], { FAKE_FILE: 'new.txt' });
  p.check(result, { access: 'write', changes: ['?? new.txt'] });
  assert.doesNotMatch(result.stdout, /existing\.txt/);
});

test('the diff stat excludes unrelated edits from before the run', t => {
  const p = project(t);
  fs.writeFileSync(path.join(p.work, 'existing.txt'), 'unrelated edit\n');
  const result = p.invoke('codex', ['--access', 'write'], { FAKE_FILE: 'tracked.txt' });
  p.check(result, { access: 'write', changes: [' M tracked.txt'] });
  assert.doesNotMatch(read(p.artifact('diff-stat.txt')), /existing\.txt/);
});

test('an agent edit to an already modified file still counts as a change', t => {
  const p = project(t);
  fs.writeFileSync(path.join(p.work, 'tracked.txt'), 'first edit\n');
  const result = p.invoke('codex', ['--access', 'write'], { FAKE_FILE: 'tracked.txt' });
  assert.equal(read(path.join(p.work, 'tracked.txt')), 'edited by the agent\n');
  p.check(result, { access: 'write', changes: [' M tracked.txt'] });
});

test('rewriting identical dirty content leaves the entire diff stat empty', t => {
  const p = project(t);
  const file = path.join(p.work, 'tracked.txt');
  fs.writeFileSync(file, 'edited by the agent\n');
  fs.utimesSync(file, 1000, 1000);
  const result = p.invoke('codex', ['--access', 'write'], { FAKE_FILE: 'tracked.txt' });
  p.check(result, { access: 'write' });
  assert.doesNotMatch(read(p.artifact('diff-stat.txt')), /tracked\.txt/);
});

test('an edit inside an untracked directory is scoped to the changed file', t => {
  const p = project(t);
  fs.mkdirSync(path.join(p.work, 'notes'));
  fs.writeFileSync(path.join(p.work, 'notes', 'other.txt'), 'unrelated\n');
  fs.writeFileSync(path.join(p.work, 'notes', 'one file.txt'), 'edited by the owner\n');
  const result = p.invoke('codex', ['--access', 'write'], { FAKE_FILE: 'notes/one file.txt' });
  p.check(result, { access: 'write', changes: ['?? "notes/one file.txt"'] });
  assert.doesNotMatch(read(p.artifact('diff-stat.txt')), /other\.txt/);
});

test('Codex resumes with sandbox config, forwards the message and suggests the new session on failure', t => {
  const p = project(t);
  const resumed = '12345678-1234-1234-1234-123456789abc';
  const sessionId = 'abcdefff-1234-1234-1234-123456789abc';
  const message = 'Continue with the tests.';
  const result = p.invoke('codex', ['--access', 'write', '--resume', resumed, '--message', message],
    { FAKE_STDERR: `session id: ${sessionId}\n`, FAKE_EXIT: '7' });
  const args = p.check(result, { access: 'write', exit: 7, code: 7, sessionId, resumed });
  assert.deepEqual(args, [
    'exec', 'resume', '--skip-git-repo-check', '-c', 'sandbox_mode=workspace-write',
    '-c', 'approval_policy=never', '-o', p.artifact('report.md'), resumed, `${message} ${STATUS_RULE}`,
  ]);
});

test('agy resumes without a custom message and can opt out of the write sandbox', t => {
  const p = project(t);
  const result = p.invoke('agy', ['--access', 'write', '--no-sandbox', '--resume', 'previous'], {
    FAKE_ENVELOPE: JSON.stringify({ conversation_id: 'current', response: done }),
  });
  const args = p.check(result, { agent: 'agy', access: 'write', resumed: 'previous', sessionId: 'current' });
  assert.match(args[1], /^Continue the task/);
  assert.ok(args[1].includes(p.artifact('task.md')));
  assert.deepEqual(args.slice(2), [
    '--mode', 'accept-edits', '--output-format', 'json', '--settings', p.artifact('agy-settings.json'),
    '--conversation', 'previous',
  ]);
});

for (const [access, mode] of [['read', 'plan'], ['write', 'accept-edits']]) {
  test(`agy ${mode} grants both directories and limits commands to write mode`, t => {
    const p = project(t);
    const regex = '^npm (test|run lint)$';
    const result = p.invoke('agy', [
      '--access', access, '--model', 'model-a', '--effort', 'high', '--allow-commands', regex,
      '--allow-urls', 'a.com, b.com',
    ]);
    const args = p.check(result, { agent: 'agy', access, model: 'model-a', effort: 'high' });
    const settings = p.artifact('agy-settings.json');
    assert.equal(args[0], '-p');
    assert.ok(args[1].includes(p.artifact('task.md')));
    if (process.platform === 'win32') assert.match(args[1], /npm\.cmd/);
    assert.deepEqual(args.slice(2), [
      '--mode', mode, '--output-format', 'json', '--settings', settings,
      ...(access === 'write' ? ['--sandbox'] : []),
      '--model', 'model-a', '--effort', 'high',
    ]);
    const allow = [`read_file(${p.work})`, `read_file(${p.run})`];
    if (access === 'write') {
      allow.push(`command(regex:${regex})`);
      assert.ok(args[1].includes(regex));
    } else {
      allow.push(`command(regex:${READ_ALLOW})`);
      assert.match(args[1], /any other shell command ends your turn/);
      assert.ok(!args[1].includes(regex));
    }
    allow.push('read_url(a.com)', 'read_url(b.com)');
    assert.deepEqual(json(settings), { permissions: { allow } });
    assert.deepEqual(json(p.artifact('stdout.log')), { response: done });
  });
}

test('agy empty response without a session names denied actions and reports BLOCKED', t => {
  const p = project(t);
  const envelope = { response: '', denied_actions: [
    { display_name: 'Read config', action: 'read_file' }, { action: 'run_command' },
  ] };
  const result = p.invoke('agy', [], { FAKE_ENVELOPE: JSON.stringify(envelope) });
  p.check(result, {
    agent: 'agy', status: 'BLOCKED', code: 2,
    report: /^STATUS: BLOCKED\n.*empty answer.*Denied actions: Read config, run_command\./,
  });
  assert.deepEqual(json(p.artifact('stdout.log')), envelope);
});

const denial = { conversation_id: 'chat-42', response: '', denied_actions: [{ action: 'command', display_name: 'Bash' }] };
const turnsOf = p => json(p.argv + '.turns');

for (const [name, response] of [['empty', ''], ['narrated', 'I will start by checking git status.']]) {
  test(`agy continues the same session after a denied tool ended an ${name} turn`, t => {
    const p = project(t);
    const first = { ...denial, response };
    const result = p.invoke('agy', ['--model', 'model-a'], {
      FAKE_ENVELOPES: JSON.stringify([first, { conversation_id: 'chat-42', response: done }]),
    });
    p.check(result, { agent: 'agy', model: 'model-a', sessionId: 'chat-42', recovered: { turns: 1, denied: ['Bash'] } });
    const turns = turnsOf(p);
    assert.equal(turns.length, 2);
    assert.equal(turns[1][turns[1].indexOf('--conversation') + 1], 'chat-42');
    assert.match(turns[1][1], /Bash/);
    // Recovery never widens permissions.
    const fixed = args => args.slice(2, 8);
    assert.deepEqual(fixed(turns[1]), fixed(turns[0]));
    assert.deepEqual(json(p.artifact('stdout.denied-1.log')), first);
    assert.match(result.stdout, /recovered/);
  });
}

test('agy recovery stops after two extra turns and reports BLOCKED', t => {
  const p = project(t);
  const result = p.invoke('agy', [], { FAKE_ENVELOPES: JSON.stringify([denial, denial, denial, { response: done }]) });
  p.check(result, {
    agent: 'agy', status: 'BLOCKED', code: 2, sessionId: 'chat-42', recovered: { turns: 2, denied: ['Bash'] },
    report: /^STATUS: BLOCKED\n.*Denied actions: Bash\./,
  });
  assert.equal(turnsOf(p).length, 3);
});

test('agy does not spend another turn when a denied tool still led to a report', t => {
  const p = project(t);
  const result = p.invoke('agy', [], { FAKE_ENVELOPES: JSON.stringify([{ ...denial, response: done }]) });
  p.check(result, { agent: 'agy', sessionId: 'chat-42' });
  assert.equal(turnsOf(p).length, 1);
});

test('agy structured errors become a BLOCKED report', t => {
  const p = project(t);
  const error = { message: 'Model unavailable', code: 400 };
  const result = p.invoke('agy', [], { FAKE_ENVELOPE: JSON.stringify({ error }) });
  p.check(result, {
    agent: 'agy', status: 'BLOCKED', code: 2, report: 'STATUS: BLOCKED\nAGY ERROR: ' + JSON.stringify(error),
  });
});

const missingReport = /^STATUS: BLOCKED\nNo final report produced/;

test('missing Codex output cannot reuse a stale report', t => {
  const p = project(t);
  fs.writeFileSync(p.artifact('report.md'), done);
  const result = p.invoke('codex', [], { FAKE_REPORT: undefined });
  p.check(result, { code: 2, status: 'BLOCKED', report: missingReport });
});

for (const [report, status, code] of [
  ['**STATUS:** PARTIAL\nOne item left.', 'PARTIAL', 0],
  ['STATUS: BLOCKED\nNeed input.', 'BLOCKED', 2],
  ['No status was supplied.', 'UNKNOWN', 2],
]) {
  test(`Codex ${status} report gives exit ${code}`, t => {
    const p = project(t);
    const result = p.invoke('codex', [], { FAKE_REPORT: report });
    p.check(result, { report, status, code });
  });
}

test('nonzero exit takes precedence over missing report and shows only the stderr tail', t => {
  const p = project(t);
  const stderr = 'first\nsecond\nthird\nfourth\nfifth\nsixth\n';
  const result = p.invoke('codex', [], { FAKE_EXIT: '17', FAKE_STDERR: stderr, FAKE_REPORT: undefined });
  p.check(result, { exit: 17, code: 17, status: 'BLOCKED', report: missingReport });
  assert.equal(read(p.artifact('stderr.log')), stderr);
  assert.doesNotMatch(result.stdout, /first/);
  assert.match(result.stdout, /--- stderr \(last 5 lines\) ---\nsecond\nthird\nfourth\nfifth\nsixth\n/);
});

test('agy exit 3 reports quota exhaustion even with a response', t => {
  const p = project(t);
  const result = p.invoke('agy', [], { FAKE_EXIT: '3' });
  p.check(result, { agent: 'agy', exit: 3, code: 3, quota: /agy quota exhausted/ });
});

test('Codex usage limit on stderr overrides the original exit and missing report', t => {
  const p = project(t);
  const result = p.invoke('codex', [], {
    FAKE_EXIT: '1', FAKE_STDERR: 'usage limit reached\n', FAKE_REPORT: undefined,
  });
  p.check(result, { exit: 1, code: 3, quota: /codex usage limit/, status: 'BLOCKED', report: missingReport });
  assert.equal(read(p.artifact('stderr.log')), 'usage limit reached\n');
});

test('non-Git work directory warns about unchecked scope and still records the run', t => {
  const p = project(t);
  fs.renameSync(path.join(p.work, '.git'), path.join(p.root, 'detached-git-dir'));
  const result = p.invoke('codex');
  p.check(result, { gitChecked: false });
  assert.match(result.stdout, /^WARNING: .*scope was NOT checked/m);
});

function snapshot(dir) {
  return Object.fromEntries(fs.readdirSync(dir, { withFileTypes: true }).map(entry => {
    const file = path.join(dir, entry.name);
    return [entry.name, entry.isDirectory() ? snapshot(file) : fs.readFileSync(file)];
  }));
}

test('dry-run prints the agy launch plan without invoking it or changing any files', t => {
  const p = project(t);
  const before = snapshot(p.root);
  const result = p.invoke('agy', ['--dry-run'], { FAKE_FILE: 'unexpected.txt' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  const plan = JSON.parse(result.stdout);
  assert.equal(plan.dryRun, true);
  assert.equal(plan.cmd, process.execPath);
  assert.equal(plan.args[0], agy);
  assert.ok(plan.args.includes(p.artifact('agy-settings.json')));
  assert.deepEqual(plan.settings.permissions.allow, [`read_file(${p.work})`, `read_file(${p.run})`, `command(regex:${READ_ALLOW})`]);
  assert.deepEqual(snapshot(p.root), before);
});

for (const [flags, reason] of [
  [['--access', 'invalid'], /--access must be read or write/],
  [['--message', 'continue'], /--message needs --resume/],
  [['--timeout-min', 'Infinity'], /--timeout-min/],
  [['--timeout-min', '1441'], /--timeout-min/],
  [['--run-dir', 'no-such-run'], /brief not found/],
]) {
  test(`usage error ${flags.join(' ')} exits 64 before invoking an agent`, t => {
    const p = project(t);
    const before = snapshot(p.root);
    const result = p.invoke('codex', flags);
    assert.equal(result.status, 64);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, reason);
    assert.match(result.stderr, /usage: node delegate\.mjs/);
    assert.deepEqual(snapshot(p.root), before);
  });
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    // On Linux a killed orphan can remain a zombie until PID 1 reaps it.
    if (process.platform === 'linux' && /^State:\s+Z/m.test(read(`/proc/${pid}/status`))) return false;
    return true;
  } catch (error) {
    if (error.code === 'ESRCH' || error.code === 'ENOENT') return false;
    throw error;
  }
}

test('timeout takes priority over a late exit and writes exit 124 to the run artifacts', t => {
  const p = project(t);
  const result = p.invoke('codex', ['--timeout-min', '0.02'], { FAKE_DELAY: '2000', FAKE_EXIT: '9' });
  p.check(result, { code: 124, timedOut: true, status: 'BLOCKED', report: missingReport });
});

test('the timeout watchdog returns within five seconds even without an agent exit event', t => {
  const p = project(t);
  const started = performance.now();
  const result = p.invoke('codex', ['--timeout-min', '0.02'], { FAKE_DELAY: '10000' },
    ['--require', local('./fixtures/drop-exit.cjs')]);
  const elapsed = performance.now() - started;
  p.check(result, { code: 124, timedOut: true, status: 'BLOCKED', report: missingReport });
  assert.equal(json(p.artifact('meta.json')).exit, 124);
  assert.ok(elapsed < 1200 + 5000, `delegate took ${elapsed} ms`);
});

// Probe a disposable process because Windows can clean up the entire job when
// our outer watchdog stops delegate, even when delegate itself failed to do so.
function windowsDeniesTaskkill() {
  if (process.platform !== 'win32') return false;
  const probe = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 5000)'], {
    stdio: 'ignore', windowsHide: true,
  });
  try {
    const result = spawnSync('taskkill', ['/T', '/F', '/PID', String(probe.pid)], {
      encoding: 'utf8', windowsHide: true, timeout: 3000,
    });
    return result.status === 1 && /access (is )?denied/i.test(result.stderr);
  } finally {
    probe.kill();
  }
}

const treeDenied = windowsDeniesTaskkill();
test(treeDenied
  ? 'when taskkill /T is denied, timeout kills the agent and exits 124 within five seconds'
  : 'timeout kills both the agent and its child and exits 124 within five seconds', async t => {
  const p = project(t);
  const prefix = path.join(p.root, 'pid');
  const pidFiles = [prefix + '.parent', prefix + '.child'];
  try {
    const started = performance.now();
    const result = p.invoke('codex', ['--timeout-min', '0.02'], { FAKE_SLEEP: prefix });
    const elapsed = performance.now() - started;
    const pids = pidFiles.map(file => Number(read(file)));
    assert.ok(pids.every(pid => Number.isInteger(pid) && pid > 0));
    assert.notEqual(pids[0], pids[1]);
    p.check(result, { code: 124, timedOut: true, status: 'BLOCKED', report: missingReport });
    assert.ok(elapsed < 1200 + 5000, `delegate took ${elapsed} ms`);
    // child.kill() can only terminate the direct agent when tree termination is unavailable.
    const expectedDead = treeDenied ? [pids[0]] : pids;
    for (let i = 0; i < 40 && expectedDead.some(alive); i++) await delay(50);
    assert.deepEqual(expectedDead.filter(alive), [], 'surviving fixture PIDs');
  } finally {
    // A failed regression test must not leave the sleeper running.
    for (const file of pidFiles) {
      if (!fs.existsSync(file)) continue;
      const pid = Number(read(file));
      if (Number.isInteger(pid) && pid > 0 && alive(pid)) process.kill(pid, 'SIGKILL');
    }
  }
});

test('an active or interrupted run cannot be overwritten by a second invocation', t => {
  const p = project(t);
  const marker = p.artifact('running.json');
  fs.writeFileSync(marker, '{"pid": 1234}');
  fs.writeFileSync(p.artifact('report.md'), 'previous attempt');
  const r = p.invoke('codex');
  assert.equal(r.status, 64);
  assert.match(r.stderr, /already started/);
  assert.equal(read(marker), '{"pid": 1234}');
  assert.equal(read(p.artifact('report.md')), 'previous attempt');
  assert.equal(fs.existsSync(p.artifact('stdout.log')), false);
  assert.equal(p.invoke('codex', ['--dry-run']).status, 0);
});

test('normal and failed attempts release their own run marker', t => {
  const p = project(t);
  for (const code of [0, 7]) {
    assert.equal(p.invoke('codex', [], { FAKE_EXIT: String(code) }).status, code);
    assert.equal(fs.existsSync(p.artifact('running.json')), false);
  }
});
