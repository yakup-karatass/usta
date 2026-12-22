import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export class PlanError extends Error {}

// Keep one independent verdict per run. Worker text is never evidence of acceptance.
const categories = ['implementation', 'ui', 'test', 'review', 'research', 'fix'];

function checkCategory(kind) {
  if (!categories.includes(kind)) throw new PlanError(`kind must be one of ${categories.join(', ')}`);
}

function checkSize(size) {
  if (size !== undefined && !['small', 'medium', 'large'].includes(size)) throw new PlanError('size must be small, medium or large');
}

function sample(project, id) {
  if (!/^[a-zA-Z0-9_.-]+$/.test(id) || /\.$/.test(id)) throw new PlanError('invalid run id');
  const file = path.join(project, '.usta', 'runs', id, 'meta.json');
  if (fs.existsSync(path.join(path.dirname(file), 'running.json'))) throw new PlanError('active or interrupted run');
  const input = fs.readFileSync(file, 'utf8');
  const m = JSON.parse(input);
  if (!['codex', 'agy'].includes(m.agent) || !['read', 'write'].includes(m.access) ||
      !Number.isFinite(Date.parse(m.when)) || (m.model != null && !/^[\w./:-]{1,120}$/.test(m.model))) {
    throw new PlanError('invalid run metadata');
  }
  return { meta: m, fingerprint: createHash('sha256').update(input).digest('hex') };
}

function validateOutcome(m, outcome) {
  if (!['pass', 'fail'].includes(outcome)) throw new PlanError('expected pass or fail');
  if (m.quota || m.code === 3 || m.resumed || m.timedOut || m.code === 124 || m.exit === 127) {
    throw new PlanError('exclude interrupted, resumed, launch and quota failures');
  }
  if (outcome === 'pass' && (m.code !== 0 || m.exit !== 0 || m.status !== 'DONE' || m.gitChecked !== true ||
      (m.access === 'read' && m.changed !== 0))) throw new PlanError('run is ineligible for a pass');
}

export function record(project, id, kind, outcome, size) {
  checkCategory(kind);
  checkSize(size);
  const { meta: m, fingerprint } = sample(project, id);
  validateOutcome(m, outcome);
  const dir = path.join(project, '.usta', 'feedback');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, id + '.json'), JSON.stringify({ when: m.when, kind, outcome, size, fingerprint }), { flag: 'wx' });
}

export function history(project, kind, now = Date.now()) {
  checkCategory(kind);
  const dir = path.join(project, '.usta', 'feedback');
  if (!fs.existsSync(dir)) return [];
  const groups = new Map();
  for (const file of fs.readdirSync(dir)) {
    if (!/^[\w.-]+\.json$/.test(file)) continue;
    try {
      const v = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
      if (v.kind !== kind || !['pass', 'fail'].includes(v.outcome)) continue;
      const age = now - Date.parse(v.when);
      if (!(age >= 0 && age <= 30 * 86400000)) continue;
      const { meta: m, fingerprint } = sample(project, file.slice(0, -5));
      if (m.when !== v.when || (v.fingerprint !== undefined && v.fingerprint !== fingerprint)) continue;
      checkSize(v.size);
      validateOutcome(m, v.outcome);
      const key = JSON.stringify([m.agent, m.model, m.access, v.size]);
      if (!groups.has(key)) groups.set(key, { ...(v.size && { size: v.size }), agent: m.agent, model: m.model || null, access: m.access, passed: 0, runs: 0, usage: [] });
      const row = groups.get(key);
      row.runs++;
      if (v.outcome === 'pass') row.passed++;
      if (Number.isSafeInteger(m.tokens?.total) && m.tokens.total > 0) row.usage.push(m.tokens.total);
    } catch { /* missing or malformed local history cannot guide a decision */ }
  }
  return [...groups.values()].map(({ usage, ...row }) => ({
    ...row, measured: usage.length,
    meanTokens: usage.length ? Math.round(usage.reduce((a, b) => a + b, 0) / usage.length) : null,
  })).sort((a, b) => b.runs - a.runs);
}

// A unit is an independently deliverable part, including Claude's. The host
// chooses the split. Never infer complexity from a prompt's language or length.
export function recommend({ kind, size, units = 2, author, models = {}, checks, samples = [] }) {
  checkCategory(kind);
  checkSize(size);
  if (!Number.isSafeInteger(units) || units < 1) throw new PlanError('--units must be a positive integer');
  if (author !== undefined && (kind !== 'review' || !['claude', 'codex', 'agy'].includes(author))) {
    throw new PlanError('--author is for review and must be claude, codex or agy');
  }
  if (kind === 'review' && !author) throw new PlanError('independent review needs --author');
  for (const [agent, model] of Object.entries(models)) {
    if (typeof model !== 'string' || !/^[a-z0-9][\w./:-]{0,119}$/i.test(model) ||
        (agent === 'agy' && /claude/i.test(model))) throw new PlanError(`invalid candidate model for ${agent}`);
  }

  const access = ['review', 'research'].includes(kind) ? 'read' : 'write';
  const result = (workers, reason) => ({ lead: 'claude', kind, access, workers, reason });
  if (kind !== 'review' && units === 1) return result([], 'one unit, keep it local');
  if (checks.some(c => ['node', 'git'].includes(c.name) && c.level === 'FAIL')) return result([], 'fix prerequisites');
  const healthy = name => checks.some(c => c.name === name && c.level === 'OK');
  const reserveAgy = checks.some(c => c.name === 'agy quota' && c.level === 'WARN');
  const order = ['ui', 'research'].includes(kind) ? ['agy', 'codex'] : ['codex', 'agy'];
  const candidates = order.filter(a => a !== author && healthy(a) && !(a === 'agy' && reserveAgy))
    .map(agent => {
      const model = models[agent] || null;
      const evidence = model && samples.find(s => s.agent === agent && s.model === model && s.access === access && s.size === size && s.runs >= 3);
      return { agent, model, evidence: evidence || null };
    });
  if (!candidates.length) return result([], author === 'claude' ? 'independent reviewer unavailable' :
    author ? 'Claude reviews the worker' : 'no eligible worker, continue locally');
  let reason = candidates.length === 1 ? 'only eligible worker' : 'task default';
  if (candidates.length === 2 && candidates.every(c => c.evidence)) {
    const [a, b] = candidates.map(c => c.evidence);
    const rate = s => (s.passed + 1) / (s.runs + 2);
    if (rate(a) !== rate(b)) {
      if (rate(b) > rate(a)) candidates.reverse();
      reason = 'verified pass rate (smoothed)';
    } else if (a.measured === a.runs && b.measured === b.runs && a.meanTokens !== b.meanTokens) {
      if (a.meanTokens > b.meanTokens) candidates.reverse();
      reason = 'equal quality, lower measured mean tokens';
    }
  }
  return result(candidates.slice(0, kind === 'review' ? 1 : units - 1), reason);
}

export function routeRequest(argv, rows, cwd) {
  const args = argv.filter(a => a !== '--json');
  const values = new Map();
  const allowed = ['--route', '--size', '--author', '--units', '--codex-model', '--agy-model'];
  for (let i = 0; i < args.length; i += 2) {
    if (!allowed.includes(args[i]) || !args[i + 1] || args[i + 1].startsWith('--') || values.has(args[i])) {
      throw new PlanError(`invalid or duplicate route option: ${args[i]}`);
    }
    values.set(args[i], args[i + 1]);
  }
  const kind = values.get('--route');
  const models = {};
  for (const name of ['codex', 'agy']) if (values.has('--' + name + '-model')) models[name] = values.get('--' + name + '-model');
  return recommend({ kind, size: values.get('--size'), units: Number(values.get('--units') ?? 2), author: values.get('--author'),
    models, checks: rows, samples: Object.keys(models).length === 2 ? history(cwd, kind) : [] });
}
