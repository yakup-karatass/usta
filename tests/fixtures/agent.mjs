import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

// Fanout runs multiple delegates with the same environment. Use each brief
// for its own response and record the interval in that task's run directory.
async function fanoutTask(args, env) {
  const output = args.includes('-o') ? '-o' : '--settings';
  const run = path.dirname(args[args.indexOf(output) + 1]);
  const { status = 'DONE', exit = 0, waitFor, tokens, files, expectFile } = JSON.parse(fs.readFileSync(path.join(run, 'task.md'), 'utf8'));
  for (const [name, text] of Object.entries(files || {})) {
    fs.mkdirSync(path.dirname(name), { recursive: true });
    fs.writeFileSync(name, text);
  }
  if (expectFile && fs.readFileSync(expectFile[0], 'utf8') !== expectFile[1]) throw new Error('unexpected input');
  env.FAKE_ARGV = path.join(run, 'args.json');
  env.FAKE_REPORT = 'STATUS: ' + status;
  env.FAKE_EXIT = String(exit);
  if (tokens) env.FAKE_STDERR = 'tokens used\n' + tokens;
  const start = Date.now();
  fs.writeFileSync(path.join(run, 'started'), String(start));
  process.on('exit', () => {
    fs.writeFileSync(path.join(run, 'timing.json'), JSON.stringify({ start, end: Date.now(), cwd: process.cwd() }));
  });
  if (waitFor) {
    const peer = path.join(run, '..', waitFor, 'started');
    while (!fs.existsSync(peer)) {
      if (Date.now() - start > 5000) throw new Error('waiting for ' + waitFor);
      await delay(20);
    }
    // Leave a window for an erroneously launched third worker to show up.
    await delay(300);
  }
}

export async function fakeAgent(respond) {
  const env = process.env;
  const args = process.argv.slice(2);
  const agent = path.basename(process.argv[1], '.mjs');
  if (args[0] === '--version') return console.log(agent + ' 1.0');
  if (agent === 'codex' && args.join(' ') === 'login status') {
    process.exitCode = Number(env.FAKE_LOGIN_EXIT || 0);
    return console.error(process.exitCode ? 'Not logged in' : 'Logged in');
  }
  if (agent === 'agy' && args[0] === 'models') return console.log('model-a\tFirst\nmodel-b\tSecond');
  if (env.FAKE_FANOUT) await fanoutTask(args, env);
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
