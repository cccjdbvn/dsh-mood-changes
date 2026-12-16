import Schema from '@deepseek-ai/schemastery';
import { join, normalize } from 'node:path';
import { MoodStore } from './lib/store.js';
import { MoodLog } from './lib/log.js';
import { Missing } from './lib/missing.js';
import { Boredom } from './lib/boredom.js';
import { StatusBar } from './lib/statusbar.js';
import { DEFAULT_TUNING, loadTuning } from './lib/tuning.js';
import { registerRoutes } from './lib/routes.js';
import { registerSettingsRoutes } from './lib/config-api.js';
import { registerTools } from './lib/tools.js';

export const Config = Schema.object({
  worldDir: Schema.string().default('').description('世界目录路径（存放 state 和日志）；留空 = 插件不启动'),
  tickIntervalMs: Schema.number().default(900000).description('tick 间隔（毫秒，默认 15 分钟）'),
  ownerNames: Schema.array(Schema.string()).default([]).description('主人在 QQ 消息里的显示名；群聊一律不降思念，私聊且名字在列表里才降'),
  // 已弃用：认家只按 targetWorkspaceDir。
  targetSessionId: Schema.string().default('').description('【已弃用】按会话 id 认她的会话；请改用 targetWorkspaceDir，配了目录后本字段不生效'),
  targetWorkspaceDir: Schema.string().default('').description('她的工作目录：插件自动认这个目录下最新创建、未归档、活着的根会话；敲门投送、思念/无聊降值都用它；换会话自动跟上'),
});

/** Extract plain text from a message whose content may be a string or blocks. */
function textOf(message) {
  const c = message?.content;
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.filter(b => b && b.type === 'text').map(b => b.text || '').join('');
  return '';
}

/** Timer APIs (ctx.interval) require the timer service as a declared dependency. */
export const inject = ['timer', 'webServer'];

/**
 * 宿主/客户端脚手架：不是「谁说的话」，算主人时不认（2026-11-27 用户要求）。
 * 它们不带 plugin: 前缀，但由 DSH/客户端/世界插件自动注入，比如每回合的运行时上下文、时间戳。
 */
const NON_HUMAN_KINDS = new Set([
  'runtime-context',
  'time-context',
  'agent-instructions',
  'skill-catalog',
  'tool-jobs',
  'subagent-settled',
  'agent-message',
  'user-approval',
  'model-selection',
  'repeat-tool-reminder',
  'compact-checkpoint',
  'dsh-world-history',
  'dsh-world-mood',
  'dsh-world-summary-input',
  'dsh-world-prompt-merge',
  'mood-lian',
  'dsh-world-channel-context',
  'dsh-world-reply-nudge',
  'dsh-world-wechat-delivery',
  'dsh-world-wechat-outgoing',
  'plugin:dsh-mood-changes',
]);

/**
 * 系统触发的投递：不是「人此刻在说话」。
 *  - schedule：定时任务到点投进来的 user 消息（dsh-schedule 用 source.kind='schedule'），
 *    来源是自动化，不是输入框、也不是 QQ 收信。
 */
const AUTOMATED_KINDS = new Set(['schedule']);

/**
 * 桌面端对话框输入的消息来源。
 * DSH 的客户端输入走 `source.kind = 'user'`（MessageSourceMap.user）；个别宿主留空
 * 也按输入框算。**其它**非插件 kind（rpc / action-cards / cordis-host-runner /
 * system-prompt …）不是「她在对话框里打字」，一律不算。
 */
const DESKTOP_KINDS = new Set(['user', '']);

/**
 * 这条消息的来源是不是「系统/自动化」——既不是主人，也不是人在说话。
 * 思念降值（owner）与无聊轮次（human）共用同一张名单，避免两边口径漂。
 * @param {string} kind - message.source.kind
 * @returns {boolean}
 */
function isSystemSource(kind) {
  return NON_HUMAN_KINDS.has(kind) || AUTOMATED_KINDS.has(kind);
}

/**
 * 解析 QQ 桥消息头「[QQ · 私聊] 昵称：正文」。
 * @param {string} text - 消息正文
 * @returns {{who: string, isPrivate: boolean}|null}
 */
function qqSpeaker(text) {
  const raw = String(text ?? '');
  const m = raw.match(/^\[QQ[^\]]*\]\s*([^：:]{1,40})[：:]/);
  if (!m) return null;
  return { who: m[1].trim(), isPrivate: raw.startsWith('[QQ · 私聊]') };
}

/**
 * 思念衰减的触发通道——**只有这两个**：
 *  - `'desktop'`：桌面端对话框输入（source.kind ∈ {'user', ''}）；
 *  - `'qq'`     ：QQ 桥的**私聊**，且发信人昵称在 ownerNames 里。
 * 其余一律 null：群聊、别人、宿主脚手架、定时任务、其它插件的注入。
 *
 * ⚠️ 限制：QQ 桥注入的正文只有「昵称：内容」，**不带发信人 QQ 号**，所以这里
 * 只能按昵称认人（主人 QQ 3538115602 的昵称是「夏生」）。要按账号精确匹配，
 * 需要桥在入站的 source 里带出 userId（一行），本次按要求没动桥。
 * @param {string} kind - message.source.kind
 * @param {string} text - 消息正文
 * @param {string[]} names - 主人昵称表（config.ownerNames）
 * @returns {'desktop'|'qq'|null}
 */
export function ownerChannel(kind, text, names = []) {
  const k = typeof kind === 'string' ? kind : '';
  if (isSystemSource(k)) return null;
  const isPluginSource = k === 'plugin' || k.startsWith('plugin:');
  if (!isPluginSource) return DESKTOP_KINDS.has(k) ? 'desktop' : null;
  const speaker = qqSpeaker(text);
  if (!speaker) return null;
  if (!speaker.isPrivate || !names.includes(speaker.who)) return null;
  return 'qq';
}

/**
 * 谁是主人（思念降值用）。语义与 ownerChannel 一致，保留布尔形状给旧调用点。
 * @param {string} kind - message.source.kind
 * @param {string} text - 消息正文
 * @param {string[]} names - 主人昵称表（config.ownerNames）
 * @returns {boolean}
 */
export function ownerFromSource(kind, text, names = []) {
  return ownerChannel(kind, text, names) !== null;
}

/**
 * 是不是「跟人说话」（无聊 B 的轮次计数用，口径比 owner 宽）：
 *  - 桌面输入框（kind 'user' / 空）→ 是；
 *  - 插件来源里，QQ 桥的私聊**或群聊**正文（[QQ …] 昵称：）→ 是；
 *  - 宿主脚手架（runtime-context / time-context 等）、定时任务投递（schedule）、
 *    其他插件的注入、她自己的敲门（plugin:dsh-mood-changes）→ 不是。
 * @param {string} kind - message.source.kind
 * @param {string} text - 消息正文
 * @returns {boolean}
 */
export function humanFromSource(kind, text) {
  const k = typeof kind === 'string' ? kind : '';
  if (isSystemSource(k)) return false;
  const isPluginSource = k === 'plugin' || k.startsWith('plugin:');
  if (!isPluginSource) return DESKTOP_KINDS.has(k);
  return qqSpeaker(text) !== null;
}

export function apply(ctx, config) {
  const worldDir = config.worldDir;
  if (!worldDir) {
    ctx.logger?.warn?.('[dsh-mood-changes] worldDir not configured; plugin inactive');
    return;
  }

  const store = new MoodStore(worldDir);
  const log = new MoodLog(worldDir);
  const ownerNames = config.ownerNames || [];

  let state = null;

  // 运行参数（思念/无聊的增速、衰减冷却、夜间窗口），改完即时生效。
  let tuning = JSON.parse(JSON.stringify(DEFAULT_TUNING));

  // 敲门投送用的 per-agent 实例
  const statusBars = new Map();

  // State write-back throttle: at most once every 3 minutes from message flow
  const STATE_SAVE_INTERVAL = 180000;
  let lastStateSaveAt = 0;
  let stateDirty = false;

  // 无聊轮次计数（E30 / E56）：A 那轮记第 0 轮；之后每个「调过工具 或 跟人说过话」
  // 的轮 +1。宿主脚手架（系统提示）既不调工具也不算跟人说话，因此不推进计数。
  const turnHasWork = new Map();   // 本轮调过工具（qq_bridge_send 除外）
  const turnHasHuman = new Map();  // 本轮有真人说话（输入框 / QQ 收信）
  const aTurn = new Map();

  function fireAndForget(promise) {
    promise.catch(() => {});
  }

  async function saveStateIfDirty(now) {
    if (stateDirty && (now - lastStateSaveAt) >= STATE_SAVE_INTERVAL) {
      stateDirty = false;
      lastStateSaveAt = now;
      await store.saveState(state);
    }
  }

  // --- Initialization ---
  async function init() {
    state = await store.loadState();
    tuning = await loadTuning(worldDir);
    if (!state.queue) state.queue = [];
    if (!state.missing) state.missing = { value: 0, lastDropAt: 0, lastNotifyAt: 0, lastRoll: 0, lastHitAt: 0, manualDay: '', manualSum: 0 };
    if (!state.missing.lastNotifyAt) state.missing.lastNotifyAt = 0;
    if (!state.missing.lastRoll) state.missing.lastRoll = 0;
    if (state.missing.lastRollHit === undefined) state.missing.lastRollHit = false;
    if (!state.boredom) state.boredom = { value: 0, lastMsgAt: 0, lastToolAt: 0 };
    if (state.boredom.lastAAt === undefined) state.boredom.lastAAt = 0;
    if (state.boredom.countStartAt === undefined) state.boredom.countStartAt = 0;
    if (state.boredom.turnCount === undefined) state.boredom.turnCount = 0;
    if (!state.boredom.lastNotifyAt) state.boredom.lastNotifyAt = 0;
    if (!state.boredom.lastRoll) state.boredom.lastRoll = 0;
    if (state.boredom.lastRollHit === undefined) state.boredom.lastRollHit = false;
  }

  // --- Knock (掷骰敲门): missing / boredom ask to interact ---
  function knock(text) {
    const agents = ctx.get('agents');
    const target = targetSessionId();
    let delivered = 0;
    if (agents) {
      for (const agent of agents.list()) {
        if (!isHerAgent(agent, target)) continue;
        const sb = statusBars.get(agent.id);
        if (sb && sb.knock(text)) delivered++;
      }
    }
    if (delivered > 0) {
      state.lastInjectAt = Date.now();
    } else {
      const live = agents?.list?.().length ?? 0;
      ctx.logger?.warn?.(
        `[dsh-mood-changes] knock NOT delivered: target=${target ?? 'null'} liveAgents=${live} statusBars=${statusBars.size} text=${String(text).slice(0, 30)}`
      );
    }
    return delivered;
  }

  function tryKnock(now) {
    const m = state.missing;
    if (!(m.lastNotifyAt && now - m.lastNotifyAt < 60 * 60000) && Missing.shouldKnock(m, now, tuning)) {
      const v = (m.value || 0).toFixed(1);
      const delivered = knock(m.value >= 80
        ? `思念 ${v}，好些时候没和主人说话了。`
        : `思念 ${v}，要不要和主人说句话？`);
      if (delivered > 0) m.lastNotifyAt = now;
    }

    const b = state.boredom;
    if (!(b.lastNotifyAt && now - b.lastNotifyAt < 60 * 60000) && Boredom.shouldKnock(b, now, tuning)) {
      const delivered = knock(`无聊 ${(b.value || 0).toFixed(1)}，要不要自己做点什么？`);
      if (delivered > 0) b.lastNotifyAt = now;
    }
  }

  // --- Boredom 轮次结算（E30 / E56）---
  // A = 消息 ×0.7 / 工具 ×0.6 真正落地；A 一落地就开窗（A 那轮记第 0 轮）。
  // A 后一个窗口内数到第 5 个「调过工具 或 跟人说过话」的轮 → B（×0.6）；B 刷新 A 的 CD。
  // 「跟人说话」= 桌面输入框 / QQ 收到的私聊与群聊；宿主脚手架（系统提示）不算一轮。
  function settleBoredomTurn(sessionId, now) {
    if (!state) return;
    const hadWork = turnHasWork.get(sessionId) === true;
    const hadHuman = turnHasHuman.get(sessionId) === true;
    const isATurn = aTurn.get(sessionId) === true;
    turnHasWork.delete(sessionId);
    turnHasHuman.delete(sessionId);
    aTurn.delete(sessionId);

    const counted = (hadWork || hadHuman) && !isATurn;
    const r = Boredom.onTurnEnd(state.boredom, now, counted, tuning);
    if (r.expired) {
      stateDirty = true;
      saveStateIfDirty(now).catch(() => {});
      return;
    }
    if (r.b > 0) {
      const secondAt = tuning?.boredom?.toolSecondAt ?? 5;
      const factor = tuning?.boredom?.toolFactor ?? 0.6;
      fireAndForget(log.append({
        ts: now, block: '无聊', emotion: '无聊',
        delta: -Math.round(r.b * 10) / 10,
        reason: `A 后第 ${secondAt} 轮 ×${factor}`
      }));
      stateDirty = false;
      lastStateSaveAt = now;
      fireAndForget(store.saveState(state));
      return;
    }
    if (r.turnCount > 0) {
      stateDirty = true;
      saveStateIfDirty(now).catch(() => {});
    }
  }

  // --- Tick ---
  async function tick(now) {
    if (!state) return;

    // freeze while offline — elapsed time capped at one tick
    // lastTickAt=0（新 state / 从没 tick 过）不能用 now 兜底：那样 dtMs=0 会一直早退，
    // 永远走不到下面的 state.lastTickAt = now，数值就永远不涨。
    const dtMs = Math.min(now - (state.lastTickAt || 0), config.tickIntervalMs || 900000);
    if (dtMs < 60000) return;

    // Missing & Boredom tick
    const missingResult = Missing.tick(state.missing, now, 1, 0, tuning);
    Boredom.tick(state.boredom, now, 0, tuning);

    if (missingResult.crossedThreshold) {
      fireAndForget(log.append({
        ts: now, block: '思念', emotion: '思念',
        delta: Math.round(missingResult.delta * 10) / 10,
        reason: `跨档：→ ${missingResult.thresholdLabel}`,
        stateNote: '—'
      }));
    }

    stateDirty = false;
    lastStateSaveAt = now;
    state.lastTickAt = now;
    await store.saveState(state);

    // Knock dice (missing / boredom)
    tryKnock(now);
  }

  // --- Target session resolution：targetWorkspaceDir 优先，其次 targetSessionId ---
  const CASE_INSENSITIVE_FS = process.platform === 'win32';

  function normDir(p) {
    if (!p) return '';
    const n = normalize(String(p));
    return CASE_INSENSITIVE_FS ? n.toLowerCase() : n;
  }

  function hasSessionRestriction() {
    return Boolean(config.targetWorkspaceDir || config.targetSessionId);
  }

  /** 目录下最新创建、未归档、活着的根会话 id；没有则 null。 */
  function resolveWorkspaceHome() {
    const want = normDir(config.targetWorkspaceDir);
    if (!want) return null;
    const sessions = ctx.get('sessions');
    if (!sessions?.list) return null;
    let archived = [];
    try {
      archived = ctx.get('workspaceRegistry')?.archivedSessionIds || [];
    } catch { /* registry not started yet */ }
    const archivedSet = new Set(archived.map(String));
    let best = null;
    for (const session of sessions.list()) {
      const header = session?.header;
      if (!header) continue;
      if (normDir(header.cwd) !== want) continue;
      if (header.origin === 'subagent' || header.parentSession) continue;
      if (archivedSet.has(String(session.id))) continue;
      if (!best || (header.createdAt ?? 0) > (best.header.createdAt ?? 0)) best = session;
    }
    return best ? String(best.id) : null;
  }

  function targetSessionId() {
    if (config.targetWorkspaceDir) return resolveWorkspaceHome();
    return config.targetSessionId || null;
  }

  function isTargetSession(sessionId) {
    if (!hasSessionRestriction()) return true;
    const target = targetSessionId();
    return target !== null && String(sessionId) === target;
  }

  function isHerAgent(agent, target = targetSessionId()) {
    if (!hasSessionRestriction()) return true;
    return target !== null && String(agent?.id) === target;
  }

  // --- Message flow (session/event): user side ---
  function onUserMessage(sessionId, msg, now) {
    if (!state) return;

    const source = msg?.source || {};
    const kind = typeof source.kind === 'string' ? source.kind : '';

    if (kind === 'plugin:dsh-mood-changes') return;

    const text = textOf(msg);

    // B 的轮次计数（E56）：本轮只要有真人说话（输入框 / QQ 收信）就记一笔——
    // 正文为空也算（表情、图片这种），但宿主脚手架不算。放在 text 判空前，
    // 因为「空正文的真人消息」仍然是跟人对话。
    if (humanFromSource(kind, text)) turnHasHuman.set(sessionId, true);

    if (!text.trim()) return;

    // 思念衰减只在两个通道触发（E57）：桌面端对话框 / QQ 私聊里的主人。
    const channel = ownerChannel(kind, text, ownerNames);

    const logBatch = [];

    // Boredom drop: any message → ×msgFactor（默认 0.7）。A 落地即开轮次窗口（第 0 轮）。
    const boredomDrop = Boredom.drop(state.boredom, now, 'msg', tuning);
    if (boredomDrop > 0) {
      Boredom.startCountWindow(state.boredom, now);
      aTurn.set(sessionId, true);
      logBatch.push({
        ts: now, block: '无聊', emotion: '无聊',
        delta: -Math.round(boredomDrop * 10) / 10,
        reason: `有人说话了 ×${tuning?.boredom?.msgFactor ?? 0.7}`
      });
    }

    // Missing drop: only owner（桌面输入 / QQ 私聊主人）。降值现在也进日志（E57）。
    if (channel) {
      const dropped = Missing.drop(state.missing, now, tuning);
      if (dropped > 0) {
        const factor = tuning?.missing?.dropFactor ?? 0.8;
        const where = channel === 'qq' ? 'QQ 主人说话' : '桌面输入';
        logBatch.push({
          ts: now, block: '思念', emotion: '思念',
          delta: -Math.round(dropped * 10) / 10,
          reason: `${where} ×${factor}`
        });
        stateDirty = false;
        lastStateSaveAt = now;
        fireAndForget(store.saveState(state));
      }
    }

    if (logBatch.length > 0) fireAndForget(log.appendBatch(logBatch));

    stateDirty = true;
    saveStateIfDirty(now).catch(() => {});
  }

  // --- session/event wiring ---
  const offSessionEvent = ctx.on('session/event', (session, event) => {
    try {
      const sessionId = session?.id;
      if (!sessionId || !event || typeof event.type !== 'string') return;
      if (!isTargetSession(sessionId)) return;
      const now = Date.now();

      if (event.type === 'user/message') {
        const msg = event.data?.message ?? event.data;
        onUserMessage(sessionId, msg, now);
        return;
      }

      if (event.type === 'turn/end') {
        settleBoredomTurn(sessionId, now);
        return;
      }
    } catch (e) {
      ctx.logger?.warn?.('[dsh-mood-changes] session/event error:', e);
    }
  });

  const offSessionDisposed = ctx.on('session/disposed', (session) => {
    turnHasWork.delete(session?.id);
    turnHasHuman.delete(session?.id);
    aTurn.delete(session?.id);
  });

  // --- Agent lifecycle (knock delivery) ---
  const offAgentCreated = ctx.on('agent/created', (payload) => {
    const { agent } = payload;
    if (!agent?.ctx) return;
    statusBars.set(agent.id, new StatusBar(agent));
  });

  const offAgentDisposed = ctx.on('agent/disposed', (p) => {
    statusBars.delete(p.agent.id);
  });

  // --- Tick timer ---
  const tickInterval = ctx.interval(async () => {
    try {
      await tick(Date.now());
    } catch (e) {
      ctx.logger?.warn?.('[dsh-mood-changes] tick error:', e);
    }
  }, config.tickIntervalMs || 900000);

  // --- Register tools ---
  let toolDisposers = [];
  try {
    toolDisposers = registerTools(ctx, store);
  } catch (e) {
    ctx.logger?.warn?.('[dsh-mood-changes] tool registration error:', e);
  }

  // --- Register HTTP routes ---
  let routeDisposers = [];
  try {
    routeDisposers = registerRoutes(ctx, store, () => state, tick, () => tuning);
  } catch (e) {
    ctx.logger?.warn?.('[dsh-mood-changes] route registration error:', e);
  }

  // --- Settings page API ---
  try {
    routeDisposers.push(...registerSettingsRoutes(ctx, {
      config,
      worldDir,
      store,
      getTuning: () => tuning,
      setTuning: (next) => { tuning = next; },
    }));
  } catch (e) {
    ctx.logger?.warn?.('[dsh-mood-changes] settings API registration error:', e);
  }

  // --- Tools/result → boredom drop ---
  // 会话归属判定：思念/无聊的降值只认她的会话。tools/result 是 Scoped 事件，
  // this 绑定发起 agent 的 scope；多路径提取 sessionId，取不到时按旧行为（降）。
  const offToolsResult = ctx.on('tools/result', function (exec) {
    if (!state) return;
    let sessionId = null;
    try {
      const scoped = this;
      if (scoped?.scope?.session?.id) sessionId = scoped.scope.session.id;
      else if (scoped?.session?.id) sessionId = scoped.session.id;
      else if (exec?.agent?.session?.id) sessionId = exec.agent.session.id;
      else if (exec?.agent?.id) sessionId = exec.agent.id;
      else if (exec?.sessionId) sessionId = exec.sessionId;
    } catch {}
    if (hasSessionRestriction() && sessionId) {
      const target = targetSessionId();
      if (!target || String(sessionId) !== target) return;
    }
    const now = Date.now();
    // 本轮调过 qq_bridge_send 以外的工具才算「干过活」。
    if (sessionId && exec?.name !== 'qq_bridge_send') turnHasWork.set(sessionId, true);
    const first = Boredom.drop(state.boredom, now, 'tool', tuning);
    if (first > 0) {
      Boredom.startCountWindow(state.boredom, now);
      if (sessionId) aTurn.set(sessionId, true);
      fireAndForget(log.append({
        ts: now, block: '无聊', emotion: '无聊',
        delta: -Math.round(first * 10) / 10,
        reason: `做了件事（${exec.name}）×${tuning?.boredom?.toolFactor ?? 0.6}`
      }));
      stateDirty = true;
      saveStateIfDirty(now).catch(() => {});
    }
  });

  // --- Init ---
  init().then(() => {
    ctx.logger?.info?.('[dsh-mood-changes] Initialized with worldDir:', worldDir);
    // 补注册：插件启动时已经在跑的 agent 不会再触发 agent/created。
    try {
      const agents = ctx.get('agents');
      for (const agent of agents?.list?.() ?? []) {
        if (agent?.ctx && !statusBars.has(agent.id)) statusBars.set(agent.id, new StatusBar(agent));
      }
      ctx.logger?.info?.('[dsh-mood-changes] statusBars backfilled:', statusBars.size);
    } catch (e) {
      ctx.logger?.warn?.('[dsh-mood-changes] statusBars backfill error:', e);
    }
  }).catch(e => {
    ctx.logger?.warn?.('[dsh-mood-changes] init error:', e);
  });

  // --- Cleanup ---
  return () => {
    tickInterval();
    for (const d of toolDisposers) d();
    for (const d of routeDisposers) { try { d(); } catch {} }
    for (const off of [offSessionEvent, offSessionDisposed, offAgentCreated, offAgentDisposed, offToolsResult]) {
      if (typeof off === 'function') { try { off(); } catch {} }
    }
    if (stateDirty && state) {
      store.saveState(state).catch(() => {});
    }
  };
}
