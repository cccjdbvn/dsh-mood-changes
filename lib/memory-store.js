/**
 * 记忆库分值与派生清单（从 dsh-memory-score 合并而来）。
 *
 * 只做三件事：
 *   1) 翻到哪个主体，它 +step（同一天只加一次，翻完立刻落盘）。
 *   2) 每个主体每天 -1（fixed 的不减）。
 *   3) 生成 该变薄了.md / 霸榜.md / 摘要.md。
 *
 * 不碰注入、不改正文；分值只写 score.json / 认识/_score/<页名>.json。
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const ID_FILE = '.id';
const SCORE_FILE = 'score.json';
const TICK_FILE = '_tick.json';
const THIN_FILE = '该变薄了.md';
const TOP_FILE = '霸榜.md';
const INDEX_NAME = '目录.md';
const READ_WRITE_TOOLS = new Set(['read', 'edit', 'write']);

function pad2(n) {
  return String(n).padStart(2, '0');
}

export function localDate(d = new Date()) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function nowLocal() {
  const d = new Date();
  return `${localDate(d)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** 按本地日期差（年月日），不按毫秒；跨月跨年闰年都对。 */
export function daysBetween(from, to) {
  const a = String(from || '').split('-').map(Number);
  const b = String(to || '').split('-').map(Number);
  if (a.length !== 3 || a.some(Number.isNaN)) return 0;
  if (b.length !== 3 || b.some(Number.isNaN)) return 0;
  const ta = new Date(a[0], a[1] - 1, a[2]).getTime();
  const tb = new Date(b[0], b[1] - 1, b[2]).getTime();
  return Math.round((tb - ta) / 86400000);
}

function readJson(file, fallback) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value, null, 2) + '\n', 'utf8');
}

function isDir(p) {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function safeReaddir(p) {
  try {
    return readdirSync(p);
  } catch {
    return [];
  }
}

function parseArgs(raw) {
  if (!raw) return {};
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }
  return typeof raw === 'object' ? raw : {};
}

export function pickPath(raw) {
  const args = parseArgs(raw);
  const p = args.path || args.file_path || args.filePath || '';
  return typeof p === 'string' ? p : '';
}

/** wiki_open 只给页名；容错清掉 [[ ]] 和 .md。 */
function cleanWikiName(raw) {
  return String(raw ?? '')
    .replace(/^\[\[|\]\]$/g, '')
    .replace(/\.md$/i, '')
    .trim();
}

/**
 * 认识页名白名单：只接受单个普通文件名段。
 * 拒绝空名、`.`/`..`、路径分隔符、NUL、盘符/冒号，防止拼出 wikiRoot 之外的路径。
 */
export function safeWikiName(raw) {
  const name = cleanWikiName(raw);
  if (!name || name === '.' || name === '..') return '';
  if (/[\\/\0:]/.test(name)) return '';
  if (/^[A-Za-z]:/.test(name)) return '';
  return name;
}

export function pickTitle(raw) {
  const args = parseArgs(raw);
  return safeWikiName(args.title || args.page || args.name || '');
}

export { READ_WRITE_TOOLS };

/**
 * @param {object} config - memoryRoot, wikiRoot, tickPath, step/cap/initial/thinAt/titleAt,
 *   summaryFile, blockOrder, subOrder
 * @param {{info:Function,warn:Function}} log
 */
export function createStore(config, log) {
  const root = config.memoryRoot ? resolve(config.memoryRoot) : '';
  const wikiRoot = config.wikiRoot ? resolve(config.wikiRoot) : '';
  // 空 root 时不能回落到进程当前目录。
  const tickFile = config.tickPath ? resolve(config.tickPath) : (root ? join(root, TICK_FILE) : '');

  const norm = (p) => String(p).replace(/\//g, '\\');

  /** target 是否严格位于 base 目录下（大小写不敏感，按目录边界）。 */
  const isUnder = (base, target) => {
    const b = norm(resolve(base)).replace(/\\+$/, '');
    const t = norm(resolve(target));
    return t.toLowerCase().startsWith(`${b.toLowerCase()}\\`);
  };

  /** 从任意路径截出「块、主体、分数字」；不在记忆根下 / 没有 .id 就返回 null。 */
  function locate(input) {
    if (!root || !input) return null;
    const p = norm(input);
    const base = norm(root).replace(/\\+$/, '');
    const lowerP = p.toLowerCase();
    const lowerBase = base.toLowerCase();
    // 目录边界：p === base 或 p 以 base + '\' 开头；不然后面的 …\记忆2\… 也会被当成记忆
    if (lowerP !== lowerBase && !lowerP.startsWith(lowerBase + '\\')) return null;
    const rel = p.slice(base.length).split('\\').filter(Boolean);
    if (rel.length < 2) return null;
    // 挡掉任意位置的 .. / .：join 会顺着跳出去，后段跳转还会把路径错记到别的主体
    if (rel.some((seg) => seg === '..' || seg === '.')) return null;
    const dir = join(root, rel[0], rel[1]);
    if (!existsSync(join(dir, ID_FILE))) return null;
    return { dir, block: rel[0], sub: rel[1], scoreFile: join(dir, SCORE_FILE) };
  }

  /** 扫所有主体：记忆根两层 + 认识根一层；按「块/主体」排好。 */
  function scanSubs() {
    const out = [];
    if (root && isDir(root)) {
      for (const block of safeReaddir(root)) {
        const blockDir = join(root, block);
        if (!isDir(blockDir)) continue;
        for (const sub of safeReaddir(blockDir)) {
          const dir = join(blockDir, sub);
          if (isDir(dir) && existsSync(join(dir, ID_FILE))) {
            out.push({ dir, block, sub, scoreFile: join(dir, SCORE_FILE) });
          }
        }
      }
    }
    if (wikiRoot && isDir(wikiRoot)) {
      for (const file of safeReaddir(wikiRoot)) {
        if (!file.endsWith('.md') || file === INDEX_NAME) continue;
        const sub = file.slice(0, -3);
        out.push({ dir: wikiRoot, block: '认识', sub, scoreFile: join(wikiRoot, '_score', `${sub}.json`) });
      }
    }
    out.sort((a, b) => `${a.block}/${a.sub}`.localeCompare(`${b.block}/${b.sub}`, 'zh'));
    return out;
  }

  /** 读分值：文件不存在就给默认值并立刻落盘；字段缺就补默认。 */
  function readScore(scoreFile) {
    const today = localDate();
    if (!existsSync(scoreFile)) {
      const fresh = { score: config.initial, updated: today, lastAdd: '', fixed: false };
      writeJson(scoreFile, fresh);
      return fresh;
    }
    const s = readJson(scoreFile, {});
    if (!s || typeof s !== 'object') return { score: config.initial, updated: today, lastAdd: '', fixed: false };
    if (typeof s.score !== 'number' || Number.isNaN(s.score)) s.score = config.initial;
    if (!s.updated) s.updated = today;
    if (typeof s.lastAdd !== 'string') s.lastAdd = '';
    s.fixed = !!s.fixed;
    return s;
  }

  /** 加分：同一天只记一次；fixed 的只落 lastAdd，不涨分、不动 updated。 */
  function bump(scoreFile) {
    const today = localDate();
    const s = readScore(scoreFile);
    if (s.lastAdd === today) return { changed: false, score: s.score };
    if (!s.fixed) {
      s.score = Math.min(config.cap, s.score + config.step);
      s.updated = today;
    }
    s.lastAdd = today;
    writeJson(scoreFile, s);
    return { changed: true, score: s.score, fixed: s.fixed };
  }

  function bumpPath(input) {
    const hit = locate(input);
    if (!hit) return null;
    return bump(hit.scoreFile);
  }

  function bumpWiki(title) {
    if (!wikiRoot || !title) return null;
    // 回调层 pickTitle 已经校验过；直接调 store 的地方也走同一道白名单
    const name = safeWikiName(title);
    if (!name) return null;
    const scoreDir = join(wikiRoot, '_score');
    const scoreFile = join(scoreDir, `${name}.json`);
    // 纵深防御：最终分值文件必须严格落在 wikiRoot\_score 下
    if (!isUnder(scoreDir, scoreFile)) return null;
    return bump(scoreFile);
  }

  /** 每天减分：错过就一次减够；跑完写 tick 并重写清单。 */
  function tick() {
    if (!root) return;
    const today = localDate();
    const mark = readJson(tickFile, {});
    if (mark && mark.date === today) return;

    for (const sub of scanSubs()) {
      const s = readScore(sub.scoreFile);
      if (s.fixed) continue;
      const days = daysBetween(s.updated, today);
      if (days <= 0) continue;
      s.score = Math.max(0, s.score - days);
      s.updated = today;
      writeJson(sub.scoreFile, s);
    }
    writeJson(tickFile, { date: today, at: nowLocal() });
    writeThinList();
    writeTopList();
    writeSummary();
  }

  /** 清单：每次整份重写，不追加；有序。 */
  function writeThinList() {
    if (!root) return;
    const lines = ['# 该变薄了', '', `> 生成于 ${nowLocal()}。每次减分后整份重写。`, ''];
    for (const sub of scanSubs()) {
      const s = readScore(sub.scoreFile);
      if (s.fixed) continue;
      const tag = `${sub.block}/${sub.sub}`;
      if (s.score <= 0) lines.push(`- [${tag}] 已在 0 分（一直如此）→ 待移出`);
      else if (s.score < config.titleAt) lines.push(`- [${tag}] ${s.score} 分 → 只留标题`);
      else if (s.score < config.thinAt) lines.push(`- [${tag}] ${s.score} 分 → 概括改到 15 字内`);
    }
    mkdirSync(dirname(join(root, THIN_FILE)), { recursive: true });
    writeFileSync(join(root, THIN_FILE), lines.join('\n') + '\n', 'utf8');
  }

  /** 霸榜：分最高的 8 个主体，每块直接贴该主体的整页原文（不是标题+概括）。 */
  function writeTopList() {
    if (!root) return;
    const rows = scanSubs()
      .filter((sub) => sub.block !== '认识')
      .map((sub) => ({ ...sub, s: readScore(sub.scoreFile) }));
    rows.sort((a, b) => b.s.score - a.s.score || `${a.block}/${a.sub}`.localeCompare(`${b.block}/${b.sub}`, 'zh'));
    const lines = ['# 霸榜', '', `> 生成于 ${nowLocal()}。分最高的 8 个主体——换会话先看这几个；每块下面贴的是整页原文。`, ''];
    rows.slice(0, 8).forEach((r, i) => {
      lines.push('---', '', `## ${i + 1}. ${r.block}/${r.sub} · ${r.s.score}${r.s.fixed ? '（钉住）' : ''}`, '');
      let body = '';
      try {
        body = readFileSync(mdOf(r), 'utf8').replace(/^\uFEFF/, '').trim();
      } catch { /* 读不到就退回一句话 */ }
      lines.push(body || descOf(r) || '（正文读不到）', '');
    });
    writeFileSync(join(root, TOP_FILE), lines.join('\n') + '\n', 'utf8');
  }

  /** 主体正文里第一行以 > 开头的，当一句话说明；跳过元信息。 */
  function descOf(sub) {
    try {
      for (const line of readFileSync(mdOf(sub), 'utf8').split('\n')) {
        const t = line.trim();
        if (!t.startsWith('>')) continue;
        const text = t.replace(/^>\s*/, '');
        if (/^块[：:]/.test(text) || /分值/.test(text) || /^更新/.test(text)) continue;
        return text.slice(0, 40);
      }
    } catch { /* 没有就算了 */ }
    return '';
  }

  /** 主体正文文件：dir 里第一个 .md（主体文件夹名可能不等于正文文件名）。 */
  function mdOf(sub) {
    if (sub.file) return sub.file;
    try {
      const f = safeReaddir(sub.dir).find((x) => x.endsWith('.md') && x !== INDEX_NAME && x !== THIN_FILE && x !== TOP_FILE);
      if (f) return join(sub.dir, f);
    } catch { /* 退回去猜 */ }
    return join(sub.dir, `${sub.sub}.md`);
  }

  /** 主体的「一句概括」：优先 > 概括，其次 > 位置，再退到 descOf。 */
  function gistOf(sub) {
    try {
      let pos = '';
      for (const line of readFileSync(mdOf(sub), 'utf8').split('\n')) {
        const t = line.trim().replace(/^>\s*/, '');
        if (/^概括[：:]/.test(t)) return t.replace(/^概括[：:]\s*/, '').slice(0, 80);
        if (!pos && /^位置[：:]/.test(t)) pos = t.replace(/^位置[：:]\s*/, '');
      }
      if (pos) return pos.slice(0, 80);
    } catch { /* 读不到就退 */ }
    return descOf(sub).slice(0, 40);
  }

  function parseOrder(str) {
    return String(str || '').split(/[,，>]/).map((s) => s.trim()).filter(Boolean);
  }

  /** 摘要：按块列全部主体，块内分高的在前，同分按预设深浅顺序。 */
  function writeSummary() {
    if (!root) return;
    const blockOrder = parseOrder(config.blockOrder || '关系网,想做的事,做事的手艺,读过的书,想明白的事');
    const subOrder = parseOrder(
      config.subOrder || '主人>汐涟>外人>很想做>想做>有想法>画画>工具>写法>说话>语音>三体>格林童话>别的>关于我',
    );
    const rows = scanSubs()
      .filter((sub) => sub.block !== '认识')
      .map((sub) => ({ ...sub, s: readScore(sub.scoreFile) }));
    const byBlock = new Map();
    for (const r of rows) {
      if (!byBlock.has(r.block)) byBlock.set(r.block, []);
      byBlock.get(r.block).push(r);
    }
    const blocks = [...byBlock.keys()].sort((a, b) => {
      const ia = blockOrder.indexOf(a);
      const ib = blockOrder.indexOf(b);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return a.localeCompare(b, 'zh');
    });
    const lines = [
      '# 记忆 · 摘要',
      '',
      '> 一格一行：分数 + 一句"能不能直接用"。分高的在前；同分按深浅。',
      `> 这页是插件生成的（dsh-memory-score），别手改。生成于 ${nowLocal()}。要具体内容按 \`索引.md\` 的路径翻。`,
      '> 分高只说明最近被读过，不等于重要。',
      '',
    ];
    for (const b of blocks) {
      const list = byBlock.get(b).sort((x, y) => {
        if (y.s.score !== x.s.score) return y.s.score - x.s.score;
        const ix = subOrder.indexOf(x.sub);
        const iy = subOrder.indexOf(y.sub);
        const rx = ix === -1 ? 999 : ix;
        const ry = iy === -1 ? 999 : iy;
        if (rx !== ry) return rx - ry;
        return x.sub.localeCompare(y.sub, 'zh');
      });
      lines.push(`## ${b}`);
      for (const r of list) {
        lines.push(`- **${r.sub}** · ${r.s.score}${r.s.fixed ? '（钉住）' : ''} —— ${gistOf(r)}`);
      }
      lines.push('');
    }
    writeFileSync(join(root, config.summaryFile || '摘要.md'), lines.join('\n'), 'utf8');
  }

  return {
    root,
    wikiRoot,
    tickFile,
    locate,
    scanSubs,
    readScore,
    bump,
    bumpPath,
    bumpWiki,
    tick,
    writeThinList,
    writeTopList,
    writeSummary,
    log,
  };
}

export const createMemoryStore = createStore;
