import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { installMemoryFeature } from '../lib/features/memory.js';
import { localDate } from '../lib/memory-store.js';
import { tempDir, removeDir, makeFakeCtx } from './helpers.mjs';

function makeFixture() {
  const tmp = tempDir('dsh-memory-feature-');
  const root = join(tmp, '记忆');
  const wiki = join(tmp, '认识');
  const dir = join(root, '关系网', '主人');
  mkdirSync(dir, { recursive: true });
  mkdirSync(join(wiki, '_score'), { recursive: true });
  writeFileSync(join(dir, '.id'), 'rel-owner\n', 'utf8');
  writeFileSync(join(dir, '主人.md'), '# 主人\n\n> 概括：主人概括\n\n主人正文-唯一标记\n', 'utf8');
  writeFileSync(
    join(dir, 'score.json'),
    JSON.stringify({ score: 90, updated: localDate(), lastAdd: '', fixed: false }, null, 2),
    'utf8',
  );
  const otherDir = join(root, '关系网', '小陶');
  mkdirSync(otherDir, { recursive: true });
  writeFileSync(join(otherDir, '.id'), 'rel-xiaotao\n', 'utf8');
  writeFileSync(join(otherDir, '小陶.md'), '# 小陶\n\n> 概括：小陶概括\n', 'utf8');
  writeFileSync(
    join(otherDir, 'score.json'),
    JSON.stringify({ score: 60, updated: localDate(), lastAdd: '', fixed: false }, null, 2),
    'utf8',
  );
  writeFileSync(join(wiki, '边界.md'), '# 边界\n\n边界正文\n', 'utf8');
  return {
    tmp,
    root,
    wiki,
    subjectDir: dir,
    ownerPage: join(dir, '主人.md'),
    config: {
      memoryRoot: root,
      wikiRoot: wiki,
      tickPath: '',
      memoryTickIntervalMs: 60000,
      step: 10,
      cap: 100,
      initial: 50,
      thinAt: 40,
      titleAt: 20,
      summaryFile: '摘要.md',
      blockOrder: '关系网,想做的事,做事的手艺,读过的书,想明白的事',
      subOrder: '主人>汐涟>外人>很想做>想做>有想法>画画>工具>写法>说话>语音>三体>格林童话>别的>关于我',
    },
  };
}

function install(config) {
  const ctx = makeFakeCtx();
  const feature = installMemoryFeature(ctx, config);
  const stop = () => {
    feature?.dispose?.();
    ctx.dispose();
  };
  return { ctx, feature, stop };
}

test('startup runs the daily tick and writes 霸榜/摘要/该变薄了', (t) => {
  const f = makeFixture();
  const { ctx, feature, stop } = install(f.config);
  t.after(() => { stop(); removeDir(f.tmp); });
  assert.ok(feature);
  assert.ok(existsSync(join(f.root, '霸榜.md')));
  assert.ok(existsSync(join(f.root, '摘要.md')));
  assert.ok(existsSync(join(f.root, '该变薄了.md')));
  const top = readFileSync(join(f.root, '霸榜.md'), 'utf8');
  assert.ok(top.includes('主人正文-唯一标记'));
  assert.equal(ctx.emitCount('tools/result'), 1);
});

test('read/edit/write results bump memory and immediately rewrite top and summary', (t) => {
  const f = makeFixture();
  const { ctx, stop } = install(f.config);
  t.after(() => { stop(); removeDir(f.tmp); });
  assert.match(readFileSync(join(f.root, '霸榜.md'), 'utf8'), /关系网\/主人 · 90/);
  assert.match(readFileSync(join(f.root, '摘要.md'), 'utf8'), /\*\*主人\*\* · 90/);

  ctx.emit('tools/result', { name: 'read', arguments: { path: f.ownerPage } });
  assert.equal(JSON.parse(readFileSync(join(f.subjectDir, 'score.json'), 'utf8')).score, 100);
  assert.match(readFileSync(join(f.root, '霸榜.md'), 'utf8'), /关系网\/主人 · 100/);
  assert.match(readFileSync(join(f.root, '摘要.md'), 'utf8'), /\*\*主人\*\* · 100/);

  const otherPage = join(f.root, '关系网', '小陶', '小陶.md');
  ctx.emit('tools/result', { name: 'write', arguments: { path: otherPage } });
  assert.equal(JSON.parse(readFileSync(join(f.root, '关系网', '小陶', 'score.json'), 'utf8')).score, 70);
  assert.match(readFileSync(join(f.root, '霸榜.md'), 'utf8'), /关系网\/小陶 · 70/);
  assert.match(readFileSync(join(f.root, '摘要.md'), 'utf8'), /\*\*小陶\*\* · 70/);
});

test('same-day repeated result does not add twice', (t) => {
  const f = makeFixture();
  const { ctx, stop } = install(f.config);
  t.after(() => { stop(); removeDir(f.tmp); });
  ctx.emit('tools/result', { name: 'read', arguments: JSON.stringify({ path: f.ownerPage }) });
  ctx.emit('tools/result', { name: 'edit', arguments: { file_path: f.ownerPage } });
  assert.equal(JSON.parse(readFileSync(join(f.subjectDir, 'score.json'), 'utf8')).score, 100);
});

test('wiki_open bumps a wiki page score and cleans [[ ]]/.md', (t) => {
  const f = makeFixture();
  const { ctx, stop } = install(f.config);
  t.after(() => { stop(); removeDir(f.tmp); });
  writeFileSync(join(f.wiki, '新页.md'), '# 新页\n', 'utf8');
  ctx.emit('tools/result', { name: 'wiki_open', arguments: { title: '[[新页]]' } });
  const file = join(f.wiki, '_score', '新页.json');
  assert.ok(existsSync(file));
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).score, 60);
  ctx.emit('tools/result', { name: 'wiki_open', arguments: { page: '新页.md' } });
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).score, 60);
});

test('non-memory paths and grep/glob are ignored', (t) => {
  const f = makeFixture();
  const { ctx, stop } = install(f.config);
  t.after(() => { stop(); removeDir(f.tmp); });
  const unrelated = join(f.tmp, '别处', '主人.md');
  ctx.emit('tools/result', { name: 'read', arguments: { path: unrelated } });
  ctx.emit('tools/result', { name: 'grep', arguments: { path: f.ownerPage } });
  ctx.emit('tools/result', { name: 'glob', arguments: { path: f.ownerPage } });
  assert.equal(JSON.parse(readFileSync(join(f.subjectDir, 'score.json'), 'utf8')).score, 90);
});

test('empty memoryRoot returns null; disposal removes the tools/result listener', (t) => {
  const f = makeFixture();
  const ctx = makeFakeCtx();
  assert.equal(installMemoryFeature(ctx, { ...f.config, memoryRoot: '' }), null);
  assert.equal(ctx.emitCount('tools/result'), 0);

  const installed = install(f.config);
  t.after(() => { installed.stop(); ctx.dispose(); removeDir(f.tmp); });
  assert.equal(installed.ctx.emitCount('tools/result'), 1);
  installed.feature.dispose();
  assert.equal(installed.ctx.emitCount('tools/result'), 0);
  installed.ctx.emit('tools/result', { name: 'read', arguments: { path: f.ownerPage } });
  assert.equal(JSON.parse(readFileSync(join(f.subjectDir, 'score.json'), 'utf8')).score, 90);
});
