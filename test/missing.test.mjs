import test from 'node:test';
import assert from 'node:assert/strict';

import { Missing } from '../lib/missing.js';
import { withRandom } from './helpers.mjs';

const midday = new Date(2026, 11, 17, 12, 0, 0).getTime();
const night = new Date(2026, 11, 17, 23, 30, 0).getTime();
const tuning = { missing: { baseGrowth: 0.5, nightFactor: 0.4 }, night: { startHour: 23, endHour: 7 } };
const round = (n) => Math.round(n * 1000) / 1000;

test('Missing.tick grows by 0.5 in the day, 0.4x at night, capped at 100', () => {
  const day = { value: 10 };
  const r1 = Missing.tick(day, midday, 1, 0, tuning);
  assert.equal(day.value, 10.5);
  assert.equal(r1.delta, 0.5);
  assert.equal(r1.crossedThreshold, false);

  const n = { value: 10 };
  const r2 = Missing.tick(n, night, 1, 0, tuning);
  assert.equal(round(n.value), 10.2);
  assert.equal(round(r2.delta), 0.2);

  const cap = { value: 99.9 };
  Missing.tick(cap, midday, 1, 0, tuning);
  assert.equal(cap.value, 100);
});

test('crossing a threshold adds the tier bonus and reports the label', () => {
  withRandom(0.5, () => {
    const tier1 = { value: 29.9 };
    const r1 = Missing.tick(tier1, midday, 1, 0, tuning);
    assert.equal(round(tier1.value), 33.4);
    assert.equal(round(r1.delta), 3.5);
    assert.equal(r1.crossedThreshold, true);
    assert.equal(r1.thresholdLabel, '开始想');

    const tier2 = { value: 59.9 };
    const r2 = Missing.tick(tier2, midday, 1, 0, tuning);
    assert.equal(round(tier2.value), 66.4);
    assert.equal(round(r2.delta), 6.5);
    assert.equal(r2.thresholdLabel, '很想');

    const tier3 = { value: 79.9 };
    const r3 = Missing.tick(tier3, midday, 1, 0, tuning);
    assert.equal(round(tier3.value), 90.4);
    assert.equal(round(r3.delta), 10.5);
    assert.equal(r3.thresholdLabel, '熬着');
  });
});

test('Missing.drop honors the one-hour cooldown and the drop factor', () => {
  const m = { value: 80, lastHitAt: 0 };
  assert.equal(Missing.drop(m, midday, tuning), 16);
  assert.equal(m.value, 64);
  assert.equal(m.lastHitAt, midday);
  assert.equal(Missing.drop(m, midday + 1000, tuning), 0);
  assert.equal(m.value, 64);
});

test('Missing.shouldKnock skips below 30, skips at night, and knocks directly at 80+', () => {
  assert.equal(Missing.shouldKnock({ value: 29.9 }, midday, tuning), false);
  assert.equal(Missing.shouldKnock({ value: 90 }, night, tuning), false);
  const m = { value: 80 };
  assert.equal(Missing.shouldKnock(m, midday, tuning), true);
  assert.equal(m.lastRollHit, true);
  assert.equal(m.lastRoll, midday);
});

test('Missing.shouldKnock rolls once per 45 minutes and records hit/miss', () => {
  withRandom(0.1, () => {
    const hit = { value: 60 };
    assert.equal(Missing.shouldKnock(hit, midday, tuning), true);
    assert.equal(hit.lastRollHit, true);
    const again = { value: 60, lastRoll: midday - 1000 };
    assert.equal(Missing.shouldKnock(again, midday, tuning), false);
  });
  withRandom(0.99, () => {
    const miss = { value: 60 };
    assert.equal(Missing.shouldKnock(miss, midday, tuning), false);
    assert.equal(miss.lastRollHit, false);
    assert.equal(miss.lastRoll, midday);
  });
});

test('Missing tier boundaries and labels stay unchanged', () => {
  assert.deepEqual(
    [0, 29.9, 30, 59.9, 60, 79.9, 80, 100].map((v) => Missing.tier(v)),
    [0, 0, 1, 1, 2, 2, 3, 3],
  );
  assert.deepEqual([0, 1, 2, 3].map(Missing.tierLabel), ['平时', '开始想', '很想', '熬着']);
});
