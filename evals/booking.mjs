// Deterministic, provider-neutral pilot. No CLI calls. Use a new directory per trial.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const [mode, folder] = process.argv.slice(2);
if (!folder || !['init', 'grade'].includes(mode)) throw new Error('booking.mjs init|grade <trial-directory>');
const root = path.resolve(folder);
const contract = `Implement three synchronous named exports using Node 18 ESM. No dependencies.
Only edit the assigned .mjs files. No commits, external calls, installs or changes to the contract.
Times are integer minutes, same day. Money is integer cents.

slots.mjs exports available(start,end,busy). start/end must be safe integers
0 <= start < end <= 1440. busy must be an array of [start,end] pairs obeying
the same bounds. Return false for invalid input or any overlap. Touching
endpoints do not overlap. Never mutate input.

fee.mjs exports fee(minutes,rate). minutes must be an integer 1..1440.
rate is a nonnegative safe integer per started 15 minutes. Return the product
of rate and the number of started blocks. Return null for invalid input or
unsafe product. Zero rate is valid.

booking.mjs exports book(start,end,busy,rate). Import and use the other two
functions. Return {ok:false,reason:"slot"} when unavailable, otherwise
{ok:false,reason:"fee"} for invalid fee or {ok:true,cents:<fee>} on success.
Slot errors take priority. No input mutation. Do not add other files.
`;
if (mode === 'init') {
  fs.mkdirSync(root);
  const write = (name, text) => {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text, { flag: 'wx' });
  };
  write('CONTRACT.md', contract);
  write('.gitignore', '.usta/\n');
  const tasks = [];
  for (const [id, agent] of [['slots', 'codex'], ['fee', 'agy']]) {
    write(id + '.mjs', '// implement ' + id + '\n');
    write(`.usta/runs/${id}/task.md`, `Read CONTRACT.md. Implement only ${id}.mjs in this working tree. No test command required. Report STATUS and unverified assumptions in 4 lines.`);
    tasks.push({ id, agent, access: 'write', worktree: true, outputs: [id + '.mjs'], timeoutMin: 3, allowCommands: '' });
  }
  write('booking.mjs', '// implement book\n');
  write('.usta/runs/review/task.md', 'Read CONTRACT.md and slots.mjs only. Check input validation and boundaries. No edits. Report STATUS and concrete defects in at most 6 lines.');
  tasks.push({ id: 'review', from: 'slots', agent: 'agy', timeoutMin: 3 });
  write('.usta/plan.json', JSON.stringify({ tasks }, null, 2));
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'inherit' });
  git('init', '-q');
  git('add', 'CONTRACT.md', '.gitignore', 'booking.mjs', 'slots.mjs', 'fee.mjs');
  git('-c', 'user.name=Usta Eval', '-c', 'user.email=eval@example.invalid', 'commit', '-qm', 'Booking pilot');
  console.log('Ready:', root);
} else {
  if (fs.readFileSync(path.join(root, 'CONTRACT.md'), 'utf8') !== contract) throw new Error('changed contract');
  const load = file => import(pathToFileURL(path.join(root, file + '.mjs')).href);
  const { book } = await load('booking');
  const { available } = await load('slots');
  const { fee } = await load('fee');
  const failures = [];
  let checks = 0;
  function check(fn, args, expected) {
    checks++;
    const original = structuredClone(args);
    try {
      if (isDeepStrictEqual(fn(...args), expected) && isDeepStrictEqual(args, original)) return;
    } catch { /* report the failing case and continue */ }
    failures.push({ check: checks, fn: fn.name, args: original });
  }
  for (const [start, end, busy, ok] of [
    [0, 1440, [], true], [5, 10, [[10, 15], [0, 5]], true], [5, 10, [[9, 12]], false],
    [5, 10, [[2, 6]], false], [5, 10, [[6, 8]], false], [5, 10, [[5, 10]], false],
    [4, 4, [], false], [8, 5, [], false], [-1, 10, [], false], [0, 1441, [], false],
    [1.5, 3, [], false], ['1', 3, [], false], [0, 10, null, false], [0, 10, [null], false],
    [0, 10, [[11, 11]], false], [0, 10, [[11, 14, 16]], false], [0, 10, [[11, 1441]], false],
  ]) {
    check(available, [start, end, busy], ok);
    check(book, [start, end, busy, -1], { ok: false, reason: ok ? 'fee' : 'slot' });
  }
  for (const [minutes, rate, cents] of [
    [1, 0, 0], [15, 3, 3], [16, 3, 6], [1440, 7, 672], [0, 2, null],
    [1.5, 2, null], [1441, 1, null], [15, -1, null], [15, 1.5, null], [15, '1', null],
    [15, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER], [16, Number.MAX_SAFE_INTEGER, null],
  ]) {
    check(fee, [minutes, rate], cents);
    if (Number.isInteger(minutes) && minutes > 0 && minutes <= 1440) {
      check(book, [0, minutes, [], rate], cents === null ? { ok: false, reason: 'fee' } : { ok: true, cents });
    }
  }
  console.log(JSON.stringify({ checks, passed: checks - failures.length, failures }));
  if (failures.length) process.exitCode = 1;
}
