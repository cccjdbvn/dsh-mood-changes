import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { MoodStore } from '../lib/store.js';
import { MoodLog } from '../lib/log.js';
import { tempDir, removeDir } from './helpers.mjs';

const silent = { info() {}, warn() {} };

test('MoodStore starts from defaults and round-trips saved state', async () => {
  const dir = tempDir();
  try {
    const store = new MoodStore(dir);
    const initial = await store.loadState();
    assert.equal(initial.missing.value, 0);
    assert.equal(initial.boredom.value, 0);
    assert.deepEqual(initial.queue, []);

    initial.missing.value = 42;
    initial.boredom.value = 7;
    initial.boredom.lastAAt = 123;
    initial.queue = Array.from({ length: 150 }, (_, i) => ({ i }));
    await store.saveState(initial);
    const loaded = await store.loadState();
    assert.equal(loaded.missing.value, 42);
    assert.equal(loaded.boredom.value, 7);
    assert.equal(loaded.boredom.lastAAt, 123);
    assert.equal(loaded.queue.length, 100);
    assert.equal(loaded.queue[0].i, 50);
  } finally {
    removeDir(dir);
  }
});

test('MoodStore drains queues and tolerates corrupt state', async () => {
  const dir = tempDir();
  try {
    const store = new MoodStore(dir);
    const state = await store.loadState();
    store.enqueue(state, { a: 1 });
    store.enqueue(state, { a: 2 });
    assert.deepEqual(store.drainQueue(state), [{ a: 1 }, { a: 2 }]);
    assert.deepEqual(state.queue, []);

    mkdirSync(join(dir, 'mood'), { recursive: true });
    writeFileSync(join(dir, 'mood', 'state.json'), '{broken', 'utf8');
    const fallback = await store.loadState();
    assert.equal(fallback.missing.value, 0);
    assert.equal(fallback.boredom.value, 0);
  } finally {
    removeDir(dir);
  }
});

test('MoodLog.dateFor uses the 04:00 local-day cutoff', () => {
  const before = new Date(2026, 11, 17, 3, 59, 59).getTime();
  const after = new Date(2026, 11, 17, 4, 0, 0).getTime();
  assert.equal(MoodLog.dateFor(before), '2026-12-16');
  assert.equal(MoodLog.dateFor(after), '2026-12-17');
  assert.equal(MoodLog.dateFor(new Date(2026, 0, 1, 3, 0, 0).getTime()), '2025-12-31');
});

test('MoodLog appends rows, sorts them by effective time, and creates the file', async () => {
  const dir = tempDir();
  try {
    const log = new MoodLog(dir);
    const ts = new Date(2026, 11, 17, 12, 0, 0).getTime();
    const earlier = new Date(2026, 11, 17, 11, 30, 0).getTime();
    await log.append({
      ts,
      block: '思念',
      emotion: '思念',
      delta: 0.5,
      reason: '测试',
      stateNote: '—',
    });
    await log.append({
      ts: earlier,
      block: '思念',
      emotion: '思念',
      delta: 0.2,
      reason: '更早',
      stateNote: '—',
    });
    const file = join(dir, 'room', '情绪日志', '2026-12-17.md');
    const content = readFileSync(file, 'utf8');
    assert.match(content, /# 2026-12-17 情绪日志/);
    assert.ok(content.indexOf('| 11:30 | 思念 | +0.2 |') < content.indexOf('| 12:00 | 思念 | +0.5 |'));
    assert.match(content, /\| 12:00 \| 思念 \| \+0\.5 \| 测试 \| — \| 12:00 \|/);
    const entries = await log.read('2026-12-17', '思念');
    assert.equal(entries.length, 2);
    assert.equal(entries[0].time, '11:30');
    assert.equal(entries[0].delta, 0.2);
  } finally {
    removeDir(dir);
  }
});

test('MoodLog appendBatch writes multiple blocks and date files', async () => {
  const dir = tempDir();
  try {
    const log = new MoodLog(dir);
    await log.appendBatch([
      { ts: new Date(2026, 11, 17, 12).getTime(), block: '思念', emotion: '思念', delta: 1, reason: 'a' },
      { ts: new Date(2026, 11, 17, 12).getTime(), block: '无聊', emotion: '无聊', delta: -2, reason: 'b' },
      { ts: new Date(2026, 11, 18, 5).getTime(), block: '思念', emotion: '思念', delta: 3, reason: 'c' },
    ]);
    const day1 = await log.read('2026-12-17');
    assert.deepEqual(day1.map((e) => e.block), ['思念', '无聊']);
    assert.equal((await log.read('2026-12-18', '思念')).length, 1);
    assert.equal((await log.read('2026-12-17', '无聊')).length, 1);
  } finally {
    removeDir(dir);
  }
});

test('MoodLog changeText mirrors the panel display contract', () => {
  assert.equal(MoodLog.changeText({ block: '思念', delta: 0.5 }), '思念+0.5');
  assert.equal(MoodLog.changeText({ block: '无聊', delta: -12 }), '无聊-12');
  assert.equal(MoodLog.changeText({ block: '状态', delta: 0 }), '—');
  assert.equal(MoodLog.changeText({ block: '思念', emotion: '回滚', delta: 0 }), '回滚+0');
});
