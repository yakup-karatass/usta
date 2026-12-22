import test from 'node:test';
import assert from 'node:assert/strict';
import { recommend, routeRequest, PlanError } from '../skills/usta/scripts/routing.mjs';

const checks = ['git', 'node', 'codex', 'agy'].map(name => ({ name, level: 'OK' }));
const models = { codex: 'code-1', agy: 'gemini-1' };
const choose = options => recommend({ checks, models, kind: 'implementation', ...options });
const pick = options => choose(options).workers.map(w => w.agent);
const low = [...checks, { name: 'agy quota', level: 'WARN' }];
const sample = (agent, passed = 4, meanTokens = 500) => ({
  agent, passed, runs: 4, measured: 4, meanTokens, model: models[agent], access: 'write',
});

test('route uses only independent units, avoids low quota and never recommends self review', () => {
  assert.deepEqual(pick({ units: 1 }), []);
  assert.deepEqual(pick({ units: 2 }), ['codex']);
  assert.deepEqual(pick({ units: 8 }), ['codex', 'agy']);
  assert.deepEqual(pick({ kind: 'research' }), ['agy']);
  assert.deepEqual(pick({ kind: 'ui', checks: low }), ['codex']);
  assert.deepEqual(pick({ kind: 'review', author: 'codex' }), ['agy']);
  assert.deepEqual(pick({ kind: 'review', author: 'agy' }), ['codex']);
  assert.match(choose({ kind: 'review', author: 'claude', checks: [] }).reason, /unavailable/);
  assert.deepEqual(pick({ checks: [{ name: 'git', level: 'FAIL' }, ...checks] }), []);
});

test('routing uses independently scored comparable models, with tokens only to break a tie', () => {
  const a = sample('codex', 2, 10);
  const b = sample('agy', 4, 100);
  assert.deepEqual(pick({ samples: [a, b] }), ['agy']);
  assert.deepEqual(pick({ samples: [a, { ...b, runs: 2, passed: 2 }] }), ['codex']);
  assert.deepEqual(pick({ samples: [a, { ...b, access: 'read' }] }), ['codex']);
  assert.deepEqual(pick({ samples: [a, b], models: { ...models, agy: 'gemini-2' } }), ['codex']);
  assert.deepEqual(pick({ samples: [a, b], models: {} }), ['codex']);
  assert.deepEqual(pick({ samples: [sample('codex'), b] }), ['agy']);
  assert.deepEqual(pick({ samples: [sample('codex'), { ...b, measured: 3 }] }), ['codex']);
});

test('routing refuses ambiguous requests and invented fields', () => {
  for (const args of [['review'], ['wrong'], ['ui', '--units', '0'], ['ui', '--units', '3.2'],
    ['ui', '--author', 'agy'], ['ui', '--agy-model', 'claude'], ['ui', '--route', 'fix'], ['fix', '--x']]) {
    assert.throws(() => routeRequest(['--route', ...args], checks, '.'), PlanError);
  }
});

test('history compares only the requested task size and drops altered verdict evidence', async t => {
  const { sandbox } = await import('./helpers.mjs');
  const { record, history } = await import('../skills/usta/scripts/routing.mjs');
  const { default: path } = await import('node:path');
  const { default: fs } = await import('node:fs');
  const { root } = sandbox(t);
  const args = ['--route', 'implementation', '--codex-model', models.codex, '--agy-model', models.agy];
  const when = new Date().toISOString();
  for (const size of ['small', 'large']) {
    for (const agent of ['codex', 'agy']) {
      for (let i = 0; i < 3; i++) {
        const id = size + agent + i;
        const dir = path.join(root, '.usta', 'runs', id);
        fs.mkdirSync(dir, { recursive: true });
        const meta = { when, access: 'write', agent, model: models[agent], gitChecked: true, exit: 0, code: 0, status: 'DONE' };
        fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta));
        const pass = (agent === 'codex') === (size === 'small');
        record(root, id, 'implementation', pass ? 'pass' : 'fail', size);
      }
    }
  }
  const route = size => routeRequest([...args, '--size', size], checks, root);
  assert.equal(route('small').workers[0].agent, 'codex');
  assert.equal(route('large').workers[0].agent, 'agy');
  assert.equal(routeRequest(args, checks, root).reason, 'task default');
  assert.throws(() => route('huge'), PlanError);
  assert.equal(history(root, 'implementation').length, 4);
  const edited = path.join(root, '.usta', 'runs', 'largeagy1', 'meta.json');
  const meta = JSON.parse(fs.readFileSync(edited));
  fs.writeFileSync(edited, JSON.stringify({ ...meta, tokens: { total: 99 } }));
  assert.equal(route('large').reason, 'task default');
});
