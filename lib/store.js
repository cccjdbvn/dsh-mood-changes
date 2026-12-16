import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

const MOOD_DIR = 'mood';
const STATE_FILE = 'state.json';

/** Atomic write: tmp file + rename, so a crash never leaves half a JSON. */
async function atomicWrite(path, content) {
  const tmp = path + '.tmp';
  await writeFile(tmp, content, 'utf-8');
  await rename(tmp, path);
}

/** 精简版：只保留思念 / 无聊 两条时间线（六情与判官已移除）。 */
const DEFAULT_STATE = {
  missing: { value: 0, lastDropAt: 0, lastNotifyAt: 0, lastRoll: null, lastRollHit: false, lastHitAt: 0, manualDay: '', manualSum: 0 },
  boredom: { value: 0, lastAAt: 0, lastMsgAt: 0, lastToolAt: 0, lastNotifyAt: 0, lastRoll: null, lastRollHit: false },
  lastTickAt: 0,
  lastInjectAt: 0,
  lastActiveAt: 0,
  queue: []
};

function resolvePath(worldDir, ...parts) {
  if (!worldDir) throw new Error('worldDir not configured');
  return join(worldDir, ...parts);
}

export class MoodStore {
  constructor(worldDir) {
    this.worldDir = worldDir;
  }

  moodDir() {
    return resolvePath(this.worldDir, MOOD_DIR);
  }

  async ensureDir() {
    await mkdir(this.moodDir(), { recursive: true });
  }

  async loadState() {
    try {
      const raw = await readFile(join(this.moodDir(), STATE_FILE), 'utf-8');
      const parsed = JSON.parse(raw.replace(/^\uFEFF/, ''));
      return {
        ...DEFAULT_STATE,
        ...parsed,
        missing: { ...DEFAULT_STATE.missing, ...(parsed.missing || {}) },
        boredom: { ...DEFAULT_STATE.boredom, ...(parsed.boredom || {}) },
      };
    } catch {
      return {
        ...DEFAULT_STATE,
        missing: { ...DEFAULT_STATE.missing },
        boredom: { ...DEFAULT_STATE.boredom },
      };
    }
  }

  async saveState(state) {
    await this.ensureDir();
    const toWrite = { ...state };
    if (toWrite.queue && toWrite.queue.length > 100) {
      toWrite.queue = toWrite.queue.slice(-100);
    }
    await atomicWrite(join(this.moodDir(), STATE_FILE), JSON.stringify(toWrite, null, 2));
  }

  enqueue(state, entry) {
    if (!state.queue) state.queue = [];
    state.queue.push(entry);
  }

  drainQueue(state) {
    const q = state.queue || [];
    state.queue = [];
    return q;
  }
}
