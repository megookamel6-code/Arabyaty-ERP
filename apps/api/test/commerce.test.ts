import test from 'node:test';
import assert from 'node:assert/strict';
import { calculatePhysicalQuantity } from '../src/commerce.js';

test('sack quantities preserve product-specific physical weight', () => {
  assert.deepEqual(calculatePhysicalQuantity(3, 'sack', 40), { weightKg: 120, sackEquivalent: 3 });
  assert.equal(calculatePhysicalQuantity(2, 'sack', 25).weightKg, 50);
});

test('ton quantities use metric tons and calculate fractional sack equivalents without rounding', () => {
  const quantity = calculatePhysicalQuantity(0.25, 'ton', 40);
  assert.equal(quantity.weightKg, 250);
  assert.equal(quantity.sackEquivalent, 6.25);
});

test('physical quantities reject fractional sacks, excess ton precision, and invalid values', () => {
  assert.throws(() => calculatePhysicalQuantity(1.5, 'sack', 40));
  assert.throws(() => calculatePhysicalQuantity(0.0001, 'ton', 40));
  assert.throws(() => calculatePhysicalQuantity(0, 'ton', 40));
});
