import { spawn } from 'node:child_process';
import fs from 'node:fs';

export function fakeAgent(respond) {
  const env = process.env;
  const args = process.argv.slice(2);
  fs.writeFileSync(env.FAKE_ARGV, JSON.stringify(args));
  if (env.FAKE_FILE) fs.writeFileSync(env.FAKE_FILE, 'edited by the agent\n');
  if (env.FAKE_STDERR) process.stderr.write(env.FAKE_STDERR);
  if (env.FAKE_SLEEP) {
    // The descendant records its own PID so the test knows it actually started.
    fs.writeFileSync(env.FAKE_SLEEP + '.parent', String(process.pid));
    spawn(process.execPath, ['-e', [
      "require('node:fs').writeFileSync(process.env.FAKE_SLEEP + '.child', String(process.pid));",
      'setInterval(() => {}, 1000);',
    ].join('\n')], { stdio: 'ignore', windowsHide: true });
    setInterval(() => {}, 1000);
    return;
  }
  if (env.FAKE_DELAY) setTimeout(() => {}, Number(env.FAKE_DELAY));
  else respond(args, env);
  process.exitCode = Number(env.FAKE_EXIT || 0);
}
