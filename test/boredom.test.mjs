import test from 'node:test';
import assert from 'node:assert/strict';

import { Boredom } from '../lib/boredom.js';
import { withRandom } from './helpers.mjs';

const midday = new Date(2026, 11, 17, 12, 0, 0).getTime();
const night = new Date(2026, 11, 17, 23, 30, 0).getTime();
const tuning = {
  boredom: {
    baseGrowth: 4.5,
    msgFactor: 0.7,
    toolFactor: 0.6,
    sameTypeCooldownMs: 3600000,
    toolWindowMs: 3600000,
    toolSecondAt: 5,
  },
  night: { startHour: 23, endHour: 7 },
};

test('Boredom.tick grows by 4.5 in the day, does not grow at night, capped at 100', () => {
  const b = { value: 10 };
  assert.equal(Boredom.tick(b, midday, 0, tuning), 4.5);
  assert.equal(b.value, 14.5);
  assert.equal(Boredom.tick(b, night, 0, tuning), 0);
  assert.equal(b.value, 14.5);
  const cap = { value: 99 };
  Boredom.tick(cap, midday, 0, tuning);
  assert.equal(cap.value, 100);
});

test('message and tool drops share one A cooldown and use separate factors', () => {
  const b = { value: 100, lastAAt: 0 };
  assert.equal(Boredom.drop(b, midday, 'msg', tuning), 30);
  assert.equal(b.value, 70);
  assert.equal(b.lastAAt, midday);
  assert.equal(Boredom.drop(b, midday + 3599999, 'tool', tuning), 0);
  assert.equal(Boredom.drop(b, midday + 3600000, 'tool', tuning), 28);
  assert.equal(b.value, 42);
});

test('A opens a turn window, the A turn itself does not count, and the 5th later turn fires B', () => {
  const b = { value: 100, lastAAt: 0 };
  Boredom.drop(b, midday, 'msg', tuning);
  Boredom.startCountWindow(b, midday);
  assert.equal(b.turnCount, 0);

  let r = Boredom.onTurnEnd(b, midday, false, tuning);
  assert.equal(r.b, 0);
  assert.equal(b.turnCount, 0);

  for (let i = 0; i < 4; i++) {
    r = Boredom.onTurnEnd(b, midday + 60000, true, tuning);
    assert.equal(r.b, 0);
    assert.equal(b.turnCount, i + 1);
  }
  r = Boredom.onTurnEnd(b, midday + 120000, true, tuning);
  assert.equal(r.fired, true);
  assert.equal(r.b, 28); // 100 -> A 70 -> B: 70 * 0.6 = 42
  assert.equal(b.value, 42);
  assert.equal(b.turnCount, 0);
  assert.equal(b.countStartAt, 0);
  assert.equal(b.lastAAt, midday + 120000);
});

test('a window past its deadline expires without firing B', () => {
  const b = { value: 100, countStartAt: midday - 3600001, turnCount: 4 };
  const r = Boredom.onTurnEnd(b, midday, true, tuning);
  assert.equal(r.expired, true);
  assert.equal(r.fired, false);
  assert.equal(b.value, 100);
  assert.equal(b.countStartAt, 0);
  assert.equal(b.turnCount, 0);
});

test('without an A window no turns are counted and B cannot fire', () => {
  const b = { value: 80, countStartAt: 0, turnCount: 0 };
  const r = Boredom.onTurnEnd(b, midday, true, tuning);
  assert.equal(r.turnCount, 0);
  assert.equal(r.b, 0);
  assert.equal(b.value, 80);
});

test('Boredom.shouldKnock starts at 50, is off at night, respects 45m, and knocks directly at 80+', () => {
  assert.equal(Boredom.shouldKnock({ value: 49.9 }, midday, tuning), false);
  assert.equal(Boredom.shouldKnock({ value: 90 }, night, tuning), false);
  assert.equal(Boredom.shouldKnock({ value: 90, lastRoll: midday - 1000 }, midday, tuning), false);
  const direct = { value: 80 };
  assert.equal(Boredom.shouldKnock(direct, midday, tuning), true);
  assert.equal(direct.lastRollHit, true);
  withRandom(0.01, () => {
    const hit = { value: 60 };
    assert.equal(Boredom.shouldKnock(hit, midday, tuning), true);
    assert.equal(hit.lastRollHit, true);
  });
  withRandom(0.99, () => {
    const miss = { value: 60 };
    assert.equal(Boredom.shouldKnock(miss, midday, tuning), false);
    assert.equal(miss.lastRollHit, false);
  });
});
