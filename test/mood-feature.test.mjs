import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { installMoodFeature } from '../lib/features/mood.js';
import { tempDir, removeDir, makeFakeCtx } from './helpers.mjs';

async function installFor(t) {
  const dir = tempDir('dsh-mood-feature-');
  const ctx = makeFakeCtx({
    webServer: {
      register(spec) {
        ctx.routes = ctx.routes || [];
        ctx.routes.push(spec);
        return () => {};
      },
    },
  });
  const feature = installMoodFeature(ctx, {
    worldDir: dir,
    tickIntervalMs: 900000,
    ownerNames: ['夏生'],
    targetSessionId: '',
    targetWorkspaceDir: '',
  });
  t.after(async () => {
    try {
      await feature?.dispose?.();
    } finally {
      ctx.dispose();
      removeDir(dir);
    }
  });
  await feature.ready;
  return { ctx, feature, dir, state: feature.getState() };
}

function message(ctx, text, kind, sessionId = 's1') {
  ctx.emit('session/event', { id: sessionId }, {
    type: 'user/message',
    data: { message: { content: text, source: { kind } } },
  });
}

function turnEnd(ctx, sessionId = 's1') {
  ctx.emit('session/event', { id: sessionId }, { type: 'turn/end' });
}

test('mood feature initializes the default state and registers panel routes', async (t) => {
  const { ctx, feature, state } = await installFor(t);
  assert.equal(state.missing.value, 0);
  assert.equal(state.boredom.value, 0);
  assert.ok(Array.isArray(state.queue));
  assert.ok(feature.store);
  assert.ok(feature.log);
  assert.ok(feature.ready);
  assert.deepEqual(
    (ctx.routes || []).map((r) => r.path).sort(),
    ['/dsh-mood-changes/log', '/dsh-mood-changes/state', '/dsh-mood-changes/tick'],
  );
});

test('desktop owner message drops missing x0.8 and boredom x0.7 and opens the A window', async (t) => {
  const { ctx, state } = await installFor(t);
  state.missing.value = 50;
  state.missing.lastHitAt = 0;
  state.boredom.value = 50;
  state.boredom.lastAAt = 0;
  const before = Date.now();
  message(ctx, '主人来了', 'user');
  assert.equal(state.missing.value, 40);
  assert.equal(state.boredom.value, 35);
  assert.ok(state.boredom.lastAAt >= before);
  assert.ok(state.boredom.countStartAt >= before);
  assert.equal(state.boredom.turnCount, 0);
});

test('QQ private owner message drops missing; group and non-owner do not', async (t) => {
  const { ctx, state } = await installFor(t);
  state.missing.value = 50;
  state.missing.lastHitAt = 0;
  state.boredom.lastAAt = Date.now();
  message(ctx, '[QQ · 私聊] 夏生：在吗', 'plugin:bridge-to-world');
  assert.equal(state.missing.value, 40);

  state.missing.value = 50;
  state.missing.lastHitAt = 0;
  message(ctx, '[QQ · 群聊 369050673] 夏生：群里', 'plugin:bridge-to-world');
  assert.equal(state.missing.value, 50);

  state.missing.value = 50;
  state.missing.lastHitAt = 0;
  message(ctx, '[QQ · 私聊] 别人：在吗', 'plugin:bridge-to-world');
  assert.equal(state.missing.value, 50);
});

test('empty human messages still count as a human turn without requiring text', async (t) => {
  const { ctx, state } = await installFor(t);
  const now = Date.now();
  state.boredom.value = 80;
  state.boredom.lastAAt = now;
  state.boredom.countStartAt = now;
  state.boredom.turnCount = 0;
  message(ctx, [{ type: 'image' }], 'user');
  turnEnd(ctx);
  assert.equal(state.boredom.turnCount, 1);
});

test('runtime-context and schedule messages do not count as B turns', async (t) => {
  const { ctx, state } = await installFor(t);
  const now = Date.now();
  state.boredom.value = 80;
  state.boredom.lastAAt = now;
  state.boredom.countStartAt = now;
  state.boredom.turnCount = 0;
  message(ctx, 'system prompt', 'runtime-context');
  turnEnd(ctx);
  assert.equal(state.boredom.turnCount, 0);
  message(ctx, 'scheduled task', 'schedule');
  turnEnd(ctx);
  assert.equal(state.boredom.turnCount, 0);
  message(ctx, 'real human', 'user');
  turnEnd(ctx);
  assert.equal(state.boredom.turnCount, 1);
});

test('five qualifying turns after A trigger B and refresh the A cooldown', async (t) => {
  const { ctx, state } = await installFor(t);
  const now = Date.now();
  state.boredom.value = 100;
  state.boredom.lastAAt = now;
  state.boredom.countStartAt = now;
  state.boredom.turnCount = 0;
  for (let i = 0; i < 5; i++) {
    message(ctx, `turn ${i}`, 'user');
    turnEnd(ctx);
  }
  assert.equal(state.boredom.value, 60);
  assert.equal(state.boredom.turnCount, 0);
  assert.equal(state.boredom.countStartAt, 0);
  assert.equal(state.boredom.lastAAt >= now, true);
});

test('a read tool result drops boredom and the A turn itself is not counted', async (t) => {
  const { ctx, state } = await installFor(t);
  state.boredom.value = 50;
  state.boredom.lastAAt = 0;
  state.boredom.countStartAt = 0;
  state.boredom.turnCount = 0;
  const scoped = { scope: { session: { id: 's1' } } };
  ctx.emitScoped('tools/result', scoped, { name: 'read' });
  assert.equal(state.boredom.value, 30);
  assert.ok(state.boredom.lastAAt > 0);
  assert.ok(state.boredom.countStartAt > 0);
  turnEnd(ctx);
  assert.equal(state.boredom.turnCount, 0);
});

test('bridge-qq-send does not count as a B turn while read does, and tool drop/cooldown is unchanged', async (t) => {
  const { ctx, state } = await installFor(t);
  const now = Date.now();
  state.boredom.value = 80;
  state.boredom.lastAAt = now;      // A cooldown active: no tool drop
  state.boredom.countStartAt = now;
  state.boredom.turnCount = 0;
  const scoped = { scope: { session: { id: 's1' } } };

  ctx.emitScoped('tools/result', scoped, { name: 'bridge-qq-send' });
  assert.equal(state.boredom.value, 80);
  turnEnd(ctx);
  assert.equal(state.boredom.turnCount, 0);

  ctx.emitScoped('tools/result', scoped, { name: 'read' });
  assert.equal(state.boredom.value, 80);
  turnEnd(ctx);
  assert.equal(state.boredom.turnCount, 1);

  // 冷却过后 bridge-qq-send 仍然走工具侧 A（降值、开窗、A 那一轮不计数）。
  state.boredom.lastAAt = 0;
  ctx.emitScoped('tools/result', scoped, { name: 'bridge-qq-send' });
  assert.equal(state.boredom.value, 48);
  assert.ok(state.boredom.lastAAt > 0);
  assert.equal(state.boredom.turnCount, 0);
  turnEnd(ctx);
  assert.equal(state.boredom.turnCount, 0);
});

test('dispose awaits pending store/log writes before resolving', async (t) => {
  const { ctx, feature, state, dir } = await installFor(t);
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const originalSave = feature.store.saveState.bind(feature.store);
  const originalAppendBatch = feature.log.appendBatch.bind(feature.log);
  const started = [];
  feature.store.saveState = async (s) => {
    started.push('save');
    await gate;
    return originalSave(s);
  };
  feature.log.appendBatch = async (entries) => {
    started.push('log');
    await gate;
    return originalAppendBatch(entries);
  };

  try {
    state.missing.value = 50;
    state.missing.lastHitAt = 0;
    message(ctx, '触发异步落盘', 'user');
    assert.ok(started.includes('save'));
    assert.ok(started.includes('log'));

    const disposing = feature.dispose();
    assert.equal(typeof disposing?.then, 'function');
    let settled = false;
    disposing.then(() => { settled = true; });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(settled, false, 'dispose must wait for pending writes');

    release();
    await disposing;
    assert.equal(settled, true);
    assert.equal(JSON.parse(readFileSync(join(dir, 'mood', 'state.json'), 'utf8')).missing.value, 40);
    assert.ok(existsSync(join(dir, 'room', '情绪日志')));
  } finally {
    release();
    // 让旧实现里尚未被等待的 fire-and-forget 写先跑完，避免红测试的清理自身撞车。
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
});

test('dispose removes session listeners; later messages no longer change state', async (t) => {
  const { ctx, feature, state } = await installFor(t);
  state.missing.value = 50;
  state.missing.lastHitAt = 0;
  feature.dispose();
  message(ctx, 'after dispose', 'user');
  assert.equal(state.missing.value, 50);
  turnEnd(ctx);
});
