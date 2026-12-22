// Offline routing contract. Inputs represent a host's work split and synthetic
// preflight signals. This measures policy behavior, not model understanding.
import { recommend } from '../skills/usta/scripts/routing.mjs';

const models = { codex: 'code-a', agy: 'gemini-a' };
const healthy = ['node', 'git', 'codex', 'agy'].map(name => ({ name, level: 'OK' }));
const low = [...healthy, { name: 'agy quota', level: 'WARN' }];
const one = name => healthy.filter(c => c.name !== name);
const sample = (agent, passed, meanTokens, extras) => ({
  agent, model: models[agent], access: 'write', runs: 5, passed, measured: 5, meanTokens, ...extras,
});
const pair = extras => [sample('codex', 3, 1800), sample('agy', 5, 2400, extras)];
const cases = [
  ['one CSS fix', { kind: 'ui', units: 1 }, ''],
  ['one indivisible refactor', { units: 1 }, ''],
  ['API and integration', {}, 'codex'],
  ['design and host wiring', { kind: 'ui' }, 'agy'],
  ['docs review and synthesis', { kind: 'research' }, 'agy'],
  ['separate integration, API and data layer', { units: 3 }, 'codex,agy'],
  ['more work than CLIs', { units: 6 }, 'codex,agy'],
  ['Codex is signed out', { checks: one('codex') }, 'agy'],
  ['agy missing', { kind: 'ui', checks: one('agy') }, 'codex'],
  ['no workers', { checks: healthy.slice(0, 2) }, ''],
  ['low quota during split', { checks: low, units: 3 }, 'codex'],
  ['independent Codex review', { kind: 'review', author: 'codex' }, 'agy'],
  ['independent agy review', { kind: 'review', author: 'agy' }, 'codex'],
  ['host reviews when peer reserved', { kind: 'review', author: 'codex', checks: low }, ''],
  ['enough task history', { samples: pair() }, 'agy'],
  ['sparse task history', { samples: pair({ runs: 2, passed: 2, measured: 2 }) }, 'codex'],
  ['model updated', { samples: pair({ model: 'gemini-old' }) }, 'codex'],
  ['different complexity', { samples: pair({ size: 'large' }) }, 'codex'],
  ['comparable price signal', { samples: [sample('codex', 4, 2000), sample('agy', 4, 1500)] }, 'agy'],
  ['usage incomplete', { samples: [sample('codex', 4, 2000), sample('agy', 4, 1500, { measured: 1 })] }, 'codex'],
];
const failures = [];
for (const [name, config, expected] of cases) {
  const route = recommend({ kind: 'implementation', models, checks: healthy, ...config });
  const actual = route.workers.map(w => w.agent).join(',');
  if (route.lead !== 'claude' || actual !== expected) failures.push({ name, expected, actual });
}
console.log(JSON.stringify({ suite: 'offline routing', total: cases.length, passed: cases.length - failures.length, failures }));
if (failures.length) process.exitCode = 1;
