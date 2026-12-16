/**
 * Message source classification (pure).
 *
 * Shared by the mood feature so that "owner speaking" and "a human turn"
 * use the same definition. QQ bridge messages carry their speaker in the
 * injected text header; no QQ account id is available here.
 */

/** Extract plain text from a message whose content may be a string or blocks. */
export function textOf(message) {
  const c = message?.content;
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.filter((b) => b && b.type === 'text').map((b) => b.text || '').join('');
  return '';
}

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
export function isSystemSource(kind) {
  return NON_HUMAN_KINDS.has(kind) || AUTOMATED_KINDS.has(kind);
}

/**
 * 解析 QQ 桥消息头「[QQ · 私聊] 昵称：正文」。
 * @param {string} text - 消息正文
 * @returns {{who: string, isPrivate: boolean}|null}
 */
export function qqSpeaker(text) {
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
 *  - 宿主脚手架、定时任务投递（schedule）、其他插件的注入、她自己的敲门 → 不是。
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
