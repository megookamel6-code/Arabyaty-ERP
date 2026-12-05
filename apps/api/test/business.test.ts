import test from 'node:test';
import assert from 'node:assert/strict';
import { assertCustodyAvailable, remainingOilKm, tripDistance } from '../src/business.js';

test('trip distance is strictly positive when new odometer advances', () => {
  assert.equal(tripDistance(1000, 1050), 50);
  assert.throws(() => tripDistance(1000, 999));
  assert.throws(() => tripDistance(1000, 1000));
});

test('custody rejects an expense greater than the available balance', () => {
  assert.doesNotThrow(() => assertCustodyAvailable(100, 70));
  assert.throws(() => assertCustodyAvailable(69.99, 70));
  assert.throws(() => assertCustodyAvailable(100, 0));
});

test('oil service distance never becomes negative', () => {
  assert.equal(remainingOilKm(5000, 48250, 45000), 1750);
  assert.equal(remainingOilKm(5000, 51000, 45000), 0);
});
