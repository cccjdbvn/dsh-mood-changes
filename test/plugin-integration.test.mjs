import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import * as plugin from '../index.js';
import { tempDir, removeDir, makeFakeCtx } from './helpers.mjs';

test('Config fills all original mood defaults and can be parsed', () => {
  const config = plugin.Config({});
  assert.equal(config.worldDir, '');
  assert.equal(config.tickIntervalMs, 900000);
  assert.deepEqual(config.ownerNames, []);
  assert.equal(config.targetSessionId, '');
  assert.equal(config.targetWorkspaceDir, '');
});

test('Config adds memory-score fields with the old defaults', () => {
  const config = plugin.Config({});
  assert.equal(config.memoryRoot, '');
  assert.equal(config.wikiRoot, '');
  assert.equal(config.tickPath, '');
  assert.equal(config.memoryTickIntervalMs, 60000);
  assert.equal(config.step, 10);
  assert.equal(config.cap, 100);
  assert.equal(config.initial, 50);
  assert.equal(config.thinAt, 40);
  assert.equal(config.titleAt, 20);
  assert.equal(config.summaryFile, '摘要.md');
  assert.match(config.blockOrder, /关系网/);
  assert.match(config.subOrder, /主人/);
});

test('facade exports the merged API and declares its services', () => {
  assert.deepEqual(plugin.inject, ['tools', 'timer', 'webServer']);
  assert.equal(typeof plugin.apply, 'function');
  assert.equal(typeof plugin.createStore, 'function');
  assert.equal(typeof plugin.ownerChannel, 'function');
  assert.equal(typeof plugin.ownerFromSource, 'function');
  assert.equal(typeof plugin.humanFromSource, 'function');
});

test('apply without worldDir/memoryRoot stays inactive without throwing', () => {
  const ctx = makeFakeCtx();
  const cleanup = plugin.apply(ctx, { worldDir: '', memoryRoot: '' });
  assert.equal(cleanup, undefined);
  assert.equal(ctx.emitCount('tools/result'), 0);
  assert.ok(ctx.logs.warn.some((line) => line.includes('inactive')));
  ctx.dispose();
});

test('apply with memoryRoot only writes memory outputs while mood is inactive', () => {
  const tmp = tempDir('dsh-plugin-memory-only-');
  const root = join(tmp, '记忆');
  const wiki = join(tmp, '认识');
  const dir = join(root, '关系网', '主人');
  mkdirSync(dir, { recursive: true });
  mkdirSync(join(wiki, '_score'), { recursive: true });
  writeFileSync(join(dir, '.id'), 'rel-owner\n', 'utf8');
  writeFileSync(join(dir, '主人.md'), '# 主人\n\n> 概括：主人概括\n\n主人正文\n', 'utf8');
  writeFileSync(
    join(dir, 'score.json'),
    JSON.stringify({ score: 80, updated: '2026-12-01', lastAdd: '', fixed: false }, null, 2),
    'utf8',
  );

  const ctx = makeFakeCtx();
  const config = plugin.Config({ memoryRoot: root, wikiRoot: wiki });
  const cleanup = plugin.apply(ctx, config);
  try {
    assert.equal(typeof cleanup, 'function');
    assert.ok(existsSync(join(root, '霸榜.md')));
    assert.ok(existsSync(join(root, '摘要.md')));
    assert.ok(existsSync(join(root, '该变薄了.md')));
    assert.equal(ctx.emitCount('session/event'), 0);
    assert.equal(ctx.emitCount('tools/result'), 1);
  } finally {
    cleanup?.();
    ctx.dispose();
    removeDir(tmp);
  }
});

test('cleanup is awaitable and flushes pending mood writes when mood is configured', async () => {
  const worldDir = tempDir('dsh-plugin-cleanup-');
  mkdirSync(join(worldDir, 'mood'), { recursive: true });
  writeFileSync(join(worldDir, 'mood', 'state.json'), JSON.stringify({
    missing: { value: 50, lastHitAt: 0 },
    boredom: { value: 50, lastAAt: 0 },
  }), 'utf8');
  const ctx = makeFakeCtx();
  const cleanup = plugin.apply(ctx, plugin.Config({ worldDir, ownerNames: ['夏生'] }));
  try {
    assert.equal(typeof cleanup, 'function');
    const started = Date.now();
    while (
      !ctx.logs.info.some((line) => line.includes('Initialized with worldDir'))
      && Date.now() - started < 2000
    ) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.ok(ctx.logs.info.some((line) => line.includes('Initialized with worldDir')));
    ctx.emit('session/event', { id: 's1' }, {
      type: 'user/message',
      data: { message: { content: '在吗', source: { kind: 'user' } } },
    });

    const pending = cleanup();
    assert.equal(typeof pending?.then, 'function');
    await pending;
    const saved = JSON.parse(readFileSync(join(worldDir, 'mood', 'state.json'), 'utf8'));
    assert.equal(saved.missing.value, 40);
    assert.equal(saved.boredom.value, 35);
    assert.ok(existsSync(join(worldDir, 'room', '情绪日志')));
  } finally {
    // 旧实现 cleanup 返回 undefined：留一点时间让未等待的异步写收尾，避免红测试清理撞车。
    await new Promise((resolve) => setTimeout(resolve, 50));
    ctx.dispose();
    removeDir(worldDir);
  }
});

test('mood routes are state/log/tick only; settings config APIs are gone', async () => {
  const worldDir = tempDir('dsh-plugin-routes-');
  const routes = [];
  const ctx = makeFakeCtx({
    webServer: {
      register(spec) {
        routes.push(spec);
        return () => {};
      },
    },
  });
  const cleanup = plugin.apply(ctx, plugin.Config({ worldDir }));
  try {
    const paths = routes.map((r) => r.path).sort();
    assert.deepEqual(paths, [
      '/dsh-mood-changes/log',
      '/dsh-mood-changes/state',
      '/dsh-mood-changes/tick',
    ]);
    assert.ok(!paths.includes('/dsh-mood-changes/config'));
    assert.ok(!paths.includes('/dsh-mood-changes/tuning'));
    assert.ok(!existsSync(new URL('../lib/config-api.js', import.meta.url)));
  } finally {
    await cleanup?.();
    ctx.dispose();
    removeDir(worldDir);
  }
});

test('package files include the new nested lib modules and merged client', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.ok(pkg.files.includes('lib/**/*.js'));
  assert.ok(pkg.files.includes('client.js'));
  assert.equal(pkg.dsh.client.platform, 'web');
});
