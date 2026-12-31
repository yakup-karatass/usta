#!/usr/bin/env node
// Usta delegate: run one brief with Codex CLI or Antigravity CLI (agy) and collect a compact result.
// Zero dependencies. Node >= 18. Windows, macOS, Linux.
//
//   node delegate.mjs --agent codex|agy --run-dir <dir> [--access read|write] [--model <slug>]
//        [--effort low|medium|high|xhigh|max|ultra] [--timeout-min 30] [--work-dir <dir>]
//        [--allow-commands <regex>] [--dry-run] [--json]
//
// Expects <run-dir>/task.md. Writes report.md, stdout.log, stderr.log, git-before.txt, git-after.txt,
// diff-stat.txt, meta.json (and agy-settings.json for agy) into the run dir, appends one line to
// <work-dir>/.usta/log.md, and prints a summary of at most ~15 lines.
// Exit codes: 0 done, 2 blocked/empty, 3 quota or auth, 64 bad usage, 124 timeout, other = agent exit code.

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const VERSION = '2.4.1';
const IS_WIN = process.platform === 'win32';
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'];

// Commands agy may run headless. agy cannot ask in -p mode and plain command(<prefix>) rules
// match the exact command line only, so we grant one RE2 regex. (?s) lets `.` cross newlines:
// agents often run multi-line `node -e "..."`, and ONE denied command ends the whole agy turn.
export const DEFAULT_ALLOW =
  '(?s)^(node|npm|npm\\.cmd|npx|npx\\.cmd|pnpm|pnpm\\.cmd|yarn|yarn\\.cmd|bun|deno|tsc|python|python3|py|pytest|uv|pip|cargo|go|dotnet|java|gradle|gradlew|\\./gradlew|\\.\\\\gradlew\\.bat|flutter|dart|make|cmake|ctest|git (status|diff|log|show|blame))( .*)?$';

// Read-only git inspection for agy plan mode. Project instructions often ask for `git status` first, and without
// a grant that one call ended the whole turn with an empty answer. Commands run on the host here, so flags are
// listed one by one (no --output, --ext-diff, --no-index), paths cannot be absolute or contain `..`, and only
// these same commands may be chained.
const GIT_FLAG = '(--|-[0-9]+|-n[0-9]*|-U[0-9]+|-[spbwu]|--(max-count|abbrev)=[0-9]+|--(oneline|stat|shortstat|numstat|short|branch|porcelain|name-only|name-status|cached|staged|no-color|no-ext-diff|patch|graph|all|decorate|no-merges|reverse|follow|abbrev-commit|abbrev-ref|show-toplevel|others|exclude-standard))';
const GIT_SEGMENT = '\\.?[A-Za-z0-9_][A-Za-z0-9_.@~^+-]*';
const GIT_READ = `git( --no-pager)? (branch --show-current|(status|log|diff|show|blame|ls-files|rev-parse)( (${GIT_FLAG}|\\.|(\\./)?${GIT_SEGMENT}([/:]${GIT_SEGMENT})*/?))*)`;
export const READ_ALLOW = `^${GIT_READ}( ?(;|&&) ?${GIT_READ})*$`;

// Extra turns in the same session after a denied tool ended an agy turn without a report.
const MAX_RECOVERY_TURNS = 2;

/** The STATUS line of a report; accepts "STATUS: X", "**STATUS** X" and a "## STATUS" heading followed by text. */
export function findStatusLine(text) {
  const lines = String(text || '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const heading = lines[i].match(/^\s*#{1,6}\s*\**STATUS\**\s*:?\s*$/i);
    if (heading) {
      const next = lines.slice(i + 1).find((l) => l.trim());
      return `STATUS: ${next ? next.trim() : ''}`;
    }
    if (/^\s*\**STATUS\b/i.test(lines[i])) return lines[i].trim();
  }
  return 'STATUS: (not stated)';
}

export const STATUS_RULE = 'The first line of your final message must be exactly one of: "STATUS: DONE", "STATUS: PARTIAL", "STATUS: BLOCKED" (a finished review is DONE, whatever it found).';

/** The first status word after the STATUS label wins: "STATUS — Artwork complete. Lint was blocked" is DONE. */
export function parseStatus(statusLine) {
  const rest = String(statusLine || '').replace(/^\s*\**STATUS\**\s*[:\-\u2013\u2014]?\s*\**/i, '');
  const m = rest.match(/\b(DONE|COMPLETED?|PARTIAL|BLOCKED|ISSUES[_ ]FOUND|NO[_ ]ISSUES)\b/i);
  if (!m || /\b(?:not|never|isn't|wasn't)\s+(?:yet\s+|fully\s+)?$/i.test(rest.slice(0, m.index))) return 'UNKNOWN';
  if (/^\s*(?:\||\/)\s*(?:DONE|PARTIAL|BLOCKED)\b/i.test(rest.slice(m.index + m[0].length))) return 'UNKNOWN';
  const word = m[1].toUpperCase();
  return /^(COMPLETE|ISSUES|NO)/.test(word) ? 'DONE' : word;
}

export function parseArgs(argv) {
  const o = { access: 'read', timeoutMin: 30, workDir: process.cwd(), allowCommands: DEFAULT_ALLOW, model: '', effort: '', resume: '', message: '' };
  const takes = { '--agent': 'agent', '--run-dir': 'runDir', '--access': 'access', '--model': 'model', '--effort': 'effort',
    '--timeout-min': 'timeoutMin', '--work-dir': 'workDir', '--allow-commands': 'allowCommands',
    '--resume': 'resume', '--message': 'message', '--allow-urls': 'allowUrls' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') o.dryRun = true;
    else if (a === '--json') o.json = true;
    else if (a === '--no-sandbox') o.noSandbox = true;
    else if (a === '--version') o.version = true;
    else if (a === '-h' || a === '--help') o.help = true;
    else if (takes[a]) {
      if (i + 1 >= argv.length) throw new UsageError(`${a} needs a value`);
      o[takes[a]] = argv[++i];
    } else throw new UsageError(`unknown argument: ${a}`);
  }
  if (o.help || o.version) return o;
  if (!['codex', 'agy'].includes(o.agent)) throw new UsageError('--agent must be codex or agy');
  if (!o.runDir) throw new UsageError('--run-dir is required');
  if (!['read', 'write'].includes(o.access)) throw new UsageError('--access must be read or write');
  if (o.effort && !EFFORTS.includes(o.effort)) throw new UsageError(`--effort must be one of ${EFFORTS.join(', ')}`);
  if (o.message && !o.resume) throw new UsageError('--message needs --resume <session id>');
  o.timeoutMin = Number(o.timeoutMin);
  if (!(o.timeoutMin > 0 && o.timeoutMin <= 24 * 60)) {
    throw new UsageError('--timeout-min must be a positive number no greater than 1440');
  }
  return o;
}

export class UsageError extends Error {}

function executable(file) {
  try {
    if (!fs.statSync(file).isFile()) return false;
    if (!IS_WIN) fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch { return false; }
}

function which(name) {
  const exts = IS_WIN ? (process.env.PATHEXT || '.EXE;.CMD;.BAT').split(';').filter(e => /^\.(exe|cmd|bat|com)$/i.test(e)) : [''];
  for (const entry of (process.env.PATH || '').split(path.delimiter)) {
    const dir = IS_WIN ? entry.replace(/^"(.*)"$/, '$1') : entry;
    if (!dir) continue;
    for (const ext of exts) {
      const file = path.resolve(dir, name + ext);
      if (executable(file)) return file;
    }
  }
  return null;
}

export function resolveAgent(agent) {
  const override = process.env[agent === 'codex' ? 'USTA_CODEX_BIN' : 'USTA_AGY_BIN'];
  if (override) return launcherFor(/[\\/]/.test(override) ? path.resolve(override) : override);
  const file = which(agent);
  if (agent === 'codex') {
    // Prefer the selected installation. Run npm's JS entry directly when available.
    if (file && IS_WIN && /\.cmd$/i.test(file)) {
      const js = path.join(path.dirname(file), 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
      if (executable(js)) return launcherFor(js);
    }
    if (file) return launcherFor(file);
    if (IS_WIN) {
      const npm = spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/c', 'npm.cmd root -g'],
        { encoding: 'utf8', windowsHide: true, timeout: 5000 });
      const root = npm.stdout?.trim();
      if (npm.status === 0 && root && path.isAbsolute(root)) {
        const js = path.join(root, '@openai', 'codex', 'bin', 'codex.js');
        if (executable(js)) return launcherFor(js);
      }
    }
    throw new Error('codex not found on PATH (npm install -g @openai/codex)');
  }
  if (file) return launcherFor(file);
  const candidates = [
    IS_WIN && process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'agy', 'bin', 'agy.exe'),
    path.join(os.homedir(), '.local', 'bin', IS_WIN ? 'agy.exe' : 'agy')];
  for (const c of candidates) if (c && executable(c)) return launcherFor(c);
  throw new Error('agy not found (PATH, %LOCALAPPDATA%\\agy\\bin, ~/.local/bin)');
}

function launcherFor(p) {
  const ext = path.extname(p).toLowerCase();
  if (ext === '.js' || ext === '.mjs' || ext === '.cjs') return { cmd: process.execPath, pre: [p] };
  if (IS_WIN && (ext === '.cmd' || ext === '.bat')) return { cmd: process.env.ComSpec || 'cmd.exe', pre: ['/d', '/s', '/c', p], viaCmd: true };
  return { cmd: p, pre: [] };
}

function resumePrompt(o, taskFile) {
  return `${o.message || `Continue the task in '${taskFile}' from where you stopped. Finish it, then give the final report in the brief's format.`} ${STATUS_RULE}`;
}

export function buildArgs(o, paths) {
  const { taskFile, report, runDir, workDir, settingsFile } = paths;
  let prompt = `Read the task brief at '${taskFile}' and complete it exactly as specified. Stay inside the allowed scope. Your final message must be the report in the format the brief defines. ${STATUS_RULE}`;
  if (IS_WIN) prompt += ' On Windows call npm.cmd / npx.cmd / pnpm.cmd: PowerShell blocks the .ps1 shims.';
  if (o.agent === 'codex') {
    // approval_policy=never: exec cannot ask anyway; commands the sandbox blocks fail instead of hanging.
    const sandbox = o.access === 'write' ? 'workspace-write' : 'read-only';
    const args = o.resume
      ? ['exec', 'resume', '--skip-git-repo-check', '-c', `sandbox_mode=${sandbox}`]
      : ['exec', '--skip-git-repo-check', '--sandbox', sandbox];
    args.push('-c', 'approval_policy=never');
    if (o.model) args.push('-m', o.model);
    if (o.effort) args.push('-c', `model_reasoning_effort=${o.effort}`);
    args.push('-o', report);
    if (o.resume) args.push(o.resume);
    args.push(o.resume ? resumePrompt(o, taskFile) : prompt);
    return { args, settings: null };
  }
  const mode = o.access === 'write' ? 'accept-edits' : 'plan';
  if (mode === 'plan') prompt += ' This run is read-only. Use your built-in file viewing and search tools. The only shell commands allowed are plain read-only git calls (git status, log, diff, show, blame, ls-files) with relative paths, no pipes and no redirects; any other shell command ends your turn, so never run tests, scripts, ls, cat or cd.';
  else if (o.allowCommands) {
    prompt += ` Only shell commands matching this regex are allowed; others are denied without asking: ${o.allowCommands}`;
  } else {
    prompt += ' No shell commands are allowed, including Bash. Use only built-in file reading and editing tools. Leave execution checks to the host and state what remains untested.';
  }
  const grants = [`read_file(${workDir})`, `read_file(${runDir})`];
  if (mode === 'plan') grants.push(`command(regex:${READ_ALLOW})`);
  else if (o.allowCommands) grants.push(`command(regex:${o.allowCommands})`);
  // Web reading for research briefs: one read_url(<domain>) grant per domain (no wildcards).
  for (const d of (o.allowUrls || '').split(',').map((x) => x.trim()).filter(Boolean)) grants.push(`read_url(${d})`);
  const args = ['-p', o.resume ? `${resumePrompt(o, taskFile)} ${prompt.slice(prompt.indexOf('Stay inside'))}` : prompt,
    '--mode', mode, '--output-format', 'json', '--settings', settingsFile];
  // --sandbox: agy otherwise runs granted commands on the host; with it, writes outside the workspace fail (EPERM).
  if (mode !== 'plan' && !o.noSandbox) args.push('--sandbox');
  if (o.resume) args.push('--conversation', o.resume);
  if (o.model) args.push('--model', o.model);
  if (o.effort) args.push('--effort', o.effort);
  return { args, settings: { permissions: { allow: grants } } };
}

// Quote for cmd.exe /s /c when we must go through a .cmd shim.
function cmdQuote(s) {
  if (s === '') return '""';
  if (!/[\s"&|<>^%()!]/.test(s)) return s;
  return '"' + s.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1').replace(/%/g, '"%"') + '"';
}

export function launchArgs(launcher, args) {
  if (!launcher.viaCmd) return [...launcher.pre, ...args];
  const line = [launcher.pre[3], ...args].map(cmdQuote).join(' ');
  return ['/d', '/s', '/c', `"${line}"`];
}

function git(cwd, args, deadline, input) {
  const timeout = deadline ? deadline - Date.now() : 0;
  if (deadline && timeout <= 0) return null;
  const r = spawnSync('git', args, { cwd, input, timeout, encoding: 'utf8', env: process.env });
  return r.status === 0 ? r.stdout : null;
}

function gitSnapshot(top, deadline) {
  // Porcelain -z gives unquoted, repository-relative names, including both sides of renames.
  const raw = git(top, ['status', '--porcelain', '-z', '--untracked-files=all'], deadline);
  if (raw === null) return null;
  const fields = raw.split('\0');
  const entries = new Map();
  const files = [];
  const display = name => /[\s"\\]/.test(name) ? JSON.stringify(name) : name;
  for (let i = 0; i < fields.length - 1; i++) {
    if (deadline && Date.now() >= deadline) return null;
    const status = fields[i].slice(0, 2);
    const name = fields[i].slice(3);
    const from = /[RC]/.test(status) ? display(fields[++i]) + ' -> ' : '';
    const line = status + ' ' + from + display(name);
    const stat = fs.lstatSync(path.join(top, name), { bigint: true, throwIfNoEntry: false });
    entries.set(name, { line, stamp: stat && [stat.size, stat.mtimeNs].join(':') });
    if (stat?.isFile()) files.push(name);
  }

  // Hash in one batch without writing objects or running filters. Keep size/mtime
  // for non-regular files and as a fallback if a file disappears while hashing.
  if (files.length) {
    const input = files.map(name => JSON.stringify(name)).join('\n') + '\n';
    const hashes = git(top, ['hash-object', '--no-filters', '--stdin-paths'], deadline, input)?.trim().split(/\r?\n/);
    if (hashes?.length === files.length) {
      files.forEach((name, i) => { entries.get(name).hash = hashes[i]; });
    }
  }
  const text = Array.from(entries.values(), entry => entry.line + '\n').join('');
  return { text, entries };
}

function findGitTop(dir) {
  let d = path.resolve(dir);
  for (;;) {
    if (fs.existsSync(path.join(d, '.git'))) return d;
    const up = path.dirname(d);
    if (up === d) return null;
    d = up;
  }
}

const agyEnvelope = (raw) => JSON.parse(raw.trim().split(/\r?\n/).filter(Boolean).pop() || '');
const deniedNames = (j) => [...new Set((Array.isArray(j?.denied_actions) ? j.denied_actions : []).map((d) => d.display_name || d.action))];
const statesStatus = (text) => parseStatus(findStatusLine(text)) !== 'UNKNOWN';

/** Names of the denied tools when they ended an agy turn before it reported a status, else []. */
export function deniedTurn(raw) {
  try {
    const j = agyEnvelope(raw);
    return j.error || statesStatus(j.response) ? [] : deniedNames(j);
  } catch { return []; }
}

export function normaliseAgy(raw) {
  try {
    const j = agyEnvelope(raw);
    if (j.response) {
      const cut = deniedTurn(raw);
      return cut.length ? `STATUS: BLOCKED\nagy stopped before its report. Denied actions: ${cut.join(', ')}. Partial text:\n\n${j.response}` : String(j.response);
    }
    if (j.error) return `STATUS: BLOCKED\nAGY ERROR: ${typeof j.error === 'string' ? j.error : JSON.stringify(j.error)}`;
    const denied = deniedNames(j).join(', ');
    return `STATUS: BLOCKED\nagy returned an empty answer. Denied actions: ${denied || 'none'}.` +
      (denied ? ' Grant them (delegate --allow-commands, or a read_file dir) or switch access mode.' : '');
  } catch {
    return raw;
  }
}

// Session/conversation id, so a stopped run can be continued with --resume instead of starting over.
export function extractSessionId(agent, stdout, stderr) {
  if (agent === 'codex') return (stderr.match(/session id:\s*([0-9a-f-]{36})/i) || [])[1] || null;
  return (stdout.match(/"conversation_id"\s*:\s*"([^"]+)"/) || [])[1] || null;
}

/** Token usage. Codex prints "tokens used" then a total with locale grouping (80,130 / 80.130); agy's JSON has a usage object. */
export function extractTokens(agent, stdout, stderr) {
  if (agent === 'codex') {
    const m = [...String(stderr).matchAll(/(?:^|\n)tokens used\s*[:\r\n]*\s*([\d][\d.,\u00a0\u202f ]*)/gi)].at(-1);
    if (!m) return null;
    const total = Number(m[1].replace(/[^\d]/g, ''));
    return Number.isFinite(total) && total > 0 ? { input: null, output: null, total } : null;
  }
  try {
    const u = JSON.parse(stdout.trim().split(/\r?\n/).at(-1)).usage;
    if (!u || typeof u !== 'object') return null;
    const n = (v) => (Number.isFinite(v) && v >= 0 ? v : null);
    return { input: n(u.input_tokens), output: n(u.output_tokens), total: n(u.total_tokens) };
  } catch { return null; }
}

function tokenField(agent, stdout, stderr) {
  const tokens = extractTokens(agent, stdout, stderr);
  return tokens ? { tokens } : {};
}

export function detectQuota(agent, exitCode, stderr, stdout) {
  if (agent === 'agy' && exitCode === 3) return 'agy quota exhausted (exit 3). Check `agy usage`.';
  // A run that exited 0 finished its turn: never call it a quota failure. Codex echoes the whole prompt
  // (and any brief that mentions "usage limit") to stderr, so only the tail is evidence.
  if (exitCode === 0) return null;
  const tail = `${stderr}\n${stdout}`.trim().split(/\r?\n/).slice(-15).join('\n');
  if (/usage limit|rate limit reached|quota (exceeded|exhausted)|insufficient_quota|exceeded your (current )?quota/i.test(tail)) return `${agent} usage limit reached.`;
  if (/not logged in|please (log|sign) ?in|unauthori[sz]ed|\b401\b|login required/i.test(tail)) return `${agent} is not signed in. Run \`${agent === 'codex' ? 'codex login' : 'agy'}\` once interactively.`;
  return null;
}

function killTree(child) {
  if (!child.pid) return;
  const killChild = () => {
    try { child.kill('SIGKILL'); } catch { /* gone or denied */ }
  };
  if (!IS_WIN) {
    try { process.kill(-child.pid, 'SIGKILL'); } catch { killChild(); }
    return;
  }
  try {
    const killer = spawn('taskkill', ['/T', '/F', '/PID', String(child.pid)],
      { stdio: 'ignore', windowsHide: true, timeout: 1500 });
    killer.once('error', killChild);
    killer.once('exit', code => { if (code !== 0) killChild(); });
    killer.unref();
  } catch { killChild(); }
}

const write = (p, s) => fs.writeFileSync(p, s, 'utf8');

export async function run(o) {
  const workDir = path.resolve(o.workDir);
  const runDir = path.resolve(o.runDir); // relative to the caller's cwd, not the work dir
  const taskFile = path.join(runDir, 'task.md');
  if (!fs.existsSync(taskFile)) throw new UsageError(`brief not found: ${taskFile}`);
  const p = { taskFile, runDir, workDir, report: path.join(runDir, 'report.md'), settingsFile: path.join(runDir, 'agy-settings.json'),
    outLog: path.join(runDir, 'stdout.log'), errLog: path.join(runDir, 'stderr.log') };

  const launcher = resolveAgent(o.agent);
  const { args, settings } = buildArgs(o, p);
  const fullArgs = launchArgs(launcher, args);
  if (o.dryRun) return { dryRun: true, cmd: launcher.cmd, args: fullArgs, settings };
  const lock = path.join(runDir, 'running.json');
  const marker = JSON.stringify({ pid: process.pid, started: new Date().toISOString() });
  try {
    fs.writeFileSync(lock, marker, { flag: 'wx' });
  } catch (e) {
    if (e.code === 'EEXIST') throw new UsageError(`run already started. Inspect ${lock} and active workers before recovery`);
    throw e;
  }
  try {
    return await execute(o, p, launcher, args, settings);
  } finally {
    // Never remove another invocation's marker.
    try { if (fs.readFileSync(lock, 'utf8') === marker) fs.unlinkSync(lock); } catch { /* inspect stale lock manually */ }
  }
}

// Run the agent once and wait for it, at most until `end` (ms since epoch). Logs hold the latest turn only.
async function runTurn(p, launcher, args, end) {
  const out = fs.openSync(p.outLog, 'w');
  let child, err;
  try {
    err = fs.openSync(p.errLog, 'w');
    child = spawn(launcher.cmd, launchArgs(launcher, args), { cwd: p.workDir, stdio: ['ignore', out, err],
      detached: !IS_WIN, windowsHide: true, windowsVerbatimArguments: !!launcher.viaCmd });
  } finally {
    fs.closeSync(out);
    if (err !== undefined) fs.closeSync(err);
  }

  let timedOut = false, timer, watchdog, deadline;
  const exitCode = await new Promise((resolve) => {
    timer = setTimeout(() => {
      timedOut = true;
      deadline = Date.now() + 4500;
      // A denied kill may never produce an exit event. Leave time for the final artifacts.
      watchdog = setTimeout(() => { child.unref(); resolve(124); }, 3000);
      killTree(child);
    }, Math.max(end - Date.now(), 1));
    child.on('error', (e) => {
      if (timedOut) { child.unref(); resolve(124); return; }
      fs.appendFileSync(p.errLog, `spawn error: ${e.message}\n`);
      resolve(127);
    });
    child.on('exit', (code, sig) => resolve(code ?? (sig ? 128 : 1)));
  });
  clearTimeout(timer);
  clearTimeout(watchdog);
  return { exitCode, timedOut, deadline };
}

async function execute(o, p, launcher, args, settings) {
  const { runDir, workDir } = p;
  if (settings) write(p.settingsFile, JSON.stringify(settings, null, 2));

  // Git refuses a repo owned by another OS account ("dubious ownership"; the Codex sandbox account can own .git).
  // Trust only this repo, only for this process tree.
  const top = findGitTop(workDir);
  if (top && !process.env.GIT_CONFIG_COUNT) {
    Object.assign(process.env, { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'safe.directory', GIT_CONFIG_VALUE_0: top.replace(/\\/g, '/') });
  }
  const before = top ? gitSnapshot(top) : null;
  if (before !== null) write(path.join(runDir, 'git-before.txt'), before.text);
  fs.rmSync(p.report, { force: true }); // Never accept a stale report after failed cleanup.

  const start = Date.now();
  const end = start + o.timeoutMin * 60_000;
  let { exitCode, timedOut, deadline } = await runTurn(p, launcher, args, end);

  // One denied tool ends a headless agy turn, usually with an empty answer. The session is intact, so continue it
  // with the same permissions and tell agy to work without that tool. All turns share the run's timeout.
  const recovered = { turns: 0, denied: [] };
  while (o.agent === 'agy' && exitCode === 0 && !timedOut && recovered.turns < MAX_RECOVERY_TURNS && Date.now() < end) {
    const raw = fs.readFileSync(p.outLog, 'utf8');
    const denied = deniedTurn(raw);
    const session = extractSessionId('agy', raw, '');
    if (!denied.length || !session) break;
    recovered.turns++;
    recovered.denied = [...new Set([...recovered.denied, ...denied])];
    for (const [log, name] of [[p.outLog, 'stdout'], [p.errLog, 'stderr']]) {
      fs.copyFileSync(log, path.join(runDir, `${name}.denied-${recovered.turns}.log`));
    }
    const message = `Your last turn ended without a report because this tool call was denied: ${denied.join(', ')}. It will be denied again, so do not repeat it. Continue the task in '${p.taskFile}' with the tools you are allowed to use. If a step is impossible without the denied call, skip it, name it in the report and finish the rest.`;
    const next = buildArgs({ ...o, resume: session, message }, p);
    ({ exitCode, timedOut, deadline } = await runTurn(p, launcher, next.args, end));
  }
  const minutes = Math.round((Date.now() - start) / 6000) / 10;

  const stdout = fs.readFileSync(p.outLog, 'utf8');
  const stderr = fs.readFileSync(p.errLog, 'utf8');
  if (o.agent === 'agy') write(p.report, normaliseAgy(stdout));
  if (!fs.existsSync(p.report) || fs.statSync(p.report).size === 0) {
    write(p.report, `STATUS: BLOCKED\nNo final report produced. See stdout.log / stderr.log.`);
  }
  const quota = detectQuota(o.agent, exitCode, stderr, stdout);
  const sessionId = extractSessionId(o.agent, stdout, stderr);

  const changed = [];
  let gitChecked = false;
  if (before !== null) {
    const after = gitSnapshot(top, deadline);
    if (after !== null) {
      gitChecked = true;
      write(path.join(runDir, 'git-after.txt'), after.text);
      const paths = [];
      for (const [name, entry] of after.entries) {
        const prev = before.entries.get(name);
        if (prev?.line === entry.line) {
          const same = prev.hash && entry.hash ? prev.hash === entry.hash : prev.stamp === entry.stamp;
          if (same) continue;
        }
        changed.push(entry.line);
        if (!entry.line.startsWith('??')) paths.push(name);
      }
      // Restored files and removed untracked files disappear from porcelain output.
      for (const [name, entry] of before.entries) {
        if (!after.entries.has(name)) {
          changed.push((fs.existsSync(path.join(top, name)) ? '   ' : ' D ') + entry.line.slice(3));
        }
      }
      const stat = paths.length ? git(top, ['--literal-pathspecs', 'diff', '--stat', '--', ...paths], deadline) || '' : '';
      write(path.join(runDir, 'diff-stat.txt'), `${stat}\n--- new/changed vs. before run ---\n${changed.join('\n')}\n`);
    }
  }

  const reportText = fs.readFileSync(p.report, 'utf8');
  const statusLine = findStatusLine(reportText);
  const status = parseStatus(statusLine);
  let code = timedOut ? 124 : quota ? 3 : exitCode !== 0 ? exitCode : status === 'BLOCKED' || status === 'UNKNOWN' ? 2 : 0;

  const meta = { version: VERSION, agent: o.agent, model: o.model || null, effort: o.effort || null, access: o.access, exit: exitCode,
    code, status, timedOut, quota, sessionId, ...tokenField(o.agent, stdout, stderr), resumed: o.resume || null, ...(recovered.turns ? { recovered } : {}), minutes, changed: changed.length, gitChecked, when: new Date(start).toISOString(), platform: process.platform };
  write(path.join(runDir, 'meta.json'), JSON.stringify(meta, null, 2));

  // One log line per run, in the project the agent worked on.
  try {
    const logDir = path.join(top || workDir, '.usta');
    fs.mkdirSync(logDir, { recursive: true });
    fs.appendFileSync(path.join(logDir, 'log.md'),
      `- ${meta.when} | ${path.basename(runDir)} | ${o.agent} ${o.model || 'default'}/${o.effort || 'default'} ${o.access} | ${status} | exit ${code} | ${minutes} min | ${changed.length} changed\n`);
  } catch { /* logging is best effort */ }

  return { ...meta, runDir, statusLine, changedList: changed, stderrTail: stderr.trim().split(/\r?\n/).slice(-5) };
}

export function summarise(r) {
  const lines = [`[${r.agent}] code=${r.code} exit=${r.exit} timedOut=${r.timedOut} minutes=${r.minutes} access=${r.access} model=${r.model || 'default'} effort=${r.effort || 'default'}`,
    r.statusLine];
  if (r.tokens?.total) lines.push(`reported tokens: ${r.tokens.total}`);
  if (r.recovered) lines.push(`recovered: ${r.recovered.turns} extra turn(s) after denied ${r.recovered.denied.join(', ')}; check the report for skipped steps`);
  if (r.quota) lines.push(`QUOTA/AUTH: ${r.quota} Stop using this agent for the session; tell the user.`);
  if (!r.gitChecked) lines.push('WARNING: no git snapshot, scope was NOT checked. Review changed files by hand.');
  if (r.sessionId && r.code !== 0) lines.push(`resume: add --resume ${r.sessionId} [--message "<what to do next>"] to continue this session`);
  lines.push(`changed entries: ${r.changed}`);
  for (const c of r.changedList.slice(0, 10)) lines.push(`  ${c}`);
  if (r.changed > 10) lines.push('  ... see diff-stat.txt');
  if (r.exit !== 0 && r.stderrTail.length) lines.push('--- stderr (last 5 lines) ---', ...r.stderrTail);
  lines.push(`run dir: ${r.runDir}`);
  return lines.join('\n');
}

const HELP = `usage: node delegate.mjs --agent codex|agy --run-dir <dir> [--access read|write] [--model <slug>]
       [--effort ${EFFORTS.join('|')}] [--timeout-min 30] [--work-dir <dir>] [--allow-commands <regex>]
       [--resume <session id> [--message <text>]] [--allow-urls github.com,raw.githubusercontent.com] [--no-sandbox] [--dry-run] [--json]`;

async function main() {
  let o;
  try { o = parseArgs(process.argv.slice(2)); } catch (e) { console.error(`${e.message}\n${HELP}`); process.exit(64); }
  if (o.help) { console.log(HELP); return; }
  if (o.version) { console.log(VERSION); return; }
  try {
    const r = await run(o);
    if (r.dryRun) { console.log(JSON.stringify(r, null, 2)); return; }
    console.log(o.json ? JSON.stringify(r, null, 2) : summarise(r));
    process.exitCode = r.code;
  } catch (e) {
    console.error(e instanceof UsageError ? `${e.message}\n${HELP}` : `delegate failed: ${e.message}`);
    process.exit(e instanceof UsageError ? 64 : 1);
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
