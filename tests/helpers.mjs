import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const local = file => fileURLToPath(new URL(file, import.meta.url));

export function sandbox(t) {
  // realpath: on macOS the temp dir is a symlink (/var -> /private/var) and scripts print resolved paths.
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'usta-tests-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  // Keep the caller's Git index, config, hooks and agent overrides out of these runs.
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(GIT_|FAKE_|USTA_(CODEX|AGY)_BIN$)/i.test(key)) delete env[key];
  }
  Object.assign(env, {
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(root, 'empty.gitconfig'),
    USTA_CODEX_BIN: local('./fixtures/codex.mjs'), USTA_AGY_BIN: local('./fixtures/agy.mjs'),
  });
  return { root, env };
}

export function initRepo(work, env) {
  const git = (...args) => execFileSync('git', args, { cwd: work, env, encoding: 'utf8', windowsHide: true });
  git('init', '-q');
  fs.writeFileSync(path.join(work, '.gitignore'), '.usta/\n');
  fs.writeFileSync(path.join(work, 'tracked.txt'), 'original\n');
  fs.writeFileSync(path.join(work, 'existing.txt'), 'original\n');
  git('add', '.');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'initial');
  return git;
}
