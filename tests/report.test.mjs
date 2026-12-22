import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildReport,
  escapeHtml,
  extractSummary,
  formatHtml,
  parseArgs,
  runReport,
  UsageError,
} from '../skills/usta/scripts/report.mjs';

const reportScript = fileURLToPath(new URL('../skills/usta/scripts/report.mjs', import.meta.url));
const EN_DASH = '\u2013';

function makeProject(t, name = 'demo-app') {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'usta-report-test-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const projectDir = path.join(root, name);
  const runsDir = path.join(projectDir, '.usta', 'runs');
  fs.mkdirSync(runsDir, { recursive: true });

  function addRun(id, meta, reportText) {
    const dir = path.join(runsDir, id);
    fs.mkdirSync(dir, { recursive: true });
    if (meta !== undefined) {
      const content = typeof meta === 'string' ? meta : JSON.stringify(meta, null, 2);
      fs.writeFileSync(path.join(dir, 'meta.json'), content, 'utf8');
    }
    if (reportText !== undefined) {
      fs.writeFileSync(path.join(dir, 'report.md'), reportText, 'utf8');
    }
    return dir;
  }

  function cli(args = [], cwd = root) {
    return spawnSync(process.execPath, [reportScript, ...args], {
      cwd,
      encoding: 'utf8',
      timeout: 10_000,
      windowsHide: true,
    });
  }

  return { root, projectDir, runsDir, addRun, cli };
}

function baseMeta(overrides = {}) {
  return {
    version: '2.0.0',
    agent: 'codex',
    model: 'gpt-5.3-codex',
    effort: 'high',
    access: 'write',
    exit: 0,
    code: 0,
    status: 'DONE',
    timedOut: false,
    quota: null,
    sessionId: '11111111-1111-1111-1111-111111111111',
    resumed: null,
    minutes: 2.5,
    changed: 3,
    gitChecked: true,
    when: '2026-04-01T10:00:00.000Z',
    platform: 'linux',
    ...overrides,
  };
}

test('parseArgs handles defaults, all flags, and usage errors', () => {
  assert.deepEqual(parseArgs([]), {
    project: process.cwd(),
    runs: '',
    format: 'md',
    out: '',
    since: '',
  });
  assert.deepEqual(
    parseArgs([
      '--project', '/tmp/p',
      '--runs', '.usta/runs/0*',
      '--format', 'html',
      '--out', 'out/report.html',
      '--since', '2026-04-01T00:00:00Z',
    ]),
    {
      project: '/tmp/p',
      runs: '.usta/runs/0*',
      format: 'html',
      out: 'out/report.html',
      since: '2026-04-01T00:00:00Z',
    },
  );
  assert.ok(parseArgs(['-h']).help);
  assert.ok(parseArgs(['--help']).help);
  assert.ok(parseArgs(['--version']).version);

  for (const [args, pattern] of [
    [['--format', 'xml'], /--format/],
    [['--since', 'not-a-date'], /--since/],
    [['--since', '2026-02-31'], /calendar date/],
    [['--project'], /needs a value/],
    [['--unknown'], /unknown argument/],
  ]) {
    assert.throws(() => parseArgs(args), { constructor: UsageError, message: pattern }, args.join(' '));
  }
});

test('extractSummary reads first 2 lines of SUMMARY, trims to 160 chars, and handles fallbacks', () => {
  const report = [
    '\uFEFFSTATUS: DONE',
    'SUMMARY: Implemented API routes.',
    'Added unit tests for every handler.',
    'Third line must be ignored.',
    'CHANGED FILES: src/api.js',
  ].join('\r\n');
  assert.equal(
    extractSummary(report),
    'Implemented API routes.\nAdded unit tests for every handler.',
  );

  const multiline = [
    'STATUS: DONE',
    '**SUMMARY:**',
    'CLI: added --since flag',
    'HTML: escapes untrusted text',
    'Third line skipped',
    'CHANGED FILES: a.mjs',
  ].join('\n');
  assert.equal(extractSummary(multiline), 'CLI: added --since flag\nHTML: escapes untrusted text');

  const longLine = 'A'.repeat(200);
  const trimmed = extractSummary(`STATUS: DONE\nSUMMARY: ${longLine}\nCHANGED FILES: none`);
  assert.equal(trimmed.length, 160);
  assert.ok(trimmed.endsWith('\u2026'));

  const fallback = 'STATUS: BLOCKED\nNo final report produced. See stdout.log / stderr.log.';
  assert.equal(extractSummary(fallback), 'No final report produced. See stdout.log / stderr.log.');
});

test('Markdown and JSON outputs sort by time, compute per-agent totals, tokens, and Needs attention', (t) => {
  const p = makeProject(t, 'eventboard');

  // Intentionally add out of chronological order relative to folder names.
  p.addRun('03-late-timeout', baseMeta({
    agent: 'codex',
    model: 'gpt-5.3-codex',
    effort: 'high',
    access: 'write',
    exit: 124,
    code: 124,
    status: 'BLOCKED',
    timedOut: true,
    minutes: 30,
    changed: 0,
    when: '2026-04-02T15:00:00.000Z',
  }), 'STATUS: BLOCKED\nSUMMARY: Timed out while running integration suite.\nNeeds smaller scope.\nExtra line.\nCHANGED FILES: none');

  p.addRun('01-mid-review', baseMeta({
    agent: 'agy',
    model: 'gemini-neon',
    effort: 'medium',
    access: 'read',
    exit: 0,
    code: 0,
    status: 'PARTIAL',
    minutes: 1.4,
    changed: 0,
    resumed: 'conv-abc-123',
    when: '2026-04-01T12:00:00.000Z',
    tokens: { input: 4000, output: 1200, total: 5200 },
  }), 'STATUS: PARTIAL\nSUMMARY: Reviewed backend routes.\nLeft auth module for follow-up.\nCHANGED FILES: none');

  p.addRun('02-earliest-backend', baseMeta({
    agent: 'codex',
    model: 'gpt-5.3-codex',
    effort: 'high',
    access: 'write',
    exit: 0,
    code: 0,
    status: 'DONE',
    minutes: 4.3,
    changed: 5,
    when: '2026-04-01T09:00:00.000Z',
    tokens: { input: 8000, output: 2000 }, // total derived = 10000
  }), 'STATUS: DONE\nSUMMARY: Built backend API and storage layer.\nAll 24 tests pass.\nCHANGED FILES: server/index.js');

  p.addRun('04-quota-hit', baseMeta({
    agent: 'agy',
    model: null,
    effort: null,
    access: 'write',
    exit: 3,
    code: 3,
    status: 'BLOCKED',
    quota: 'agy quota exhausted (exit 3).',
    minutes: 0.2,
    changed: 0,
    when: '2026-04-02T16:30:00.000Z',
  })); // no report.md

  // JSON CLI verification
  const jsonRes = p.cli(['--project', p.projectDir, '--format', 'json']);
  assert.equal(jsonRes.status, 0, jsonRes.stderr);
  assert.equal(jsonRes.stderr, '');
  const data = JSON.parse(jsonRes.stdout);

  assert.equal(data.project, 'eventboard');
  assert.deepEqual(
    data.runs.map((r) => r.id),
    ['02-earliest-backend', '01-mid-review', '03-late-timeout', '04-quota-hit'],
  );
  assert.equal(data.period.start, '2026-04-01T09:00:00.000Z');
  assert.equal(data.period.end, '2026-04-02T16:30:00.000Z');

  // Totals overall & per agent
  assert.equal(data.totals.runs, 4);
  assert.equal(data.totals.done, 1);
  assert.equal(data.totals.partial, 1);
  assert.equal(data.totals.blocked, 2);
  assert.equal(data.totals.minutes, 35.9);
  assert.deepEqual(data.totals.tokens, { input: 12000, output: 3200, total: 15200 });

  assert.deepEqual(data.totals.byAgent.codex, {
    runs: 2, done: 1, partial: 0, blocked: 1, unknown: 0, minutes: 34.3, changed: 5,
    tokens: { input: 8000, output: 2000, total: 10000 },
  });
  assert.deepEqual(data.totals.byAgent.agy, {
    runs: 2, done: 0, partial: 1, blocked: 1, unknown: 0, minutes: 1.6, changed: 0,
    tokens: { input: 4000, output: 1200, total: 5200 },
  });

  // Needs attention
  assert.deepEqual(data.needsAttention.map((x) => x.id), ['01-mid-review', '03-late-timeout', '04-quota-hit']);
  assert.deepEqual(data.needsAttention[1].reasons, ['BLOCKED', 'timed out']);
  assert.deepEqual(data.needsAttention[2].reasons, ['BLOCKED', 'quota: agy quota exhausted (exit 3).']);

  // Markdown CLI verification (default format)
  const mdRes = p.cli(['--project', p.projectDir]);
  assert.equal(mdRes.status, 0, mdRes.stderr);
  assert.equal(mdRes.stderr, '');
  const md = mdRes.stdout;

  assert.match(md, /^# Usta Run Report: eventboard/m);
  assert.match(md, /\*\*Period:\*\* 2026-04-01T09:00:00Z \u2013 2026-04-02T16:30:00Z \(4 runs\)/);
  // Check chronological ordering in table rows
  const idxEarliest = md.indexOf('| 02-earliest-backend |');
  const idxMid = md.indexOf('| 01-mid-review |');
  const idxLate = md.indexOf('| 03-late-timeout |');
  const idxQuota = md.indexOf('| 04-quota-hit |');
  assert.ok(idxEarliest > 0 && idxEarliest < idxMid && idxMid < idxLate && idxLate < idxQuota, md);

  // Check tokens formatted when present and en-dash when absent, plus resumed column
  assert.match(md, /\| 02-earliest-backend \| codex \| gpt-5\.3-codex\/high \| write \| DONE \| 0 \| 4\.3 \| 5 \| 10,000 \| \u2013 \|/);
  assert.match(md, /\| 01-mid-review \| agy \| gemini-neon\/medium \| read \| PARTIAL \| 0 \| 1\.4 \| 0 \| 5,200 \| yes \|/);
  assert.match(md, /\| 03-late-timeout \| codex \| gpt-5\.3-codex\/high \| write \| BLOCKED \| 124 \| 30 \| 0 \| \u2013 \| \u2013 \|/);
  assert.match(md, /\| 04-quota-hit \| agy \| default\/default \| write \| BLOCKED \| 3 \| 0\.2 \| 0 \| \u2013 \| \u2013 \|/);

  // Totals table
  assert.match(md, /\| agy \| 2 \| 0 \| 1 \| 1 \| 1\.6 \| 5,200 \|/);
  assert.match(md, /\| codex \| 2 \| 1 \| 0 \| 1 \| 34\.3 \| 10,000 \|/);
  assert.match(md, /\| \*\*Total\*\* \| \*\*4\*\* \| \*\*1\*\* \| \*\*1\*\* \| \*\*2\*\* \| \*\*35\.9\*\* \| \*\*15,200\*\* \|/);

  // Needs attention & Summaries
  assert.match(md, /## Needs attention\n\n- \*\*01-mid-review\*\* \(agy\): PARTIAL – Reviewed backend routes\. Left auth module for follow-up\.\n- \*\*03-late-timeout\*\* \(codex\): BLOCKED, timed out/);
  assert.match(md, /- \*\*04-quota-hit\*\* \(agy\): BLOCKED, quota: agy quota exhausted/);
  assert.match(md, /## Summaries[\s\S]*- \*\*02-earliest-backend\*\* \(DONE\): Built backend API and storage layer\.\n  All 24 tests pass\./);
  assert.match(md, new RegExp(`- \\*\\*04-quota-hit\\*\\* \\(BLOCKED\\): ${EN_DASH}`));
});

test('HTML output is self-contained, accessible, supports dark mode, and escapes <script> and untrusted report text', (t) => {
  const p = makeProject(t, "xss-&-'demo'");
  const payload = '<script>alert("xss")</script> & <img src=x onerror=\'boom()\'>';

  p.addRun('01-untrusted', baseMeta({
    status: 'BLOCKED',
    model: 'model<script>x</script>',
    quota: 'quota <script>steal()</script>',
    tokens: null,
  }), `STATUS: BLOCKED\nSUMMARY: Found ${payload}\nSecond line with <b>bold</b>.\nCHANGED FILES: none`);

  const res = p.cli(['--project', p.projectDir, '--format', 'html']);
  assert.equal(res.status, 0, res.stderr);
  const html = res.stdout;

  assert.match(html, /^<!doctype html>/i);
  assert.match(html, /<style>/);
  assert.match(html, /@media \(prefers-color-scheme: dark\)/);
  assert.match(html, /color-scheme:\s*light dark/);
  // Accessible table markup
  assert.match(html, /<caption>Delegated runs sorted chronologically<\/caption>/);
  assert.match(html, /<th scope="col">ID<\/th>/);
  assert.match(html, /<th scope="row">01-untrusted<\/th>/);
  assert.match(html, /<tfoot>/);

  // No raw script tags or unescaped payloads anywhere in the HTML
  assert.doesNotMatch(html, /<script\b/i);
  assert.doesNotMatch(html, /<img\b/i);
  assert.doesNotMatch(html, /<b>bold<\/b>/);
  assert.ok(html.includes(escapeHtml(payload)), 'escaped payload must be present');
  assert.ok(html.includes('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;'));
  assert.ok(html.includes('&lt;script&gt;steal()&lt;/script&gt;'));
  assert.ok(html.includes('model&lt;script&gt;x&lt;/script&gt;/high'));
  assert.ok(html.includes('Usta Run Report: xss-&amp;-&#39;demo&#39;'));
  // Absent tokens shown as en-dash
  assert.ok(html.includes(`>${EN_DASH}</td>`));

  // Also verify angle brackets in project title are escaped when passed directly.
  const directHtml = formatHtml(buildReport([], { project: 'proj-<script>' }));
  assert.doesNotMatch(directHtml, /<script\b/i);
  assert.ok(directHtml.includes('Usta Run Report: proj-&lt;script&gt;'));
});

test('malformed and unreadable run dirs emit warnings on stderr without crashing', (t) => {
  const p = makeProject(t, 'resilient');

  p.addRun('01-good', baseMeta({ when: '2026-04-01T10:00:00.000Z' }), 'STATUS: DONE\nSUMMARY: Clean run.');
  p.addRun('02-bad-json', '{not valid json', 'STATUS: DONE\nSUMMARY: Should skip.');
  p.addRun('03-array-meta', '[1, 2, 3]');
  p.addRun('04-missing-meta', undefined, 'STATUS: DONE\nSUMMARY: Missing meta.');

  // meta.json is a directory (unreadable as a file on all OSes)
  const dirMeta = path.join(p.runsDir, '05-dir-meta');
  fs.mkdirSync(path.join(dirMeta, 'meta.json'), { recursive: true });

  // report.md is a directory (unreadable as file; run should still load with empty summary)
  const dirReport = p.addRun('06-dir-report', baseMeta({
    when: '2026-04-01T11:00:00.000Z',
    agent: 'agy',
  }));
  fs.mkdirSync(path.join(dirReport, 'report.md'), { recursive: true });

  // Stray regular file inside .usta/runs should be ignored silently
  fs.writeFileSync(path.join(p.runsDir, 'README.txt'), 'notes\n', 'utf8');

  const res = p.cli(['--project', p.projectDir, '--format', 'json']);
  assert.equal(res.status, 0, res.stderr);

  const data = JSON.parse(res.stdout);
  assert.deepEqual(data.runs.map((r) => r.id), ['01-good', '06-dir-report']);
  assert.equal(data.runs[1].summary, '');

  assert.match(res.stderr, /skipping 02-bad-json/);
  assert.match(res.stderr, /skipping 03-array-meta/);
  assert.match(res.stderr, /skipping 04-missing-meta/);
  assert.match(res.stderr, /skipping 05-dir-meta/);
  assert.match(res.stderr, /could not read report\.md for 06-dir-report/);
  assert.doesNotMatch(res.stderr, /README\.txt/);
});

test('--since filters runs by ISO date and updates period and totals', (t) => {
  const p = makeProject(t, 'timeline');

  p.addRun('01-march', baseMeta({ when: '2026-03-31T23:59:59.000Z', minutes: 10 }));
  p.addRun('02-exact', baseMeta({ when: '2026-04-01T00:00:00.000Z', minutes: 2.5 }));
  p.addRun('03-april', baseMeta({ when: '2026-04-05T12:30:00.000Z', minutes: 3.5, agent: 'agy' }));

  const res = p.cli(['--project', p.projectDir, '--since', '2026-04-01', '--format', 'json']);
  assert.equal(res.status, 0, res.stderr);
  const data = JSON.parse(res.stdout);

  assert.deepEqual(data.runs.map((r) => r.id), ['02-exact', '03-april']);
  assert.equal(data.totals.runs, 2);
  assert.equal(data.totals.minutes, 6);
  assert.equal(data.period.start, '2026-04-01T00:00:00.000Z');
  assert.equal(data.period.end, '2026-04-05T12:30:00.000Z');
  assert.equal(data.period.since, '2026-04-01T00:00:00.000Z');

  // Filtering later with full ISO timestamp
  const res2 = p.cli(['--project', p.projectDir, '--since', '2026-04-05T00:00:00Z', '--format', 'json']);
  assert.equal(res2.status, 0);
  assert.deepEqual(JSON.parse(res2.stdout).runs.map((r) => r.id), ['03-april']);
});

test('--runs supports glob-like patterns and --out writes to a file', (t) => {
  const p = makeProject(t, 'glob-proj');

  p.addRun('01-build', baseMeta({ when: '2026-04-01T09:00:00.000Z' }), 'STATUS: DONE\nSUMMARY: Build done.');
  p.addRun('02-review-a', baseMeta({ when: '2026-04-01T10:00:00.000Z', agent: 'agy' }), 'STATUS: DONE\nSUMMARY: Review A.');
  p.addRun('03-review-b', baseMeta({ when: '2026-04-01T11:00:00.000Z', agent: 'agy' }), 'STATUS: DONE\nSUMMARY: Review B.');

  // Glob with forward slashes (works across Windows, macOS, Linux)
  const globRes = p.cli([
    '--project', p.projectDir,
    '--runs', '.usta/runs/*-review-*',
    '--format', 'json',
  ]);
  assert.equal(globRes.status, 0, globRes.stderr);
  assert.deepEqual(JSON.parse(globRes.stdout).runs.map((r) => r.id), ['02-review-a', '03-review-b']);

  // --out creates parent dirs and writes HTML silently
  const outFile = path.join(p.root, 'nested', 'reports', 'summary.html');
  const outRes = p.cli([
    '--project', p.projectDir,
    '--runs', path.join(p.runsDir, '*-review-*'),
    '--format', 'html',
    '--out', outFile,
  ]);
  assert.equal(outRes.status, 0, outRes.stderr);
  assert.equal(outRes.stdout, '');
  const html = fs.readFileSync(outFile, 'utf8');
  assert.match(html, /02-review-a/);
  assert.match(html, /03-review-b/);
  assert.doesNotMatch(html, /01-build/);
});

test('missing runs directory warns and produces an empty report; bad CLI usage exits 64', (t) => {
  const p = makeProject(t, 'empty-proj');
  const warnings = [];
  const { report, output } = runReport(
    { project: p.projectDir, runs: path.join(p.projectDir, 'does-not-exist'), format: 'md', since: '' },
    { warn: (m) => warnings.push(m) },
  );
  assert.equal(report.runs.length, 0);
  assert.equal(report.totals.runs, 0);
  assert.equal(report.totals.tokens, null);
  assert.ok(warnings.some((w) => /not found/.test(w)));
  assert.match(output, /_No runs found\._/);
  assert.match(output, /## Needs attention\n\nNone\./);

  const bad = p.cli(['--format', 'csv']);
  assert.equal(bad.status, 64);
  assert.equal(bad.stdout, '');
  assert.match(bad.stderr, /usage: node report\.mjs/);
});

test('compact log extracts distinct failures with line numbers and keeps the original intact', t => {
  const p = makeProject(t);
  const log = path.join(p.root, 'test output.log');
  const input = ['\x1b[31mFAIL Türkçe test\x1b[0m', 'Expected: 4, actual: 5',
    ...Array(2400).fill('ok: another test'),
    'ERROR API_KEY=private-value', 'ERROR API_KEY=private-value', '发生错误', 'token: also-private',
    'passed 2400', 'failed 2'].join('\r\n');
  fs.writeFileSync(log, input);
  const r = p.cli(['--compact', log]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /1 \| FAIL Türkçe test/);
  assert.match(r.stdout, /2 \| Expected: 4, actual: 5/);
  assert.equal(r.stdout.match(/ERROR API_KEY=/g).length, 1);
  assert.match(r.stdout, /发生错误/);
  assert.doesNotMatch(r.stdout, /private|\x1b/);
  assert.match(r.stdout, /2408 \| failed 2/);
  assert.ok(r.stdout.length < input.length / 10);
  assert.equal(fs.readFileSync(log, 'utf8'), input);
});

test('compact handles huge lines, empty logs and incompatible output options', t => {
  const p = makeProject(t);
  const log = path.join(p.root, 'log');
  fs.writeFileSync(log, '🧰'.repeat(500000) + '\nlast line');
  const result = p.cli(['--compact', log]);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /…\n2 \| last line/);
  assert.ok(result.stdout.length < 600);
  assert.doesNotMatch(result.stdout, /�/);
  assert.equal(p.cli(['--compact', log, '--out', log]).status, 64);
  fs.writeFileSync(log, '');
  assert.match(p.cli(['--compact', log]).stdout, /0 of 0/);
  assert.equal(p.cli(['--compact', p.root]).status, 64);
});

test('a stale success is not reported while a run is active', t => {
  const p = makeProject(t);
  const dir = p.addRun('retry', baseMeta(), 'STATUS: DONE');
  fs.writeFileSync(path.join(dir, 'running.json'), '{}');
  const r = p.cli(['--format', 'json'], p.projectDir);
  assert.equal(r.status, 0);
  assert.equal(JSON.parse(r.stdout).runs.length, 0);
  assert.match(r.stderr, /active or interrupted/);
});

test('compact ignores passing test titles mentioning errors and keeps the real failure', t => {
  const p = makeProject(t);
  const file = path.join(p.root, 'tests.log');
  const lines = Array.from({ length: 25 }, (_, i) => '✔ handles error ' + i);
  fs.writeFileSync(file, [...lines, '✖ real failure', 'expected 5 got 9', ...Array(21).fill('tail')].join('\n'));
  const r = p.cli(['--compact', file]);
  assert.match(r.stdout, /real failure/);
  assert.match(r.stdout, /expected 5 got 9/);
  assert.doesNotMatch(r.stdout, /handles error/);
});
