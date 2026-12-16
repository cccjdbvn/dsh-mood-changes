/**
 * Feature: memory scoring (merged from dsh-memory-score).
 *
 * Observes read/edit/write/wiki_open results, bumps the touched subject,
 * runs the daily subtraction tick, and refreshes the generated lists.
 * It never changes memory page contents.
 */
import {
  createMemoryStore,
  pickPath,
  pickTitle,
  READ_WRITE_TOOLS,
} from '../memory-store.js';

function makeLog(ctx) {
  return {
    info: (message) => ctx.logger?.info?.(`memory-score: ${message}`),
    warn: (message) => ctx.logger?.warn?.(`memory-score: ${message}`),
  };
}

/**
 * @param {object} ctx - Cordis plugin context
 * @param {object} config - merged plugin config (memoryRoot, memoryTickIntervalMs, ...)
 * @returns {{store: object, dispose: Function}|null}
 */
export function installMemoryFeature(ctx, config) {
  if (!config?.memoryRoot) return null;

  const log = makeLog(ctx);
  const store = createMemoryStore(config, log);

  /** 任何回调入口都包一层：插件 bug 不能冒泡成宿主崩溃。 */
  function guarded(label, fn) {
    return (...args) => {
      try {
        const out = fn(...args);
        if (out && typeof out.then === 'function') {
          out.catch((error) => log.warn(`${label} failed: ${error?.message ?? error}`));
        }
        return out;
      } catch (error) {
        log.warn(`${label} failed: ${error?.message ?? error}`);
        return undefined;
      }
    };
  }

  function rewriteLists() {
    try {
      store.writeTopList();
      store.writeSummary();
    } catch (error) {
      log.warn(`写霸榜/摘要失败：${error?.message ?? error}`);
    }
  }

  // 1) Tool results: observe only, never change the page body.
  const offToolResult = ctx.on(
    'tools/result',
    guarded('tools/result', (exec) => {
      const tool = exec?.name;
      if (!tool) return;

      if (tool === 'wiki_open') {
        const title = pickTitle(exec.arguments);
        if (title) {
          const r = store.bumpWiki(title);
          if (r?.changed) rewriteLists();
        }
        return;
      }

      if (!READ_WRITE_TOOLS.has(tool)) return;
      const path = pickPath(exec.arguments);
      if (path) {
        const r = store.bumpPath(path);
        if (r?.changed) rewriteLists();
      }
    }),
  );

  // 2) Daily subtraction: check every interval, but only run when the date changed.
  let stopTimer = () => {};
  const runAtStart = () => {
    try {
      store.tick();
    } catch (error) {
      log.warn(`首次 tick 失败：${error?.message ?? error}`);
    }
    // 当天 tick 已跑过会短路，榜单和摘要仍要保证是新的。
    rewriteLists();
  };
  const startTimer = () => {
    runAtStart();
    const intervalMs = Math.max(5000, Number(config.memoryTickIntervalMs) || 60000);
    const timer = setInterval(() => {
      try {
        store.tick();
      } catch (error) {
        log.warn(`tick 失败：${error?.message ?? error}`);
      }
    }, intervalMs);
    stopTimer = () => clearInterval(timer);
    return stopTimer;
  };

  if (typeof ctx.effect === 'function') {
    ctx.effect(startTimer);
  } else {
    startTimer();
  }

  log.info(`记账中：${store.root}${store.wikiRoot ? ` + ${store.wikiRoot}` : ''}`);

  return {
    store,
    dispose() {
      try { offToolResult?.(); } catch { /* ignore */ }
      try { stopTimer(); } catch { /* ignore */ }
    },
  };
}
