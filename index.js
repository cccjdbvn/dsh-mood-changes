/**
 * dsh-mood-changes facade.
 *
 * Two independent features share one plugin:
 *   - mood timeline (思念 / 无聊)   -> lib/features/mood.js
 *   - memory score ledger (merged) -> lib/features/memory.js
 *
 * This entry point only builds configuration, mounts whichever feature is
 * configured, and re-exports the public helpers tests/callers used before.
 */
import { Config } from './lib/config.js';
import { installMoodFeature } from './lib/features/mood.js';
import { installMemoryFeature } from './lib/features/memory.js';

export { Config };
export {
  textOf,
  qqSpeaker,
  ownerChannel,
  ownerFromSource,
  humanFromSource,
} from './lib/source.js';
export {
  createStore,
  createMemoryStore,
  localDate,
  daysBetween,
} from './lib/memory-store.js';

/** Timer APIs (ctx.interval) and tools need their services as declared dependencies. */
export const inject = ['tools', 'timer', 'webServer'];

/**
 * @param {object} ctx - Cordis plugin context
 * @param {object} [config] - already validated by Config; defaults are filled here too
 */
export function apply(ctx, config = {}) {
  const cfg = config || {};
  let mood = null;
  let memory = null;

  if (cfg.worldDir) {
    try {
      mood = installMoodFeature(ctx, cfg);
    } catch (error) {
      ctx.logger?.warn?.('[dsh-mood-changes] mood feature init error:', error);
    }
  } else {
    ctx.logger?.info?.('[dsh-mood-changes] worldDir not configured; mood feature inactive');
  }

  if (cfg.memoryRoot) {
    try {
      memory = installMemoryFeature(ctx, cfg);
    } catch (error) {
      ctx.logger?.warn?.('[dsh-mood-changes] memory feature init error:', error);
    }
  } else {
    ctx.logger?.info?.('[dsh-mood-changes] memoryRoot not configured; memory scoring inactive');
  }

  if (!mood && !memory) {
    ctx.logger?.warn?.('[dsh-mood-changes] neither worldDir nor memoryRoot configured; plugin inactive');
    return undefined;
  }

  return () => {
    // 各 feature 的 dispose 可能同步返回，也可能返回等待挂起落盘的 Promise；
    // 都调用一次，有 Promise 时等它们收尾；全是同步时仍返回 undefined。
    const pending = [];
    for (const feature of [mood, memory]) {
      try {
        const result = feature?.dispose?.();
        if (result && typeof result.then === 'function') pending.push(result);
      } catch { /* ignore */ }
    }
    if (pending.length === 0) return undefined;
    return Promise.allSettled(pending).then(() => undefined);
  };
}
