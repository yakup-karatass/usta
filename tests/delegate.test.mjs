import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  buildArgs, parseStatus, DEFAULT_ALLOW, READ_ALLOW, detectQuota, extractSessionId, normaliseAgy, parseArgs,
  resolveAgent, summarise, UsageError,
} from '../skills/usta/scripts/delegate.mjs';

const required = ['--agent', 'codex', '--run-dir', '.usta/runs/test'];

test('parseArgs defaults to a read-only run in the current directory', () => {
  assert.deepEqual(parseArgs(required), {
    agent: 'codex', runDir: '.usta/runs/test', workDir: process.cwd(),
    access: 'read', timeoutMin: 30, allowCommands: DEFAULT_ALLOW, model: '', effort: '',
    resume: '', message: '',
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

test('timeouts are bounded at 24 hours inclusive', () => {
  assert.equal(parseArgs([...required, '--timeout-min', '1440']).timeoutMin, 1440);
  for (const value of ['Infinity', '1440.001', '1e100']) {
    assert.throws(() => parseArgs([...required, '--timeout-min', value]), UsageError);
  }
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
    else {
      assert.doesNotMatch(args[1], /regex/);
      assert.match(args[1], /No shell commands/);
      const retry = buildArgs({ ...opts, allowCommands, resume: 'session1', message: 'fix' }, paths);
      assert.match(retry.args[1], /No shell commands/);
      assert.deepEqual(retry.settings.permissions.allow, grants);
    }
  }
  // Translate RE2's inline dot-all flag to its JavaScript equivalent.
  assert.ok(DEFAULT_ALLOW.startsWith('(?s)'));
  const pattern = new RegExp(DEFAULT_ALLOW.slice(4), 's');
  for (const cmd of ['npm.cmd test', 'node --test', 'node -e "1 +\n2"', 'git status', 'git diff --stat']) assert.match(cmd, pattern);
  for (const cmd of ['git push', 'git reset', 'node-other']) assert.doesNotMatch(cmd, pattern);
});

test('agy read mode grants git inspection and nothing that writes, chains or leaves the repository', () => {
  const pattern = new RegExp(READ_ALLOW);
  for (const cmd of ['git status', 'git status --short', 'git --no-pager log --oneline -5', 'git log -n 3 --stat',
    'git diff HEAD~1 -- src/app.js', 'git show HEAD:src/a.js', 'git diff main..HEAD --name-only', 'git blame -w a.js',
    'git ls-files', 'git rev-parse HEAD', 'git status --short; git log --oneline -3', 'git status && git diff']) assert.match(cmd, pattern);
  for (const cmd of ['git push', 'git reset --hard', 'git diff --output=a.txt', 'git diff --no-index a /etc/passwd',
    'git diff --ext-diff', 'git status; rm -rf .', 'git status && npm test', 'git log | sh', 'git log > a.txt', 'git status\nrm a',
    'git show $(rm a)', 'git show `rm a`', 'git show //host/share', 'git diff a ../../b', 'git diff a C:/Users/b', 'git diff a sub/../../b', 'git diff a ~/b', 'git -c alias.x=!sh x', 'git status & del a',
    'git branch -D main', 'node -e 1', '']) assert.doesNotMatch(cmd, pattern, cmd);
});

test('a narrated agy turn that a denial cut short is BLOCKED, a stated status is kept', () => {
  const denied_actions = [{ display_name: 'Bash' }];
  assert.match(normaliseAgy(JSON.stringify({ response: 'I will check git.', denied_actions })), /^STATUS: BLOCKED\n.*Bash.*\n\nI will check git\./s);
  assert.equal(normaliseAgy(JSON.stringify({ response: 'STATUS: DONE\nok', denied_actions })), 'STATUS: DONE\nok');
  assert.equal(normaliseAgy(JSON.stringify({ response: 'I will check git.' })), 'I will check git.');
});

test('normaliseAgy reads the last JSON line and preserves non-JSON reports', () => {
  const report = 'STATUS: DONE\nfinished';
  assert.equal(normaliseAgy('progress\r\n' + JSON.stringify({ response: report }) + '\r\n\r\n'), report);
  assert.equal(normaliseAgy(report), report);
  assert.equal(normaliseAgy(''), '');
  assert.match(normaliseAgy('{}'), /^STATUS: BLOCKED\n.*Denied actions: none/);
  assert.equal(normaliseAgy('{"error":"bad model"}'), 'STATUS: BLOCKED\nAGY ERROR: bad model');
});

test('session IDs come from Codex stderr or agy JSON on stdout', () => {
  const id = '12345678-1234-1234-1234-123456789abc';
  const stderr = 'started\nsession id: ' + id + '\n';
  const stdout = 'progress\n{"conversation_id": "chat-42"}\n';
  assert.equal(extractSessionId('codex', stdout, stderr), id);
  assert.equal(extractSessionId('agy', stdout, stderr), 'chat-42');
  assert.equal(extractSessionId('codex', stderr, 'session id: invalid'), null);
  assert.equal(extractSessionId('agy', '{}', stdout), null);
});

test('quota signals only count in the last 15 lines of combined stderr and stdout on failure', () => {
  const tail = Array(14).fill('ordinary output').join('\r\n');
  for (const agent of ['codex', 'agy']) {
    assert.equal(detectQuota(agent, 0, 'usage limit', '401'), null);
    assert.match(detectQuota(agent, 1, 'usage limit', tail), /usage limit/);
    assert.equal(detectQuota(agent, 1, 'usage limit\nmore', tail), null);
    assert.equal(detectQuota(agent, 1, '', '401\nmore\n' + tail), null);
  }
  assert.match(detectQuota('agy', 3, '401', tail), /agy quota/);
});

test('quota and sign-in signals across both streams are distinct from ordinary failures', () => {
  assert.match(detectQuota('agy', 3, '', ''), /agy quota/);
  assert.equal(detectQuota('codex', 3, '', ''), null);
  for (const text of ['Usage Limit', 'rate limit reached', 'quota exhausted', 'quota exceeded', 'insufficient_quota']) {
    assert.match(detectQuota('codex', 1, '', text), /usage limit/);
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

test('parseStatus takes the first status word after the label', async () => {
  const { parseStatus } = await import('../skills/usta/scripts/delegate.mjs');
  assert.equal(parseStatus('STATUS: DONE'), 'DONE');
  assert.equal(parseStatus('**STATUS** — Artwork complete. Lint was blocked by ESLint setup.'), 'DONE');
  assert.equal(parseStatus('STATUS: PARTIAL (tests done, lint blocked)'), 'PARTIAL');
  assert.equal(parseStatus('STATUS: BLOCKED - could not finish, partial work kept'), 'BLOCKED');
  assert.equal(parseStatus('STATUS: (not stated)'), 'UNKNOWN');
});

test('findStatusLine and parseStatus handle the formats agents actually write', async () => {
  const { findStatusLine, parseStatus } = await import('../skills/usta/scripts/delegate.mjs');
  const st = (t) => parseStatus(findStatusLine(t));
  assert.equal(st('STATUS: Read-only review complete. Lint requires ESLint setup.'), 'DONE');
  assert.equal(st('STATUS: ISSUES_FOUND (2 high)'), 'DONE');
  assert.equal(st('## STATUS\n\nImplemented the core.\n\n## CHANGED FILES'), 'UNKNOWN');
  assert.equal(st('## STATUS\n\nDONE – implemented the core.'), 'DONE');
  assert.equal(st('Created the artwork.\n- a.png'), 'UNKNOWN');
  assert.equal(st('intro\n**STATUS:** PARTIAL'), 'PARTIAL');
});

test('extractTokens reads Codex totals in any locale and agy usage', async () => {
  const { extractTokens } = await import('../skills/usta/scripts/delegate.mjs');
  assert.deepEqual(extractTokens('codex', '', 'x\ntokens used\n80.130\n'), { input: null, output: null, total: 80130 });
  assert.equal(extractTokens('codex', '', 'tokens used: 1,234,567').total, 1234567);
  assert.equal(extractTokens('codex', '', 'no usage here'), null);
  const agy = JSON.stringify({ response: 'STATUS: DONE', usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 } });
  assert.deepEqual(extractTokens('agy', agy, ''), { input: 10, output: 5, total: 15 });
  assert.equal(extractTokens('agy', 'progress\r\n' + agy + '\n', '').total, 15);
  assert.equal(extractTokens('codex', '', 'tokens used: 2\ntokens used\n900').total, 900);
  assert.equal(extractTokens('agy', 'not json', ''), null);
});

test('a negated or unfilled status is not a successful handoff', () => {
  for (const value of ['NOT DONE', 'not yet completed', 'TASK not fully complete', 'DONE | PARTIAL | BLOCKED', 'DONE/BLOCKED']) {
    assert.equal(parseStatus('STATUS: ' + value), 'UNKNOWN', value);
  }
});
