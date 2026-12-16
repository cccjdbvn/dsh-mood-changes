/**
 * Feature: the 思念 / 无聊 state timeline.
 *
 * All message classification lives in ../source.js, the two pure clocks in
 * ../missing.js and ../boredom.js, and persistence in ../store.js and ../log.js.
 * This file only wires events, timers, knock delivery, tools and routes.
 */
import { MoodStore } from '../store.js';
import { MoodLog } from '../log.js';
import { Missing } from '../missing.js';
import { Boredom } from '../boredom.js';
import { StatusBar } from '../statusbar.js';
import { DEFAULT_TUNING, loadTuning } from '../tuning.js';
import { registerRoutes } from '../routes.js';
import { registerTools } from '../tools.js';
import { textOf, ownerChannel, humanFromSource } from '../source.js';
import { normalize } from 'node:path';

/**
 * @param {object} ctx - Cordis plugin context
 * @param {object} config - merged plugin config
 * @returns {object} controller with dispose/ready/getState and test hooks
 */
export function installMoodFeature(ctx, config) {
  const worldDir = config.worldDir;
  const store = new MoodStore(worldDir);
  const log = new MoodLog(worldDir);
  const ownerNames = config.ownerNames || [];

  let state = null;

  // 运行参数（思念/无聊的增速、衰减冷却、夜间窗口），加载后冻结在内存。
  let tuning = JSON.parse(JSON.stringify(DEFAULT_TUNING));

  // 敲门投送用的 per-agent 实例
  const statusBars = new Map();

  // State write-back throttle: at most once every 3 minutes from message flow
  const STATE_SAVE_INTERVAL = 180000;
  let lastStateSaveAt = 0;
  let stateDirty = false;

  // 无聊轮次计数：A 那轮记第 0 轮；之后每个「调过工具 或 跟人说过话」
  // 的轮 +1。宿主脚手架（系统提示）既不调工具也不算跟人说话，因此不推进计数。
  const turnHasWork = new Map();   // 本轮调过工具（bridge-qq-send 除外）
  const turnHasHuman = new Map();  // 本轮有真人说话（输入框 / QQ 收信）
  const aTurn = new Map();

  // 未完成的异步落盘（store / log）放在这里：dispose()/flush() 会等它们全部结束。
  // 不等待时，测试在清理临时目录的瞬间仍可能有写操作重建文件（ENOTEMPTY/EPERM）。
  const pendingWrites = new Set();

  function trackWrite(promise) {
    const tracked = Promise.resolve(promise).catch(() => {});
    pendingWrites.add(tracked);
    tracked.finally(() => pendingWrites.delete(tracked));
    return tracked;
  }

  async function flush() {
    while (pendingWrites.size > 0) {
      await Promise.all([...pendingWrites]);
    }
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

  // --- Boredom 轮次结算 ---
  // A = 消息 ×msgFactor / 工具 ×toolFactor 真正落地；A 一落地就开窗（A 那轮记第 0 轮）。
  // A 后一个窗口内数到第 N 个「调过工具 或 跟人说过话」的轮 → B；B 刷新 A 的 CD。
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
      trackWrite(saveStateIfDirty(now));
      return;
    }
    if (r.b > 0) {
      const secondAt = tuning?.boredom?.toolSecondAt ?? 5;
      const factor = tuning?.boredom?.toolFactor ?? 0.6;
      trackWrite(log.append({
        ts: now, block: '无聊', emotion: '无聊',
        delta: -Math.round(r.b * 10) / 10,
        reason: `A 后第 ${secondAt} 轮 ×${factor}`
      }));
      stateDirty = false;
      lastStateSaveAt = now;
      trackWrite(store.saveState(state));
      return;
    }
    if (r.turnCount > 0) {
      stateDirty = true;
      trackWrite(saveStateIfDirty(now));
    }
  }

  // --- Tick ---
  async function tick(now) {
    if (!state) return;

    // freeze while offline — elapsed time capped at one tick
    const dtMs = Math.min(now - (state.lastTickAt || 0), config.tickIntervalMs || 900000);
    if (dtMs < 60000) return;

    const missingResult = Missing.tick(state.missing, now, 1, 0, tuning);
    Boredom.tick(state.boredom, now, 0, tuning);

    if (missingResult.crossedThreshold) {
      trackWrite(log.append({
        ts: now, block: '思念', emotion: '思念',
        delta: Math.round(missingResult.delta * 10) / 10,
        reason: `跨档：→ ${missingResult.thresholdLabel}`,
        stateNote: '—'
      }));
    }

    stateDirty = false;
    lastStateSaveAt = now;
    state.lastTickAt = now;
    await trackWrite(store.saveState(state));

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

    // B 的轮次计数：本轮只要有真人说话（输入框 / QQ 收信）就记一笔——
    // 正文为空也算（表情、图片这种），但宿主脚手架不算。放在 text 判空前。
    if (humanFromSource(kind, text)) turnHasHuman.set(sessionId, true);

    if (!text.trim()) return;

    // 思念衰减只在两个通道触发：桌面端对话框 / QQ 私聊里的主人。
    const channel = ownerChannel(kind, text, ownerNames);
    const logBatch = [];

    // Boredom drop: any message → ×msgFactor。A 落地即开轮次窗口（第 0 轮）。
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

    // Missing drop: only owner (桌面输入 / QQ 私聊主人)。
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
        trackWrite(store.saveState(state));
      }
    }

    if (logBatch.length > 0) trackWrite(log.appendBatch(logBatch));

    stateDirty = true;
    trackWrite(saveStateIfDirty(now));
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
    } catch (error) {
      ctx.logger?.warn?.('[dsh-mood-changes] session/event error:', error);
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
    } catch (error) {
      ctx.logger?.warn?.('[dsh-mood-changes] tick error:', error);
    }
  }, config.tickIntervalMs || 900000);

  // --- Register tools ---
  let toolDisposers = [];
  try {
    toolDisposers = registerTools(ctx, store);
  } catch (error) {
    ctx.logger?.warn?.('[dsh-mood-changes] tool registration error:', error);
  }

  // --- Register HTTP routes for the panel ---
  let routeDisposers = [];
  try {
    routeDisposers = registerRoutes(ctx, store, () => state, tick, () => tuning);
  } catch (error) {
    ctx.logger?.warn?.('[dsh-mood-changes] route registration error:', error);
  }

  // --- Tools/result → boredom drop ---
  // tools/result is a Scoped event; `this` binds to the agent that ran the tool.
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
    } catch { /* ignore scope extraction failures */ }
    if (hasSessionRestriction() && sessionId) {
      const target = targetSessionId();
      if (!target || String(sessionId) !== target) return;
    }
    const now = Date.now();
    // 本轮调过 bridge-qq-send 以外的工具才算「干过活」。
    if (sessionId && exec?.name !== 'bridge-qq-send') turnHasWork.set(sessionId, true);
    const first = Boredom.drop(state.boredom, now, 'tool', tuning);
    if (first > 0) {
      Boredom.startCountWindow(state.boredom, now);
      if (sessionId) aTurn.set(sessionId, true);
      trackWrite(log.append({
        ts: now, block: '无聊', emotion: '无聊',
        delta: -Math.round(first * 10) / 10,
        reason: `做了件事（${exec.name}）×${tuning?.boredom?.toolFactor ?? 0.6}`
      }));
      stateDirty = true;
      trackWrite(saveStateIfDirty(now));
    }
  });

  // --- Init ---
  const ready = init().then(() => {
    ctx.logger?.info?.('[dsh-mood-changes] Initialized with worldDir:', worldDir);
    // 补注册：插件启动时已经在跑的 agent 不会再触发 agent/created。
    try {
      const agents = ctx.get('agents');
      for (const agent of agents?.list?.() ?? []) {
        if (agent?.ctx && !statusBars.has(agent.id)) statusBars.set(agent.id, new StatusBar(agent));
      }
      ctx.logger?.info?.('[dsh-mood-changes] statusBars backfilled:', statusBars.size);
    } catch (error) {
      ctx.logger?.warn?.('[dsh-mood-changes] statusBars backfill error:', error);
    }
  }).catch((error) => {
    ctx.logger?.warn?.('[dsh-mood-changes] init error:', error);
  });

  // --- Cleanup ---
  function dispose() {
    try { tickInterval(); } catch { /* ignore */ }
    for (const d of toolDisposers) { try { d(); } catch { /* ignore */ } }
    for (const d of routeDisposers) { try { d(); } catch { /* ignore */ } }
    for (const off of [offSessionEvent, offSessionDisposed, offAgentCreated, offAgentDisposed, offToolsResult]) {
      if (typeof off === 'function') { try { off(); } catch { /* ignore */ } }
    }
    if (stateDirty && state) {
      stateDirty = false;
      trackWrite(store.saveState(state));
    }
    return flush();
  }

  return {
    store,
    log,
    ready,
    dispose,
    flush,
    tick,
    getState: () => state,
    getTuning: () => tuning,
    handleUserMessage: onUserMessage,
    settleBoredomTurn,
  };
}
