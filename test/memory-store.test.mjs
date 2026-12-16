import test from 'node:test';
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';

import {
  createMemoryStore,
  localDate,
  daysBetween,
  pickTitle,
} from '../lib/memory-store.js';
import { tempDir, removeDir } from './helpers.mjs';

const silent = { info() {}, warn() {} };

function ymd(date) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

function addSubject(root, block, sub, {
  id,
  score,
  body,
  file,
  fixed = false,
  updated = localDate(),
}) {
  const dir = join(root, block, sub);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, '.id'), `${id || `${block}-${sub}`}\n`, 'utf8');
  writeFileSync(join(dir, file || `${sub}.md`), body, 'utf8');
  writeFileSync(
    join(dir, 'score.json'),
    JSON.stringify({ score, updated, lastAdd: '', fixed }, null, 2),
    'utf8',
  );
}

function fixture() {
  const tmp = tempDir('dsh-memory-store-');
  const root = join(tmp, '记忆');
  const wiki = join(tmp, '认识');
  mkdirSync(root, { recursive: true });
  mkdirSync(join(wiki, '_score'), { recursive: true });

  const today = localDate();
  const make = (block, sub, score, extra = {}) => addSubject(root, block, sub, {
    score,
    body: `# ${sub}\n\n> 概括：概括-${sub}\n\n正文-${sub}\n`,
    ...extra,
  });

  make('关系网', '主人', 80, {
    id: 'rel-owner',
    fixed: true,
    updated: '2026-12-01',
    body: '# 主人\n\n> 位置：位置-主人\n> 概括：概括-主人\n\n正文-主人\n\n## 正文里的小标题\n\n主人正文第二段\n',
  });
  make('关系网', '小陶', 60);
  make('想做的事', '很想做', 60);
  make('想做的事', '想做', 50);
  make('做事的手艺', '工具', 70, {
    id: 'craft-tool',
    file: '工具教训.md',
    body: '# 工具教训\n\n> 位置：位置-工具\n\n正文-工具\n',
  });
  make('读过的书', '三体', 60);
  make('读过的书', '红楼梦', 65);
  make('读过的书', '别的', 30);
  make('想明白的事', '关于我', 60);
  make('过日子', '作息', 60);
  make('过日子', '三餐', 60);
  make('过日子', '屋子', 60);
  make('过日子', '心绪', 55);

  writeFileSync(join(wiki, '边界.md'), '# 边界\n\n边界正文\n', 'utf8');
  writeFileSync(join(wiki, '目录.md'), '# 目录\n', 'utf8');
  writeFileSync(
    join(wiki, '_score', '边界.json'),
    JSON.stringify({ score: 90, updated: today, lastAdd: '', fixed: false }, null, 2),
    'utf8',
  );

  const config = {
    memoryRoot: root,
    wikiRoot: wiki,
    tickPath: '',
    tickIntervalMs: 60000,
    memoryTickIntervalMs: 60000,
    step: 10,
    cap: 100,
    initial: 50,
    thinAt: 40,
    titleAt: 20,
    summaryFile: '摘要.md',
    blockOrder: '关系网,想做的事,做事的手艺,读过的书,想明白的事',
    subOrder: '主人>汐涟>外人>很想做>想做>有想法>画画>工具>写法>说话>语音>三体>格林童话>别的>关于我',
  };
  const store = createMemoryStore(config, silent);
  return { tmp, root, wiki, today, store, config };
}

test('scanSubs finds memory subjects and wiki pages, excluding directory index', () => {
  const f = fixture();
  try {
    const subs = f.store.scanSubs();
    assert.equal(subs.length, 14);
    assert.ok(subs.some((s) => s.block === '认识' && s.sub === '边界'));
    assert.ok(!subs.some((s) => s.block === '认识' && s.sub === '目录'));
    assert.ok(subs.some((s) => s.block === '做事的手艺' && s.sub === '工具'));
  } finally {
    removeDir(f.tmp);
  }
});

test('bumpPath creates a missing score and only adds once per day', () => {
  const f = fixture();
  try {
    const dir = join(f.root, '想做的事', '新想法');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, '.id'), 'new-idea\n', 'utf8');
    const r1 = f.store.bumpPath(join(dir, '新想法.md'));
    assert.equal(r1.changed, true);
    assert.equal(r1.score, 60);
    const s1 = JSON.parse(readFileSync(join(dir, 'score.json'), 'utf8'));
    assert.equal(s1.score, 60);
    assert.equal(s1.lastAdd, f.today);
    const r2 = f.store.bumpPath(join(dir, '新想法.md'));
    assert.equal(r2.changed, false);
    assert.equal(JSON.parse(readFileSync(join(dir, 'score.json'), 'utf8')).score, 60);
    // cap: 95 + step(10) stops at 100
    writeFileSync(
      join(dir, 'score.json'),
      JSON.stringify({ score: 95, updated: f.today, lastAdd: '', fixed: false }, null, 2),
      'utf8',
    );
    const r3 = f.store.bumpPath(join(dir, '新想法.md'));
    assert.equal(r3.changed, true);
    assert.equal(r3.score, 100);
  } finally {
    removeDir(f.tmp);
  }
});

test('fixed subjects record lastAdd but never rise, lower or lose updated', () => {
  const f = fixture();
  try {
    const before = JSON.parse(readFileSync(join(f.root, '关系网', '主人', 'score.json'), 'utf8'));
    const r = f.store.bumpPath(join(f.root, '关系网', '主人', '主人.md'));
    const after = JSON.parse(readFileSync(join(f.root, '关系网', '主人', 'score.json'), 'utf8'));
    assert.equal(r.changed, true);
    assert.equal(after.score, before.score);
    assert.equal(after.updated, before.updated);
    assert.equal(after.lastAdd, f.today);
    f.store.tick();
    assert.equal(JSON.parse(readFileSync(join(f.root, '关系网', '主人', 'score.json'), 'utf8')).score, before.score);
  } finally {
    removeDir(f.tmp);
  }
});

test('bumpWiki strips brackets and extension and bumps the wiki score', () => {
  const f = fixture();
  try {
    writeFileSync(join(f.wiki, '新页.md'), '# 新页\n', 'utf8');
    const r = f.store.bumpWiki('[[新页]]');
    assert.equal(r.changed, true);
    assert.equal(r.score, 60);
    const score = JSON.parse(readFileSync(join(f.wiki, '_score', '新页.json'), 'utf8'));
    assert.equal(score.score, 60);
    const r2 = f.store.bumpWiki('新页.md');
    assert.equal(r2.changed, false);
  } finally {
    removeDir(f.tmp);
  }
});

test('bumpWiki rejects titles that would escape wikiRoot/_score', () => {
  const f = fixture();
  try {
    const badTitles = [
      '..\\..\\escape-wiki',
      '../../escape-wiki',
      '..\\..\\escape-wiki.md',
      '[[..\\..\\escape-wiki]]',
      '../escape-wiki',
      'sub/page',
      'C:\\temp\\escape-wiki',
      'C:escape-wiki',
      '/etc/escape-wiki',
      '\\\\server\\share\\escape',
      'bad\u0000name',
      '.',
      '..',
      '.. ',
    ];
    for (const title of badTitles) {
      assert.equal(f.store.bumpWiki(title), null, `bumpWiki must reject ${JSON.stringify(title)}`);
      assert.equal(pickTitle({ title }), '', `pickTitle must reject ${JSON.stringify(title)}`);
    }
    assert.deepEqual(readdirSync(f.tmp).sort(), ['认识', '记忆']);
    assert.ok(!existsSync(join(f.tmp, 'escape-wiki.json')));
    assert.ok(!existsSync(join(f.wiki, '..', 'escape-wiki.json')));

    // Normal names ([[ ]], .md, Chinese, dots inside the name) keep working.
    const ok = f.store.bumpWiki('版本1.2');
    assert.equal(ok.changed, true);
    assert.equal(ok.score, 60);
    assert.ok(existsSync(join(f.wiki, '_score', '版本1.2.json')));
    assert.equal(pickTitle({ title: '[[版本1.2]]' }), '版本1.2');
    assert.equal(pickTitle({ page: '版本1.2.md' }), '版本1.2');
  } finally {
    removeDir(f.tmp);
  }
});

test('paths outside the memory root, lookalike siblings and .. are rejected', () => {
  const f = fixture();
  try {
    const lookalike = join(f.tmp, '记忆2', '做事的手艺', '画画');
    mkdirSync(lookalike, { recursive: true });
    writeFileSync(join(lookalike, '.id'), 'lookalike\n', 'utf8');
    assert.equal(f.store.bumpPath(join(lookalike, 'x.md')), null);
    assert.equal(f.store.bumpPath(join(f.root, '..', '关系网', '主人', '主人.md')), null);
    assert.equal(f.store.bumpPath(`${f.root}\\..\\关系网\\主人\\主人.md`), null);
    assert.equal(f.store.bumpPath(join(f.tmp, '别处', '关系网', '主人', '主人.md')), null);
  } finally {
    removeDir(f.tmp);
  }
});

test('paths with .. or . in later segments are rejected and do not score another subject', () => {
  const f = fixture();
  try {
    // Real subject behind 主人 so a re-attributed path would have somewhere to land.
    const other = join(f.root, '关系网', '汐涟');
    mkdirSync(other, { recursive: true });
    writeFileSync(join(other, '.id'), 'rel-xilian\n', 'utf8');
    writeFileSync(join(other, '汐涟.md'), '# 汐涟\n', 'utf8');
    writeFileSync(
      join(other, 'score.json'),
      JSON.stringify({ score: 50, updated: f.today, lastAdd: '', fixed: false }, null, 2),
      'utf8',
    );
    const ownerScoreFile = join(f.root, '关系网', '主人', 'score.json');
    const otherScoreFile = join(other, 'score.json');
    const ownerBefore = readFileSync(ownerScoreFile, 'utf8');
    const otherBefore = readFileSync(otherScoreFile, 'utf8');

    assert.equal(f.store.bumpPath(`${f.root}\\关系网\\主人\\..\\汐涟\\x.md`), null);
    assert.equal(f.store.bumpPath(`${f.root}\\关系网\\主人\\..\\..\\关系网\\小陶\\小陶.md`), null);
    assert.equal(f.store.bumpPath(`${f.root}\\关系网\\汐涟\\..\\主人\\主人.md`), null);
    assert.equal(f.store.bumpPath(`${f.root}\\关系网\\主人\\.\\主人.md`), null);

    assert.equal(readFileSync(ownerScoreFile, 'utf8'), ownerBefore);
    assert.equal(readFileSync(otherScoreFile, 'utf8'), otherBefore);

    // A normal nested path still scores its own subject.
    const r = f.store.bumpPath(join(other, '汐涟.md'));
    assert.equal(r.changed, true);
    assert.equal(r.score, 60);
  } finally {
    removeDir(f.tmp);
  }
});

test('tick catches up missed days, skips fixed, and does not repeat on the same day', () => {
  const f = fixture();
  try {
    const d = new Date();
    d.setDate(d.getDate() - 5);
    const old = ymd(d);
    const tool = join(f.root, '做事的手艺', '工具', 'score.json');
    const s = JSON.parse(readFileSync(tool, 'utf8'));
    s.updated = old;
    s.score = 70;
    writeFileSync(tool, JSON.stringify(s, null, 2), 'utf8');

    f.store.tick();
    assert.equal(JSON.parse(readFileSync(tool, 'utf8')).score, 65);
    assert.equal(JSON.parse(readFileSync(tool, 'utf8')).updated, f.today);
    assert.equal(JSON.parse(readFileSync(join(f.root, '_tick.json'), 'utf8')).date, f.today);
    assert.ok(existsSync(join(f.root, '该变薄了.md')));
    assert.ok(existsSync(join(f.root, '霸榜.md')));
    assert.ok(existsSync(join(f.root, '摘要.md')));
    // tick rewrites 霸榜/摘要 with the decremented score, not the pre-tick one
    assert.match(readFileSync(join(f.root, '霸榜.md'), 'utf8'), /做事的手艺\/工具 · 65/);
    assert.ok(readFileSync(join(f.root, '摘要.md'), 'utf8').includes('**工具** · 65 —— 位置-工具'));

    f.store.tick();
    assert.equal(JSON.parse(readFileSync(tool, 'utf8')).score, 65);
  } finally {
    removeDir(f.tmp);
  }
});

test('a second tick on the same day keeps generated files untouched (same-day short-circuit)', () => {
  const f = fixture();
  try {
    const d = new Date();
    d.setDate(d.getDate() - 2);
    const tool = join(f.root, '做事的手艺', '工具', 'score.json');
    const s = JSON.parse(readFileSync(tool, 'utf8'));
    s.updated = ymd(d);
    s.score = 70;
    writeFileSync(tool, JSON.stringify(s, null, 2), 'utf8');

    f.store.tick();
    assert.equal(JSON.parse(readFileSync(tool, 'utf8')).score, 68);
    assert.equal(JSON.parse(readFileSync(join(f.root, '_tick.json'), 'utf8')).date, f.today);

    const sentinel = 'SENTINEL-keep-me';
    const files = ['霸榜.md', '该变薄了.md', '摘要.md'];
    for (const name of files) writeFileSync(join(f.root, name), `${sentinel}\n`, 'utf8');

    f.store.tick();
    for (const name of files) {
      assert.equal(
        readFileSync(join(f.root, name), 'utf8'),
        `${sentinel}\n`,
        `${name} was rewritten by a same-day tick`,
      );
    }
    assert.equal(JSON.parse(readFileSync(tool, 'utf8')).score, 68);
  } finally {
    removeDir(f.tmp);
  }
});

test('writeThinList lists low scores, marks fixed excluded, and includes all three bands', () => {
  const f = fixture();
  try {
    const setScore = (block, sub, score) => {
      const file = join(f.root, block, sub, 'score.json');
      const s = JSON.parse(readFileSync(file, 'utf8'));
      s.score = score;
      writeFileSync(file, JSON.stringify(s, null, 2), 'utf8');
    };
    setScore('读过的书', '别的', 30);
    setScore('想明白的事', '关于我', 15);
    setScore('关系网', '小陶', 0);
    setScore('关系网', '主人', 1);
    f.store.writeThinList();
    const thin = readFileSync(join(f.root, '该变薄了.md'), 'utf8');
    assert.match(thin, /\[读过的书\/别的\] 30 分 → 概括改到 15 字内/);
    assert.match(thin, /\[想明白的事\/关于我\] 15 分 → 只留标题/);
    assert.match(thin, /\[关系网\/小陶\] 已在 0 分（一直如此）→ 待移出/);
    assert.doesNotMatch(thin, /关系网\/主人/);
    assert.match(thin, /生成于 \d{4}-\d{2}-\d{2} \d{2}:\d{2}/);
  } finally {
    removeDir(f.tmp);
  }
});

test('writeTopList puts the full page text of the top 8 subjects into 霸榜.md', () => {
  const f = fixture();
  try {
    f.store.writeTopList();
    const top = readFileSync(join(f.root, '霸榜.md'), 'utf8');
    assert.match(top, /^# 霸榜$/m);
    assert.match(top, /^## 1\. 关系网\/主人 · 80（钉住）$/m);
    assert.match(top, /^## 2\. 做事的手艺\/工具 · 70$/m);
    assert.equal((top.match(/^## \d+\. /gm) || []).length, 8);
    assert.ok(top.includes('正文-主人'));
    assert.ok(top.includes('## 正文里的小标题'));
    assert.ok(top.includes('主人正文第二段'));
    assert.ok(top.includes('正文-工具')); // file is 工具教训.md, not 工具.md
    assert.match(top, /^## 3\. 读过的书\/红楼梦 · 65$/m);
    assert.ok(!top.includes('边界'));
  } finally {
    removeDir(f.tmp);
  }
});

test('writeSummary orders blocks, uses gist priority, and excludes 认识 pages', () => {
  const f = fixture();
  try {
    f.store.writeSummary();
    const summary = readFileSync(join(f.root, '摘要.md'), 'utf8');
    assert.match(summary, /# 记忆 · 摘要/);
    assert.match(summary, /这页是插件生成的（dsh-memory-score）/);
    assert.equal((summary.match(/^- \*\*/gm) || []).length, 13);
    assert.ok(summary.includes('- **主人** · 80（钉住） —— 概括-主人'));
    assert.ok(summary.includes('- **工具** · 70 —— 位置-工具'));
    assert.ok(!summary.includes('位置-主人'));
    assert.ok(!summary.includes('边界'));
    const order = ['关系网', '想做的事', '做事的手艺', '读过的书', '想明白的事', '过日子'];
    const positions = order.map((b) => summary.indexOf(`## ${b}`));
    assert.ok(positions.every((p) => p >= 0));
    assert.deepEqual([...positions].sort((a, b) => a - b), positions);
  } finally {
    removeDir(f.tmp);
  }
});

test('writeSummary breaks equal scores by subOrder and falls back to descOf for the gist', () => {
  const f = fixture();
  try {
    const setScore = (block, sub, score) => {
      const file = join(f.root, block, sub, 'score.json');
      const s = JSON.parse(readFileSync(file, 'utf8'));
      s.score = score;
      writeFileSync(file, JSON.stringify(s, null, 2), 'utf8');
    };
    // 很想做 and 想做 are both 60; subOrder must put 很想做 first.
    setScore('想做的事', '想做', 60);
    // 小陶 loses its 概括 line, so the gist falls back to the first > line.
    writeFileSync(join(f.root, '关系网', '小陶', '小陶.md'), '# 小陶\n\n> 小陶的一句话说明\n', 'utf8');
    f.store.writeSummary();
    const summary = readFileSync(join(f.root, '摘要.md'), 'utf8');
    const block = summary.slice(summary.indexOf('## 想做的事'), summary.indexOf('## 做事的手艺'));
    const lines = block.split('\n');
    const first = lines.findIndex((line) => line.startsWith('- **很想做**'));
    const second = lines.findIndex((line) => line.startsWith('- **想做**'));
    assert.ok(first >= 0 && second > first, `same-score order wrong:\n${block}`);
    assert.ok(summary.includes('- **小陶** · 60 —— 小陶的一句话说明'));
    assert.ok(!summary.includes('边界'));
  } finally {
    removeDir(f.tmp);
  }
});

test('writeTopList falls back to the first > line when body is missing', () => {
  const f = fixture();
  try {
    const dir = join(f.root, '想做的事', '新想法');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, '.id'), 'new-idea\n', 'utf8');
    writeFileSync(join(dir, 'score.json'), JSON.stringify({ score: 200, updated: f.today, lastAdd: '', fixed: false }, null, 2), 'utf8');
    // no markdown file: descOf has nothing, so the fallback marker is used
    f.store.writeTopList();
    const top = readFileSync(join(f.root, '霸榜.md'), 'utf8');
    assert.ok(top.includes('## 1. 想做的事/新想法 · 200'));
    assert.ok(top.includes('（正文读不到）'));
  } finally {
    removeDir(f.tmp);
  }
});

test('an empty memoryRoot never writes files into the process cwd', () => {
  const f = fixture();
  const oldCwd = process.cwd();
  const cwd = join(f.tmp, 'cwd');
  mkdirSync(cwd, { recursive: true });
  try {
    const store = createMemoryStore({ memoryRoot: '', wikiRoot: '' }, silent);
    process.chdir(cwd);
    store.tick();
    store.writeThinList();
    store.writeTopList();
    store.writeSummary();
    assert.deepEqual(readdirSync(cwd), []);
  } finally {
    process.chdir(oldCwd);
    removeDir(f.tmp);
  }
});

test('daysBetween uses calendar days across month and year boundaries', () => {
  assert.equal(daysBetween('2026-12-01', '2026-12-17'), 16);
  assert.equal(daysBetween('2026-12-31', '2027-01-01'), 1);
  assert.equal(daysBetween('2024-02-28', '2024-03-01'), 2);
  assert.equal(daysBetween('bad', '2026-01-01'), 0);
});
