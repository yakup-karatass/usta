import test from 'node:test';
import assert from 'node:assert/strict';
import { total } from '../total.mjs';

test('orders of 100 or more get 10% off', () => {
  assert.equal(total([60, 40]), 90);
  assert.equal(total([150]), 135);
});
test('smaller orders pay full price', () => {
  assert.equal(total([99]), 99);
  assert.equal(total([]), 0);
});
