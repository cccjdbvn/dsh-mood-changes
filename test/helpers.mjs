import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export function tempDir(prefix = 'dsh-mood-test-') {
  return mkdtempSync(join(tmpdir(), prefix));
}

export function removeDir(dir) {
  rmSync(dir, { recursive: true, force: true });
}

/**
 * Minimal Cordis-like context for feature tests.
 * - logger captures messages
 * - on() keeps listeners, emit()/emitScoped() invoke them
 * - interval() tracks real timers and returns a disposer
 * - effect() runs immediately like Cordis and stores the returned disposer
 */
export function makeFakeCtx(services = {}) {
  const listeners = new Map();
  const intervals = new Set();
  const effects = [];
  const logs = { info: [], warn: [] };

  const ctx = {
    logger: {
      info: (...args) => logs.info.push(args.map(String).join(' ')),
      warn: (...args) => logs.warn.push(args.map(String).join(' ')),
    },
    get(name) {
      return services[name];
    },
    on(event, handler) {
      const set = listeners.get(event) || new Set();
      set.add(handler);
      listeners.set(event, set);
      return () => set.delete(handler);
    },
    emit(event, ...args) {
      for (const handler of [...(listeners.get(event) || [])]) handler.apply(null, args);
    },
    emitScoped(event, thisArg, ...args) {
      for (const handler of [...(listeners.get(event) || [])]) handler.apply(thisArg, args);
    },
    interval(fn, ms) {
      const id = setInterval(fn, ms);
      intervals.add(id);
      return () => {
        clearInterval(id);
        intervals.delete(id);
      };
    },
    effect(fn) {
      const dispose = fn();
      effects.push(dispose);
      return () => {
        try { dispose?.(); } catch { /* ignore */ }
      };
    },
    listeners,
    logs,
    intervals,
    services,
    emitCount(event) {
      return listeners.get(event)?.size ?? 0;
    },
    dispose() {
      for (const id of intervals) clearInterval(id);
      intervals.clear();
      for (const dispose of effects) {
        try { dispose?.(); } catch { /* ignore */ }
      }
    },
  };

  return ctx;
}

export function withRandom(value, fn) {
  const original = Math.random;
  Math.random = () => value;
  try {
    return fn();
  } finally {
    Math.random = original;
  }
}
