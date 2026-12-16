import { MoodLog } from './log.js';
import { isNightHour } from './tuning.js';

const INITIAL = {
  missing: { value: 0, lastRoll: 0, lastRollHit: false },
  boredom: { value: 0, lastRoll: 0, lastRollHit: false },
  lastTickAt: 0,
  lastInjectAt: 0,
  initializing: true
};

function jsonResponse(obj) {
  return new Response(JSON.stringify(obj), {
    headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }
  });
}

/**
 * 夜晚停掷窗口：夜间窗口内思念/无聊都不掷骰。
 */
export function isNightPaused(now = Date.now(), night) {
  return isNightHour(now, night);
}

/**
 * Register HTTP routes for the panel.
 * 精简版：/state 只给思念 / 无聊；/log 查日志；/tick 调试核算。
 */
export function registerRoutes(ctx, store, getState, onTick, getTuning) {
  const webServer = ctx.get('webServer');
  if (!webServer) {
    ctx.logger?.warn?.('[dsh-mood-changes] webServer not ready; panel routes NOT registered');
    return [];
  }

  const disposers = [];

  // GET /dsh-mood-changes/state — 只返回思念 / 无聊 + 上次掷骰
  const dState = webServer.register({
    kind: 'exact',
    path: '/dsh-mood-changes/state',
    resource: async (_req) => {
      const state = getState();
      if (!state) return jsonResponse(INITIAL);

      return jsonResponse({
        missing: {
          value: Math.round((state.missing?.value || 0) * 10) / 10,
          lastRoll: state.missing?.lastRoll || 0,
          lastRollHit: Boolean(state.missing?.lastRollHit),
        },
        boredom: {
          value: Math.round((state.boredom?.value || 0) * 10) / 10,
          lastRoll: state.boredom?.lastRoll || 0,
          lastRollHit: Boolean(state.boredom?.lastRollHit),
        },
        rollNightPaused: isNightPaused(Date.now(), getTuning?.()?.night),
        lastTickAt: state.lastTickAt || 0,
        lastInjectAt: state.lastInjectAt || 0
      });
    }
  });
  if (typeof dState === 'function') disposers.push(dState);

  // GET /dsh-mood-changes/log?date=YYYY-MM-DD&block=思念
  const dLog = webServer.register({
    kind: 'exact',
    path: '/dsh-mood-changes/log',
    resource: async (req) => {
      const qs = (req.url || '').split('?')[1] || '';
      const params = new URLSearchParams(qs);
      const date = params.get('date') || MoodLog.dateFor(Date.now());
      const block = params.get('block') || null;

      const moodLog = new MoodLog(store.worldDir);
      const entries = await moodLog.read(date, block);

      // 面板显示顺序：按记录时间降序，最新在最上面。
      const ordered = entries
        .slice()
        .sort((a, b) => String(b.time || '').localeCompare(String(a.time || '')));

      return jsonResponse({
        date,
        entries: ordered.map(e => ({ ...e, change: MoodLog.changeText(e) })),
      });
    }
  });
  if (typeof dLog === 'function') disposers.push(dLog);

  // GET /dsh-mood-changes/tick — 立刻跑一次完整 tick（会改账，调试用）
  if (typeof onTick === 'function') {
    const dTick = webServer.register({
      kind: 'exact',
      path: '/dsh-mood-changes/tick',
      resource: async (_req) => {
        try {
          await onTick(Date.now());
          const state = getState();
          return jsonResponse({
            ok: true,
            lastTickAt: state?.lastTickAt || 0,
            missing: state?.missing?.value || 0,
            boredom: state?.boredom?.value || 0,
            queue: (state?.queue || []).length
          });
        } catch (error) {
          return jsonResponse({ ok: false, error: String(error?.stack || error) });
        }
      }
    });
    if (typeof dTick === 'function') disposers.push(dTick);
  }

  return disposers;
}
