import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  buildArgs, DEFAULT_ALLOW, detectQuota, normaliseAgy, parseArgs,
  resolveAgent, summarise, UsageError,
} from '../skills/usta/scripts/delegate.mjs';

const required = ['--agent', 'codex', '--run-dir', '.usta/runs/test'];

test('parseArgs defaults to a read-only run in the current directory', () => {
  assert.deepEqual(parseArgs(required), {
    agent: 'codex', runDir: '.usta/runs/test', workDir: process.cwd(),
    access: 'read', timeoutMin: 30, allowCommands: DEFAULT_ALLOW, model: '', effort: '',
  });
  for (const effort of ['low', 'medium', 'high', 'xhigh', 'max', 'ultra']) {
    const opts = parseArgs([...required, '--effort', effort, '--timeout-min', '0.02', '--json', '--dry-run']);
    assert.equal(opts.effort, effort);
    assert.equal(opts.timeoutMin, 0.02);
    assert.equal(opts.json, true);
    assert.equal(opts.dryRun, true);
  }
  assert.ok(parseArgs(['-h']).help);
  assert.ok(parseArgs(['--help']).help);
  assert.ok(parseArgs(['--version']).version);
});

test('parseArgs distinguishes usage errors from runtime errors', () => {
  for (const [args, reason] of [
    [[], /--agent/],
    [['--agent', 'agy'], /--run-dir/],
    [[...required, '--agent', 'other'], /--agent/],
    [[...required, '--access', 'auto'], /--access/],
    [[...required, '--effort', 'fast'], /--effort/],
    [[...required, '--timeout-min', 'zero'], /positive number/],
    [[...required, '--timeout-min', '0'], /positive number/],
    [[...required, '--timeout-min', '-1'], /positive number/],
    [[...required, '--model'], /needs a value/],
    [[...required, '--unknown'], /unknown argument/],
  ]) {
    assert.throws(() => parseArgs(args), { constructor: UsageError, message: reason }, args.join(' '));
  }
});

test('timeouts must be finite', {
  todo: 'BUG: --timeout-min Infinity passes validation and overflows the Node timer',
}, () => {
  assert.throws(() => parseArgs([...required, '--timeout-min', 'Infinity']), UsageError);
});

test('resolveAgent uses the matching override and launches JS with this Node', () => {
  const { USTA_CODEX_BIN, USTA_AGY_BIN } = process.env;
  try {
    const bin = path.resolve('test tools', 'fake.mjs');
    process.env.USTA_CODEX_BIN = bin;
    process.env.USTA_AGY_BIN = 'custom-binary';
    assert.deepEqual(resolveAgent('codex'), { cmd: process.execPath, pre: [bin] });
    assert.deepEqual(resolveAgent('agy'), { cmd: 'custom-binary', pre: [] });
  } finally {
    if (USTA_CODEX_BIN === undefined) delete process.env.USTA_CODEX_BIN;
    else process.env.USTA_CODEX_BIN = USTA_CODEX_BIN;
    if (USTA_AGY_BIN === undefined) delete process.env.USTA_AGY_BIN;
    else process.env.USTA_AGY_BIN = USTA_AGY_BIN;
  }
});

test('agy write mode supports default, custom and disabled command grants', () => {
  const paths = { workDir: 'project', runDir: 'run', taskFile: 'task.md', settingsFile: 'settings.json' };
  const opts = parseArgs(['--agent', 'agy', '--run-dir', 'run', '--access', 'write']);
  const grants = ['read_file(project)', 'read_file(run)'];
  for (const allowCommands of [DEFAULT_ALLOW, '^npm test$', '']) {
    const { settings, args } = buildArgs({ ...opts, allowCommands }, paths);
    const extra = allowCommands ? ['command(regex:' + allowCommands + ')'] : [];
    assert.deepEqual(settings.permissions.allow, [...grants, ...extra]);
    if (allowCommands) assert.ok(args[1].includes(allowCommands));
    else assert.doesNotMatch(args[1], /regex/);
  }
  const pattern = new RegExp(DEFAULT_ALLOW);
  for (const cmd of ['npm.cmd test', 'node --test', 'git status', 'git diff --stat']) assert.match(cmd, pattern);
  for (const cmd of ['git push', 'git reset', 'node-other']) assert.doesNotMatch(cmd, pattern);
});

test('normaliseAgy reads the last JSON line and preserves non-JSON reports', () => {
  const report = 'STATUS: DONE\nfinished';
  assert.equal(normaliseAgy('progress\r\n' + JSON.stringify({ response: report }) + '\r\n\r\n'), report);
  assert.equal(normaliseAgy(report), report);
  assert.equal(normaliseAgy(''), '');
  assert.match(normaliseAgy('{}'), /^STATUS: BLOCKED\n.*Denied actions: none/);
  assert.equal(normaliseAgy('{"error":"bad model"}'), 'STATUS: BLOCKED\nAGY ERROR: bad model');
});

test('quota and sign-in signals across both streams are distinct from ordinary failures', () => {
  assert.match(detectQuota('agy', 3, '', ''), /agy quota/);
  assert.equal(detectQuota('codex', 3, '', ''), null);
  for (const text of ['Usage Limit', 'rate limit reached', 'quota exhausted', 'quota exceeded', 'insufficient_quota']) {
    assert.match(detectQuota('codex', 0, '', text), /usage limit/);
    assert.match(detectQuota('agy', 1, text, ''), /usage limit/);
  }
  for (const text of ['401', 'Unauthorised', 'Please sign in', 'not logged in']) {
    assert.match(detectQuota('codex', 1, text, ''), /codex login/);
    assert.equal(detectQuota('codex', 0, text, ''), null);
  }
  assert.equal(detectQuota('agy', 7, 'unexpected failure', ''), null);
});

test('summarise lists the first ten changes and directs readers to the full diff', () => {
  const changedList = Array.from({ length: 12 }, (_, i) => '?? file-' + i);
  const output = summarise({
    agent: 'agy', access: 'read', exit: 0, code: 0, timedOut: false, minutes: 1,
    statusLine: 'STATUS: DONE', changed: changedList.length, changedList,
    gitChecked: true, runDir: 'run', stderrTail: ['noise'],
  });
  assert.match(output, /changed entries: 12\n  \?\? file-0/);
  assert.match(output, /file-9\n  \.\.\. see diff-stat\.txt\nrun dir: run$/);
  assert.doesNotMatch(output, /file-10|noise|WARNING/);
});
