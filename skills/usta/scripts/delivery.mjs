// Optional, exact-file handoffs. The host still owns acceptance tests and integration.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const digest = data => createHash('sha256').update(data).digest('hex');

export function validateDelivery(task, byId, ErrorType) {
  const fail = message => { throw new ErrorType(`${task.id}: ${message}`); };
  if ('outputs' in task) {
    if (task.access !== 'write' || !task.worktree) fail('outputs require a dedicated write worktree');
    const names = task.outputs;
    if (!Array.isArray(names) || !names.length || new Set(names).size !== names.length) fail('expected unique outputs');
    for (const name of names) {
      if (typeof name !== 'string' || /[\\:*?"<>|\x00-\x1f]/.test(name) ||
          name.split('/').some(part => !part || /[. ]$|^\.(git|usta)$/i.test(part))) fail('invalid output path');
    }
  }
  if ('from' in task) {
    const source = byId.get(task.from);
    if (!source?.outputs || task.worktree || task.workDir || task.access !== 'read' || task.agent === source.agent) {
      fail('from requires a different, read-only worker and a producer with declared outputs');
    }
    task.dependsOn = [...new Set([...task.dependsOn, task.from])];
  }
}

function git(root, ...args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true,
    timeout: 10000, stdio: ['ignore', 'pipe', 'pipe'] });
}

function revision(root) {
  return git(root, 'rev-parse', 'HEAD').trim();
}

function edits(root) {
  // Disable rename detection so both paths are checked. Include new, unstaged and staged files.
  return git(root, 'status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all')
    .split('\0').filter(Boolean).map(entry => {
      if (entry[0] !== '?' && entry[0] !== ' ' && entry[1] !== ' ') {
        throw new Error(`divergent staged and working versions: ${entry.slice(3)}`);
      }
      return entry.slice(3);
    });
}

export function beginDelivery(root, project) {
  const base = revision(root);
  if (base !== revision(project)) throw new Error('producer HEAD differs from project HEAD');
  if (edits(root).length) throw new Error('producer tree has prior edits, inspect it or use a fresh id');
  return base;
}

export function delivery(root, names, base) {
  if (revision(root) !== base) throw new Error('worker changed HEAD');
  const changed = new Set(edits(root));
  for (const name of changed) if (!names.includes(name)) throw new Error(`undeclared change: ${name}`);
  const files = names.map(name => {
    if (!changed.has(name)) throw new Error(`missing new or changed output: ${name}`);
    let file = root;
    for (const part of name.split('/')) {
      file = path.join(file, part);
      if (fs.lstatSync(file).isSymbolicLink()) throw new Error(`symlink in output: ${name}`);
    }
    const stat = fs.statSync(file);
    if (!stat.isFile() || !stat.size) throw new Error(`empty or non-file output: ${name}`);
    if (stat.size > 16 * 1024 * 1024) throw new Error(`output exceeds 16 MiB: ${name}`);
    return { name, digest: digest(fs.readFileSync(file)), executable: Boolean(stat.mode & 0o111) };
  });
  return { base, files };
}

export function verifyDelivery(root, names, expected) {
  const actual = delivery(root, names, expected.base);
  if (JSON.stringify(actual.files) !== JSON.stringify(expected.files)) throw new Error('delivery changed after verification');
}

// Bind delivery to the exact brief and task. Only the host can request reuse.
// This detects drift, not malicious edits to local state.
export function taskDigest(project, task) {
  const brief = fs.readFileSync(path.join(project, '.usta', 'runs', task.id, 'task.md'));
  return digest(JSON.stringify([task, digest(brief)]));
}

export function saveDelivery(project, task, result, fingerprint) {
  if (taskDigest(project, task) !== fingerprint) throw new Error('brief changed during execution');
  const file = path.join(project, '.usta', 'runs', task.id, 'delivery.json');
  const receipt = { fingerprint, when: result.when, delivery: result.delivery };
  fs.writeFileSync(file, JSON.stringify(receipt), { flag: 'wx' });
}

export function reuseDelivery(project, task, workDir) {
  const dir = path.join(project, '.usta', 'runs', task.id);
  if (fs.existsSync(path.join(dir, 'running.json'))) throw new Error('active or interrupted run');
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'delivery.json'), 'utf8'));
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
  if (saved.fingerprint !== taskDigest(project, task)) throw new Error('task or brief changed');
  if (meta.when !== saved.when || meta.status !== 'DONE' || meta.code !== 0 || meta.exit !== 0 || meta.gitChecked !== true ||
      meta.agent !== task.agent || meta.access !== 'write') throw new Error('missing successful run evidence');
  if (revision(project) !== saved.delivery.base) throw new Error('project HEAD changed');
  verifyDelivery(workDir, task.outputs, saved.delivery);
  return { id: task.id, agent: task.agent, workDir, status: 'DONE', code: 0,
    delivery: saved.delivery, reused: true, minutes: 0, changed: 0, reason: 'reused verified files' };
}
