#!/usr/bin/env node
// Usta report: summarise delegated runs of a project in Markdown, JSON, or HTML.
// Zero dependencies. Node >= 18. Windows, macOS, Linux.
//
//   node report.mjs [--project <dir>] [--runs <glob-like dir, default <project>/.usta/runs>]
//        [--format md|json|html] [--out <file>] [--since <ISO date>]

import { stripVTControlCharacters } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { VERSION } from './delegate.mjs';

export { VERSION };

const IS_WIN = process.platform === 'win32';
const FORMATS = ['md', 'json', 'html'];
const EN_DASH = '\u2013';

export class UsageError extends Error {}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/i;

export function parseIsoDate(value, flagName = '--since') {
  if (typeof value !== 'string' || !ISO_DATE_RE.test(value.trim())) {
    throw new UsageError(`${flagName} must be an ISO date (e.g. 2026-04-01 or 2026-04-01T12:00:00Z)`);
  }
  const trimmed = value.trim();
  const ms = Date.parse(trimmed);
  if (!Number.isFinite(ms)) {
    throw new UsageError(`${flagName} is not a valid date: ${value}`);
  }
  // Reject calendar rollovers such as 2026-02-31.
  const m = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) {
    const [, y, mo, d] = m.map(Number);
    const check = new Date(Date.UTC(y, mo - 1, d));
    if (check.getUTCFullYear() !== y || check.getUTCMonth() + 1 !== mo || check.getUTCDate() !== d) {
      throw new UsageError(`${flagName} is not a valid calendar date: ${value}`);
    }
  }
  return ms;
}

export function parseArgs(argv) {
  const o = { project: process.cwd(), runs: '', format: 'md', out: '', since: '' };
  const takes = {
    '--project': 'project',
    '--runs': 'runs',
    '--format': 'format',
    '--out': 'out',
    '--since': 'since',
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') o.help = true;
    else if (a === '--version') o.version = true;
    else if (takes[a]) {
      if (i + 1 >= argv.length) throw new UsageError(`${a} needs a value`);
      o[takes[a]] = argv[++i];
    } else {
      throw new UsageError(`unknown argument: ${a}`);
    }
  }
  if (o.help || o.version) return o;
  if (!FORMATS.includes(o.format)) {
    throw new UsageError(`--format must be one of ${FORMATS.join(', ')}`);
  }
  if (o.since) parseIsoDate(o.since, '--since');
  return o;
}

function isDirSafe(p) {
  try { return fs.statSync(p).isDirectory(); } catch { return false; }
}

function isFileSafe(p) {
  try { return fs.statSync(p).isFile(); } catch { return false; }
}

function globSegmentToRegex(seg) {
  const escaped = seg.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`, IS_WIN ? 'i' : '');
}

function splitGlobPattern(pattern, baseDir) {
  // Split preserving drive letters, POSIX root, and UNC prefixes.
  const norm = pattern.replace(/\\/g, '/');
  let rootPrefix = '';
  let rest = norm;

  if (/^\/\/[^/]+\/[^/]+/.test(norm)) {
    const m = norm.match(/^(\/\/[^/]+\/[^/]+)(?:\/(.*))?$/);
    rootPrefix = m[1].replace(/\//g, path.sep);
    rest = m[2] || '';
  } else if (/^[a-zA-Z]:\//.test(norm)) {
    rootPrefix = norm.slice(0, 2) + path.sep;
    rest = norm.slice(3);
  } else if (/^[a-zA-Z]:$/.test(norm)) {
    rootPrefix = norm + path.sep;
    rest = '';
  } else if (norm.startsWith('/')) {
    rootPrefix = path.sep;
    rest = norm.slice(1);
  }

  const parts = rest.split('/').filter((s) => s.length > 0);
  const firstGlob = parts.findIndex((s) => /[*?]/.test(s));
  const staticParts = firstGlob === -1 ? parts : parts.slice(0, firstGlob);
  const globParts = firstGlob === -1 ? [] : parts.slice(firstGlob);

  let staticBase;
  if (rootPrefix) {
    staticBase = staticParts.length ? path.join(rootPrefix, ...staticParts) : rootPrefix;
  } else {
    staticBase = staticParts.length ? path.resolve(baseDir, ...staticParts) : path.resolve(baseDir);
  }
  return { staticBase, globParts };
}

function expandGlob(pattern, baseDir, warn) {
  const { staticBase, globParts } = splitGlobPattern(pattern, baseDir);
  if (!isDirSafe(staticBase)) {
    warn(`warning: runs base directory not found: ${staticBase}`);
    return { baseDir: staticBase, dirs: [] };
  }
  const found = new Set();

  function walk(curDir, idx) {
    if (idx >= globParts.length) {
      if (isDirSafe(curDir)) found.add(path.resolve(curDir));
      return;
    }
    const seg = globParts[idx];
    const isLast = idx === globParts.length - 1;

    if (seg === '**') {
      // Match zero segments (stay in curDir) and recurse into subdirectories.
      walk(curDir, idx + 1);
      let entries;
      try { entries = fs.readdirSync(curDir, { withFileTypes: true }); } catch (e) {
        warn(`warning: cannot read directory ${curDir}: ${e.message}`);
        return;
      }
      for (const entry of entries) {
        const full = path.join(curDir, entry.name);
        if (entry.isDirectory() || (entry.isSymbolicLink() && isDirSafe(full))) {
          walk(full, idx);
        }
      }
      return;
    }

    let entries;
    try { entries = fs.readdirSync(curDir, { withFileTypes: true }); } catch (e) {
      warn(`warning: cannot read directory ${curDir}: ${e.message}`);
      return;
    }
    const re = globSegmentToRegex(seg);
    for (const entry of entries) {
      if (!re.test(entry.name)) continue;
      const full = path.join(curDir, entry.name);
      if (isLast) {
        if (entry.isDirectory() || (entry.isSymbolicLink() && isDirSafe(full))) {
          found.add(path.resolve(full));
        } else if (entry.name.toLowerCase() === 'meta.json' && (entry.isFile() || isFileSafe(full))) {
          found.add(path.resolve(curDir));
        }
      } else if (entry.isDirectory() || (entry.isSymbolicLink() && isDirSafe(full))) {
        walk(full, idx + 1);
      }
    }
  }

  walk(staticBase, 0);
  return { baseDir: staticBase, dirs: [...found].sort((a, b) => a.localeCompare(b, 'en')) };
}

function listPlainRunsDir(target, warn) {
  if (!fs.existsSync(target)) {
    warn(`warning: runs directory not found: ${target}`);
    return { baseDir: target, dirs: [] };
  }
  if (!isDirSafe(target)) {
    warn(`warning: runs path is not a directory: ${target}`);
    return { baseDir: target, dirs: [] };
  }
  let entries;
  try {
    entries = fs.readdirSync(target, { withFileTypes: true });
  } catch (e) {
    warn(`warning: cannot read runs directory ${target}: ${e.message}`);
    return { baseDir: target, dirs: [] };
  }
  const subdirs = [];
  for (const entry of entries) {
    const full = path.join(target, entry.name);
    if (entry.isDirectory() || (entry.isSymbolicLink() && isDirSafe(full))) {
      subdirs.push(path.resolve(full));
    }
  }
  if (subdirs.length > 0) {
    return { baseDir: target, dirs: subdirs.sort((a, b) => a.localeCompare(b, 'en')) };
  }
  if (isFileSafe(path.join(target, 'meta.json'))) {
    return { baseDir: path.dirname(target), dirs: [path.resolve(target)] };
  }
  return { baseDir: target, dirs: [] };
}

export function resolveRunDirs({ project = process.cwd(), runs = '', warn = defaultWarn } = {}) {
  const projectDir = path.resolve(project);
  if (!runs) {
    return listPlainRunsDir(path.join(projectDir, '.usta', 'runs'), warn);
  }
  const hasGlob = /[*?]/.test(runs);
  if (!hasGlob) {
    let target;
    if (path.isAbsolute(runs)) {
      target = path.resolve(runs);
    } else {
      const fromProject = path.resolve(projectDir, runs);
      const fromCwd = path.resolve(runs);
      target = fs.existsSync(fromProject) || !fs.existsSync(fromCwd) ? fromProject : fromCwd;
    }
    return listPlainRunsDir(target, warn);
  }

  let baseDir = projectDir;
  if (!path.isAbsolute(runs)) {
    const projSplit = splitGlobPattern(runs, projectDir);
    if (!isDirSafe(projSplit.staticBase)) {
      const cwdSplit = splitGlobPattern(runs, process.cwd());
      if (isDirSafe(cwdSplit.staticBase)) baseDir = process.cwd();
    }
  }
  return expandGlob(runs, baseDir, warn);
}

function defaultWarn(msg) {
  process.stderr.write(`${msg}\n`);
}

function stripBom(s) {
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
}

const SUMMARY_HEADER_RE = /^\s*(?:#{1,6}\s+\*{0,2}SUMMARY\*{0,2}\s*:?\s*$|\*{0,2}SUMMARY\*{0,2}\s*:\*{0,2}\s*(.*))$/i;
const STATUS_LINE_RE = /^\s*(?:#{1,6}\s+)?\*{0,2}STATUS\*{0,2}\s*:/i;
const KNOWN_SECTION_RE = /^\s*(?:#{1,6}\s+\S|\*{0,2}(?:STATUS|SUMMARY|CHANGED FILES|FILES CHANGED|COMMANDS RUN|OPEN ISSUES(?:\s*\/\s*RISKS)?|RISKS|VERIFICATION|TESTS|NEXT STEPS|NOTES|AGY ERROR|DIFF STAT|DELIVERABLES)\*{0,2}\s*:)/i;

export function extractSummary(reportText, maxChars = 160) {
  if (typeof reportText !== 'string' || !reportText.trim()) return '';
  const lines = stripBom(reportText).replace(/\r\n?/g, '\n').split('\n');
  const collected = [];

  let summaryIdx = -1;
  let inlineText = '';
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(SUMMARY_HEADER_RE);
    if (m) {
      summaryIdx = i;
      inlineText = (m[1] || '').trim();
      break;
    }
  }

  if (summaryIdx !== -1) {
    if (inlineText) collected.push(inlineText);
    for (let i = summaryIdx + 1; i < lines.length && collected.length < 2; i++) {
      const raw = lines[i];
      const trimmed = raw.trim();
      if (!trimmed) continue;
      if (KNOWN_SECTION_RE.test(raw)) break;
      collected.push(trimmed);
    }
  } else {
    for (let i = 0; i < lines.length && collected.length < 2; i++) {
      const raw = lines[i];
      const trimmed = raw.trim();
      if (!trimmed) continue;
      if (STATUS_LINE_RE.test(raw)) continue;
      if (KNOWN_SECTION_RE.test(raw)) break;
      collected.push(trimmed);
    }
  }

  const joined = collected.slice(0, 2).join('\n').trim();
  if (joined.length <= maxChars) return joined;
  return `${joined.slice(0, Math.max(0, maxChars - 1)).trimEnd()}\u2026`;
}

function nonNegFinite(v) {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;
}

function normaliseTokens(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const input = nonNegFinite(raw.input);
  const output = nonNegFinite(raw.output);
  let total = nonNegFinite(raw.total);
  if (total === null && (input !== null || output !== null)) {
    total = (input ?? 0) + (output ?? 0);
  }
  if (input === null && output === null && total === null) return null;
  return { input, output, total };
}

function normaliseStatus(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return 'UNKNOWN';
  const upper = raw.trim().toUpperCase();
  if (['DONE', 'PARTIAL', 'BLOCKED', 'UNKNOWN'].includes(upper)) return upper;
  return upper;
}

function finiteOrNull(v) {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function round1(n) {
  return Math.round(n * 10) / 10;
}

export function loadRuns({ project = process.cwd(), runs = '', since = '', warn = defaultWarn } = {}) {
  const sinceMs = since ? parseIsoDate(since, '--since') : null;
  const { baseDir, dirs } = resolveRunDirs({ project, runs, warn });
  const loaded = [];

  for (const runDir of dirs) {
    const rel = path.relative(baseDir, runDir).replace(/\\/g, '/');
    const id = rel && !rel.startsWith('..') ? rel : path.basename(runDir);
    const metaPath = path.join(runDir, 'meta.json');

    if (fs.existsSync(path.join(runDir, 'running.json'))) {
      warn(`warning: skipping ${id}: active or interrupted run`);
      continue;
    }
    let rawMeta;
    try {
      const content = fs.readFileSync(metaPath, 'utf8');
      rawMeta = JSON.parse(stripBom(content));
    } catch (e) {
      warn(`warning: skipping ${id}: unreadable or malformed meta.json (${e.message})`);
      continue;
    }

    if (!rawMeta || typeof rawMeta !== 'object' || Array.isArray(rawMeta)) {
      warn(`warning: skipping ${id}: meta.json must be a JSON object`);
      continue;
    }

    const whenRaw = typeof rawMeta.when === 'string' && rawMeta.when.trim() ? rawMeta.when.trim() : null;
    const whenMs = whenRaw ? Date.parse(whenRaw) : NaN;
    const hasValidWhen = Number.isFinite(whenMs);

    if (sinceMs !== null) {
      if (!hasValidWhen) {
        warn(`warning: skipping ${id}: missing or invalid 'when' timestamp for --since filter`);
        continue;
      }
      if (whenMs < sinceMs) continue;
    }

    let summary = '';
    const reportPath = path.join(runDir, 'report.md');
    let reportStatus = null;
    if (fs.existsSync(reportPath)) {
      try {
        const reportText = fs.readFileSync(reportPath, 'utf8');
        // Older meta.json files have no status: fall back to the report's own STATUS line.
        reportStatus = (reportText.match(/^\s*\**STATUS:?\**:?\s*(DONE|PARTIAL|BLOCKED)/mi) || [])[1] || null;
        summary = extractSummary(reportText, 160);
      } catch (e) {
        warn(`warning: could not read report.md for ${id}: ${e.message}`);
      }
    }

    const agent = typeof rawMeta.agent === 'string' && rawMeta.agent.trim() ? rawMeta.agent.trim() : 'unknown';
    const model = typeof rawMeta.model === 'string' && rawMeta.model.trim() ? rawMeta.model.trim() : null;
    const effort = typeof rawMeta.effort === 'string' && rawMeta.effort.trim() ? rawMeta.effort.trim() : null;
    const access = typeof rawMeta.access === 'string' && rawMeta.access.trim() ? rawMeta.access.trim() : null;
    const status = normaliseStatus(rawMeta.status ?? reportStatus);
    const exit = finiteOrNull(rawMeta.exit);
    const code = finiteOrNull(rawMeta.code) ?? exit;
    const timedOut = Boolean(rawMeta.timedOut) || code === 124;
    const quota = typeof rawMeta.quota === 'string' && rawMeta.quota.trim() ? rawMeta.quota.trim() : null;
    const sessionId = typeof rawMeta.sessionId === 'string' && rawMeta.sessionId.trim() ? rawMeta.sessionId.trim() : null;
    const resumed = typeof rawMeta.resumed === 'string'
      ? (rawMeta.resumed.trim() || null)
      : (rawMeta.resumed === true ? true : null);
    const minutes = finiteOrNull(rawMeta.minutes);
    const changed = finiteOrNull(rawMeta.changed);
    const gitChecked = typeof rawMeta.gitChecked === 'boolean' ? rawMeta.gitChecked : null;
    const platform = typeof rawMeta.platform === 'string' && rawMeta.platform.trim() ? rawMeta.platform.trim() : null;
    const version = typeof rawMeta.version === 'string' && rawMeta.version.trim() ? rawMeta.version.trim() : null;
    const tokens = normaliseTokens(rawMeta.tokens);

    const attention = [];
    if (status === 'BLOCKED' || status === 'PARTIAL') attention.push(status);
    else if (status === 'UNKNOWN') attention.push('status UNKNOWN');
    if (timedOut) attention.push('timed out');
    if (quota) attention.push(`quota: ${quota}`);
    else if (code === 3) attention.push('quota/auth error (exit 3)');
    if (code !== null && code !== 0 && code !== 2 && code !== 3 && code !== 124) {
      attention.push(`exit ${code}`);
    }

    loaded.push({
      id,
      runDir,
      when: hasValidWhen ? new Date(whenMs).toISOString() : whenRaw,
      _whenMs: hasValidWhen ? whenMs : Number.POSITIVE_INFINITY,
      agent,
      model,
      effort,
      access,
      status,
      exit,
      code,
      timedOut,
      quota,
      sessionId,
      resumed,
      minutes,
      changed,
      gitChecked,
      tokens,
      platform,
      version,
      summary,
      attention,
    });
  }

  loaded.sort((a, b) => {
    if (a._whenMs !== b._whenMs) return a._whenMs - b._whenMs;
    return a.id.localeCompare(b.id, 'en');
  });

  return loaded.map(({ _whenMs, ...run }) => run);
}

function emptyBucket() {
  return {
    runs: 0,
    done: 0,
    partial: 0,
    blocked: 0,
    unknown: 0,
    minutes: 0,
    changed: 0,
    _hasTokens: false,
    _hasInput: false,
    _hasOutput: false,
    _tokInput: 0,
    _tokOutput: 0,
    _tokTotal: 0,
  };
}

function addToBucket(bucket, run) {
  bucket.runs += 1;
  if (run.status === 'DONE') bucket.done += 1;
  else if (run.status === 'PARTIAL') bucket.partial += 1;
  else if (run.status === 'BLOCKED') bucket.blocked += 1;
  else bucket.unknown += 1;
  if (run.minutes !== null) bucket.minutes = round1(bucket.minutes + run.minutes);
  if (run.changed !== null) bucket.changed += run.changed;
  if (run.tokens) {
    bucket._hasTokens = true;
    if (run.tokens.input !== null) { bucket._hasInput = true; bucket._tokInput += run.tokens.input; }
    if (run.tokens.output !== null) { bucket._hasOutput = true; bucket._tokOutput += run.tokens.output; }
    if (run.tokens.total !== null) bucket._tokTotal += run.tokens.total;
  }
}

function finaliseBucket(bucket) {
  return {
    runs: bucket.runs,
    done: bucket.done,
    partial: bucket.partial,
    blocked: bucket.blocked,
    unknown: bucket.unknown,
    minutes: round1(bucket.minutes),
    changed: bucket.changed,
    tokens: bucket._hasTokens
      ? {
          input: bucket._hasInput ? bucket._tokInput : null,
          output: bucket._hasOutput ? bucket._tokOutput : null,
          total: bucket._tokTotal,
        }
      : null,
  };
}

export function buildReport(runs, { project = process.cwd(), since = '' } = {}) {
  const projectName = path.basename(path.resolve(project)) || project;
  const overall = emptyBucket();
  const agentMap = new Map();

  for (const run of runs) {
    addToBucket(overall, run);
    if (!agentMap.has(run.agent)) agentMap.set(run.agent, emptyBucket());
    addToBucket(agentMap.get(run.agent), run);
  }

  const byAgent = {};
  for (const name of [...agentMap.keys()].sort((a, b) => a.localeCompare(b, 'en'))) {
    byAgent[name] = finaliseBucket(agentMap.get(name));
  }

  const dated = runs.filter((r) => r.when && Number.isFinite(Date.parse(r.when)));
  const period = {
    start: dated.length ? dated[0].when : null,
    end: dated.length ? dated[dated.length - 1].when : null,
    since: since ? new Date(parseIsoDate(since, '--since')).toISOString() : null,
  };

  const needsAttention = runs
    .filter((r) => r.attention.length > 0)
    .map((r) => ({
      id: r.id,
      agent: r.agent,
      status: r.status,
      code: r.code,
      reasons: r.attention,
      summary: r.summary,
    }));

  return {
    project: projectName,
    period,
    runs,
    totals: {
      ...finaliseBucket(overall),
      byAgent,
    },
    needsAttention,
  };
}

function formatNumber(n) {
  if (n === null || n === undefined || !Number.isFinite(n)) return EN_DASH;
  const [intPart, decPart] = String(n).split('.');
  const withCommas = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return decPart !== undefined ? `${withCommas}.${decPart}` : withCommas;
}

function formatTokens(tokens) {
  if (!tokens || tokens.total === null || tokens.total === undefined) return EN_DASH;
  return formatNumber(tokens.total);
}

function formatIsoShort(iso) {
  if (!iso) return EN_DASH;
  return iso.replace(/\.\d{3}Z$/, 'Z');
}

function formatPeriodText(period) {
  let text;
  if (!period.start) text = EN_DASH;
  else if (period.start === period.end) text = formatIsoShort(period.start);
  else text = `${formatIsoShort(period.start)} ${EN_DASH} ${formatIsoShort(period.end)}`;
  if (period.since) text += ` (since ${formatIsoShort(period.since)})`;
  return text;
}

function formatModelEffort(run) {
  return `${run.model || 'default'}/${run.effort || 'default'}`;
}

function escapeMdCell(value) {
  return String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

export function formatMarkdown(report) {
  const lines = [];
  lines.push(`# Usta Run Report: ${report.project}`);
  lines.push('');
  const countLabel = `${report.totals.runs} ${report.totals.runs === 1 ? 'run' : 'runs'}`;
  lines.push(`**Period:** ${formatPeriodText(report.period)} (${countLabel})`);
  lines.push('');

  lines.push('## Runs');
  lines.push('');
  if (report.runs.length === 0) {
    lines.push('_No runs found._');
  } else {
    lines.push('| ID | Agent | Model / Effort | Access | Status | Exit | Min | Changed | Tokens | Resumed |');
    lines.push('| --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | --- |');
    for (const r of report.runs) {
      const exitVal = r.code !== null ? String(r.code) : EN_DASH;
      const minVal = r.minutes !== null ? String(r.minutes) : EN_DASH;
      const changedVal = r.changed !== null ? String(r.changed) : EN_DASH;
      const row = [
        r.id,
        r.agent,
        formatModelEffort(r),
        r.access || EN_DASH,
        r.status,
        exitVal,
        minVal,
        changedVal,
        formatTokens(r.tokens),
        r.resumed ? 'yes' : EN_DASH,
      ].map(escapeMdCell);
      lines.push(`| ${row.join(' | ')} |`);
    }
  }
  lines.push('');

  lines.push('## Totals by Agent');
  lines.push('');
  const agents = Object.keys(report.totals.byAgent);
  if (agents.length === 0) {
    lines.push('_No runs found._');
  } else {
    lines.push('| Agent | Runs | DONE | PARTIAL | BLOCKED | Minutes | Tokens |');
    lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: |');
    for (const name of agents) {
      const b = report.totals.byAgent[name];
      const row = [
        name,
        String(b.runs),
        String(b.done),
        String(b.partial),
        String(b.blocked),
        String(b.minutes),
        formatTokens(b.tokens),
      ].map(escapeMdCell);
      lines.push(`| ${row.join(' | ')} |`);
    }
    const t = report.totals;
    lines.push(`| **Total** | **${t.runs}** | **${t.done}** | **${t.partial}** | **${t.blocked}** | **${t.minutes}** | **${formatTokens(t.tokens)}** |`);
  }
  lines.push('');

  lines.push('## Needs attention');
  lines.push('');
  if (report.needsAttention.length === 0) {
    lines.push('None.');
  } else {
    for (const item of report.needsAttention) {
      const detail = item.summary ? ` ${EN_DASH} ${item.summary.replace(/\n/g, ' ')}` : '';
      lines.push(`- **${item.id}** (${item.agent}): ${item.reasons.join(', ')}${detail}`);
    }
  }
  lines.push('');

  lines.push('## Summaries');
  lines.push('');
  if (report.runs.length === 0) {
    lines.push('_No runs found._');
  } else {
    for (const r of report.runs) {
      if (!r.summary) {
        lines.push(`- **${r.id}** (${r.status}): ${EN_DASH}`);
      } else {
        const sLines = r.summary.split('\n');
        lines.push(`- **${r.id}** (${r.status}): ${sLines[0]}`);
        for (let i = 1; i < sLines.length; i++) {
          lines.push(`  ${sLines[i]}`);
        }
      }
    }
  }

  return `${lines.join('\n')}\n`;
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function statusClass(status) {
  if (status === 'DONE') return 'status-done';
  if (status === 'PARTIAL') return 'status-partial';
  if (status === 'BLOCKED') return 'status-blocked';
  return 'status-unknown';
}

function tokenTitleAttr(tokens) {
  if (!tokens) return '';
  const parts = [];
  if (tokens.input !== null) parts.push(`input: ${formatNumber(tokens.input)}`);
  if (tokens.output !== null) parts.push(`output: ${formatNumber(tokens.output)}`);
  return parts.length ? ` title="${escapeHtml(parts.join(', '))}"` : '';
}

export function formatHtml(report) {
  const esc = escapeHtml;
  const countLabel = `${report.totals.runs} ${report.totals.runs === 1 ? 'run' : 'runs'}`;
  const periodText = formatPeriodText(report.period);

  const runRows = report.runs.map((r) => {
    const exitVal = r.code !== null ? String(r.code) : EN_DASH;
    const minVal = r.minutes !== null ? String(r.minutes) : EN_DASH;
    const changedVal = r.changed !== null ? String(r.changed) : EN_DASH;
    return [
      '          <tr>',
      `            <th scope="row">${esc(r.id)}</th>`,
      `            <td>${esc(r.agent)}</td>`,
      `            <td><code>${esc(formatModelEffort(r))}</code></td>`,
      `            <td>${esc(r.access || EN_DASH)}</td>`,
      `            <td><span class="badge ${statusClass(r.status)}">${esc(r.status)}</span></td>`,
      `            <td class="num">${esc(exitVal)}</td>`,
      `            <td class="num">${esc(minVal)}</td>`,
      `            <td class="num">${esc(changedVal)}</td>`,
      `            <td class="num"${tokenTitleAttr(r.tokens)}>${esc(formatTokens(r.tokens))}</td>`,
      `            <td${typeof r.resumed === 'string' ? ` title="${esc(r.resumed)}"` : ''}>${esc(r.resumed ? 'yes' : EN_DASH)}</td>`,
      '          </tr>',
    ].join('\n');
  }).join('\n');

  const agents = Object.keys(report.totals.byAgent);
  const agentRows = agents.map((name) => {
    const b = report.totals.byAgent[name];
    return [
      '          <tr>',
      `            <th scope="row">${esc(name)}</th>`,
      `            <td class="num">${esc(b.runs)}</td>`,
      `            <td class="num">${esc(b.done)}</td>`,
      `            <td class="num">${esc(b.partial)}</td>`,
      `            <td class="num">${esc(b.blocked)}</td>`,
      `            <td class="num">${esc(b.minutes)}</td>`,
      `            <td class="num"${tokenTitleAttr(b.tokens)}>${esc(formatTokens(b.tokens))}</td>`,
      '          </tr>',
    ].join('\n');
  }).join('\n');

  const t = report.totals;
  const attentionHtml = report.needsAttention.length === 0
    ? '      <p class="muted">None.</p>'
    : `      <ul class="attention-list">\n${report.needsAttention.map((item) => {
        const detail = item.summary ? ` ${EN_DASH} ${esc(item.summary.replace(/\n/g, ' '))}` : '';
        return `        <li><strong>${esc(item.id)}</strong> (${esc(item.agent)}): ${esc(item.reasons.join(', '))}${detail}</li>`;
      }).join('\n')}\n      </ul>`;

  const summariesHtml = report.runs.length === 0
    ? '      <p class="muted">No runs found.</p>'
    : `      <ul class="summary-list">\n${report.runs.map((r) => {
        const body = r.summary
          ? r.summary.split('\n').map((l) => esc(l)).join('<br>')
          : esc(EN_DASH);
        return `        <li><strong>${esc(r.id)}</strong> <span class="badge ${statusClass(r.status)}">${esc(r.status)}</span><div class="summary-text">${body}</div></li>`;
      }).join('\n')}\n      </ul>`;

  const runsSectionBody = report.runs.length === 0
    ? '      <p class="muted">No runs found.</p>'
    : `      <div class="table-wrap" role="region" aria-labelledby="runs-heading" tabindex="0">
        <table>
          <caption>Delegated runs sorted chronologically</caption>
          <thead>
            <tr>
              <th scope="col">ID</th>
              <th scope="col">Agent</th>
              <th scope="col">Model / Effort</th>
              <th scope="col">Access</th>
              <th scope="col">Status</th>
              <th scope="col" class="num">Exit</th>
              <th scope="col" class="num">Min</th>
              <th scope="col" class="num">Changed</th>
              <th scope="col" class="num">Tokens</th>
              <th scope="col">Resumed</th>
            </tr>
          </thead>
          <tbody>
${runRows}
          </tbody>
        </table>
      </div>`;

  const totalsSectionBody = agents.length === 0
    ? '      <p class="muted">No runs found.</p>'
    : `      <div class="table-wrap" role="region" aria-labelledby="totals-heading" tabindex="0">
        <table>
          <caption>Totals grouped by agent</caption>
          <thead>
            <tr>
              <th scope="col">Agent</th>
              <th scope="col" class="num">Runs</th>
              <th scope="col" class="num">DONE</th>
              <th scope="col" class="num">PARTIAL</th>
              <th scope="col" class="num">BLOCKED</th>
              <th scope="col" class="num">Minutes</th>
              <th scope="col" class="num">Tokens</th>
            </tr>
          </thead>
          <tbody>
${agentRows}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">Total</th>
              <td class="num">${esc(t.runs)}</td>
              <td class="num">${esc(t.done)}</td>
              <td class="num">${esc(t.partial)}</td>
              <td class="num">${esc(t.blocked)}</td>
              <td class="num">${esc(t.minutes)}</td>
              <td class="num"${tokenTitleAttr(t.tokens)}>${esc(formatTokens(t.tokens))}</td>
            </tr>
          </tfoot>
        </table>
      </div>`;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Usta Run Report: ${esc(report.project)}</title>
  <style>
    :root {
      color-scheme: light dark;
      --bg: #ffffff;
      --surface: #f6f8fa;
      --text: #1f2328;
      --muted: #59636e;
      --border: #d0d7de;
      --row-hover: #f3f6f9;
      --done-bg: #dafbe1;
      --done-fg: #116329;
      --partial-bg: #fff8c5;
      --partial-fg: #7d4e00;
      --blocked-bg: #ffebe9;
      --blocked-fg: #a40e26;
      --unknown-bg: #eaeef2;
      --unknown-fg: #424a53;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #0d1117;
        --surface: #161b22;
        --text: #e6edf3;
        --muted: #8b949e;
        --border: #30363d;
        --row-hover: #1c2128;
        --done-bg: #122d1b;
        --done-fg: #56d364;
        --partial-bg: #2e2409;
        --partial-fg: #e3b341;
        --blocked-bg: #351418;
        --blocked-fg: #ff7b72;
        --unknown-bg: #21262d;
        --unknown-fg: #b1bac4;
      }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 2rem 1.25rem 3rem;
      background: var(--bg);
      color: var(--text);
      font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
      line-height: 1.5;
    }
    main { max-width: 1100px; margin: 0 auto; }
    h1 { margin: 0 0 0.35rem; font-size: 1.65rem; }
    h2 { margin: 2rem 0 0.75rem; font-size: 1.2rem; border-bottom: 1px solid var(--border); padding-bottom: 0.3rem; }
    .period { margin: 0 0 1.25rem; color: var(--muted); }
    .muted { color: var(--muted); }
    .table-wrap { overflow-x: auto; border: 1px solid var(--border); border-radius: 6px; }
    table { width: 100%; border-collapse: collapse; font-size: 0.92rem; }
    caption { text-align: left; padding: 0.5rem 0.75rem; font-size: 0.85rem; color: var(--muted); background: var(--surface); border-bottom: 1px solid var(--border); }
    th, td { padding: 0.5rem 0.75rem; text-align: left; border-bottom: 1px solid var(--border); vertical-align: top; }
    thead th { background: var(--surface); font-weight: 600; white-space: nowrap; }
    tbody tr:hover { background: var(--row-hover); }
    tbody tr:last-child th, tbody tr:last-child td { border-bottom: none; }
    tfoot th, tfoot td { background: var(--surface); font-weight: 600; border-top: 2px solid var(--border); border-bottom: none; }
    .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.85em; }
    .badge { display: inline-block; padding: 0.1rem 0.45rem; border-radius: 999px; font-size: 0.78rem; font-weight: 600; letter-spacing: 0.02em; }
    .status-done { background: var(--done-bg); color: var(--done-fg); }
    .status-partial { background: var(--partial-bg); color: var(--partial-fg); }
    .status-blocked { background: var(--blocked-bg); color: var(--blocked-fg); }
    .status-unknown { background: var(--unknown-bg); color: var(--unknown-fg); }
    .attention-list, .summary-list { padding-left: 1.25rem; margin: 0.5rem 0; }
    .attention-list li, .summary-list li { margin-bottom: 0.55rem; }
    .summary-text { margin-top: 0.15rem; color: var(--text); }
  </style>
</head>
<body>
  <main>
    <header>
      <h1>Usta Run Report: ${esc(report.project)}</h1>
      <p class="period"><strong>Period:</strong> ${esc(periodText)} (${esc(countLabel)})</p>
    </header>
    <section aria-labelledby="runs-heading">
      <h2 id="runs-heading">Runs</h2>
${runsSectionBody}
    </section>
    <section aria-labelledby="totals-heading">
      <h2 id="totals-heading">Totals by Agent</h2>
${totalsSectionBody}
    </section>
    <section aria-labelledby="attention-heading">
      <h2 id="attention-heading">Needs attention</h2>
${attentionHtml}
    </section>
    <section aria-labelledby="summaries-heading">
      <h2 id="summaries-heading">Summaries</h2>
${summariesHtml}
    </section>
  </main>
</body>
</html>
`;
}

export function formatJson(report) {
  return `${JSON.stringify(report, null, 2)}\n`;
}

export function runReport(options, { warn = defaultWarn } = {}) {
  const runs = loadRuns({
    project: options.project,
    runs: options.runs,
    since: options.since,
    warn,
  });
  const report = buildReport(runs, {
    project: options.project,
    since: options.since,
  });
  let output;
  if (options.format === 'json') output = formatJson(report);
  else if (options.format === 'html') output = formatHtml(report);
  else output = formatMarkdown(report);
  return { report, output };
}

// Produce a bounded, line-addressable excerpt. Keep only an error sample and
// the tail, even when the input is a single huge JSON line.
export async function compactLog(file) {
  if (!fs.statSync(file).isFile()) throw new UsageError('expected a regular log file');
  const errors = new Map(), tail = [], short = [];
  let number = 0, pending = '', clipped = false, following = false;
  const consume = () => {
    number++;
    const text = stripVTControlCharacters(pending).replace(/[\x00-\x1f\x7f]/g, ' ').trim()
      .replace(/\b(Bearer\s+|(?:token|password|api[_-]?key|secret)\s*[=:]\s*)[^\s,;]+/gi, '$1[redacted]');
    const chars = [...text];
    const line = chars.slice(0, 220).join('') + (clipped || chars.length > 220 ? '…' : '');
    pending = '';
    clipped = false;
    if (!line) return;
    if (number <= 15) short.push([line, number]);
    const passed = /^(?:✔|✓|ok\s+\d+\b|PASS\s)/i.test(line);
    const diagnostic = !passed && /\b(?:not ok|fail(?:ed|ure|ures)?|fatal|panic|exception|error|expected|actual|traceback|assertionerror|timeout|denied|ENOENT|EACCES)\b|[✗✖]|错误|エラー|hata\b/i.test(line);
    if ((diagnostic || (following && !passed)) && errors.size < 7 && !errors.has(line)) errors.set(line, number);
    following = diagnostic;
    tail.push([line, number]);
    if (tail.length > 8) tail.shift();
  };
  for await (const chunk of fs.createReadStream(file, { encoding: 'utf8' })) {
    const parts = chunk.split('\n');
    for (let i = 0; i < parts.length; i++) {
      if (i) consume();
      if (parts[i].length > 2048 - pending.length) clipped = true;
      pending += parts[i].slice(0, 2048 - pending.length);
    }
  }
  if (pending) consume();
  const lines = new Map(number <= 15 ? short : [...tail, ...errors]);
  const excerpt = [...lines].sort((a, b) => a[1] - b[1]).map(([line, n]) => `${n} | ${line}`);
  return [`Log excerpt: ${lines.size} of ${number} lines. Verify exit code separately.`, ...excerpt].join('\n') + '\n';
}

const HELP = `usage: node report.mjs --compact <log-file>
       node report.mjs [--project <dir>] [--runs <glob-like dir, default <project>/.usta/runs>]
       [--format md|json|html] [--out <file>] [--since <ISO date>]`;

async function main() {
  if (process.argv[2] === '--compact') {
    if (process.argv.length !== 4) throw new UsageError(HELP);
    process.stdout.write(await compactLog(process.argv[3]));
    return;
  }
  let o;
  try {
    o = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(`${e.message}\n${HELP}`);
    process.exit(64);
  }
  if (o.help) { console.log(HELP); return; }
  if (o.version) { console.log(VERSION); return; }

  try {
    const { output } = runReport(o);
    if (o.out) {
      const outPath = path.resolve(o.out);
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, output, 'utf8');
    } else {
      process.stdout.write(output);
    }
  } catch (e) {
    console.error(e instanceof UsageError ? `${e.message}\n${HELP}` : `report failed: ${e.message}`);
    process.exit(e instanceof UsageError ? 64 : 1);
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main().catch(e => {
  console.error(e.message);
  process.exitCode = e instanceof UsageError ? 64 : 1;
});
