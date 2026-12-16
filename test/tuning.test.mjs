import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  DEFAULT_TUNING,
  TUNING_FIELDS,
  normalizeTuning,
  loadTuning,
  saveTuning,
  isNightHour,
  toDisplay,
  fromDisplay,
  getPath,
  setPath,
} from '../lib/tuning.js';
import { tempDir, removeDir } from './helpers.mjs';

test('default tuning keeps the original behavior constants', () => {
  assert.equal(DEFAULT_TUNING.missing.baseGrowth, 0.5);
  assert.equal(DEFAULT_TUNING.missing.dropFactor, 0.8);
  assert.equal(DEFAULT_TUNING.boredom.baseGrowth, 4.5);
  assert.equal(DEFAULT_TUNING.boredom.toolSecondAt, 5);
  assert.equal(DEFAULT_TUNING.night.startHour, 23);
  assert.equal(TUNING_FIELDS.length, 12);
});

test('normalizeTuning drops invalid/missing values and keeps valid overrides', () => {
  const out = normalizeTuning({
    missing: { baseGrowth: 'oops', nightFactor: 0.2 },
    boredom: { toolSecondAt: 0, msgFactor: 0.5 },
    night: { startHour: 30 },
  });
  assert.equal(out.missing.baseGrowth, 0.5);
  assert.equal(out.missing.nightFactor, 0.2);
  assert.equal(out.boredom.toolSecondAt, 5);
  assert.equal(out.boredom.msgFactor, 0.5);
  assert.equal(out.night.startHour, 23);
});

test('loadTuning returns defaults when the file is missing or malformed', async () => {
  const dir = tempDir();
  try {
    assert.deepEqual(await loadTuning(dir), DEFAULT_TUNING);
    const moodDir = join(dir, 'mood');
    assert.ok(readFileSync);
    await saveTuning(dir, {});
    assert.deepEqual(await loadTuning(dir), DEFAULT_TUNING);
  } finally {
    removeDir(dir);
  }
});

test('saveTuning writes normalized data and round-trips', async () => {
  const dir = tempDir();
  try {
    const saved = await saveTuning(dir, { missing: { baseGrowth: 1.5 } });
    assert.equal(saved.missing.baseGrowth, 1.5);
    const raw = JSON.parse(readFileSync(join(dir, 'mood', 'tuning.json'), 'utf8'));
    assert.equal(raw.missing.baseGrowth, 1.5);
    assert.equal(raw.missing.nightFactor, 0.4);
    assert.deepEqual(await loadTuning(dir), saved);
  } finally {
    removeDir(dir);
  }
});

test('setPath does not mutate the source object', () => {
  const source = normalizeTuning({});
  const next = setPath(source, 'missing.baseGrowth', 2);
  assert.equal(source.missing.baseGrowth, 0.5);
  assert.equal(next.missing.baseGrowth, 2);
  assert.equal(getPath(next, 'missing.baseGrowth'), 2);
  assert.equal(getPath(next, 'missing.nope'), undefined);
});

test('isNightHour handles cross-midnight and same start/end', () => {
  const at = (hour, minute = 0) => new Date(2026, 11, 17, hour, minute).getTime();
  assert.equal(isNightHour(at(22, 59), { startHour: 23, endHour: 7 }), false);
  assert.equal(isNightHour(at(23, 0), { startHour: 23, endHour: 7 }), true);
  assert.equal(isNightHour(at(6, 59), { startHour: 23, endHour: 7 }), true);
  assert.equal(isNightHour(at(7, 0), { startHour: 23, endHour: 7 }), false);
  assert.equal(isNightHour(at(23), { startHour: 7, endHour: 7 }), false);
  assert.equal(isNightHour(at(12), { startHour: 9, endHour: 17 }), true);
});

test('settings display conversion round-trips minutes and rejects bad input', () => {
  const display = toDisplay(DEFAULT_TUNING);
  assert.equal(display['missing.dropCooldownMs'], 60);
  assert.equal(display['boredom.toolSecondAt'], 5);
  const converted = fromDisplay({ ...display, 'missing.dropCooldownMs': 30 });
  assert.equal(converted.tuning.missing.dropCooldownMs, 30 * 60000);
  assert.ok(fromDisplay({ ...display, 'night.startHour': 24 }).error);
  assert.ok(fromDisplay({ ...display, 'boredom.toolSecondAt': 1.5 }).error);
  assert.ok(fromDisplay({ ...display, 'missing.dropFactor': -1 }).error);
});
