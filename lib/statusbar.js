import { randomUUID } from 'node:crypto';

const SELF_SOURCE = { kind: 'plugin:dsh-mood-changes' };

/**
 * 只负责「敲门」（思念 / 无聊 提醒她活动一下）。
 * 六情状态条 / systemPrompt.context 已随六情一起移除。
 * 所有注入消息带 source.kind 'plugin:dsh-mood-changes'，插件自己的监听器据此跳过。
 */
export class StatusBar {
  /**
   * @param {object} agent - the DSH Agent instance (has .inject()/.followup())
   */
  constructor(agent) {
    this.agent = agent;
  }

  /** 构造带 id/source 的 user 消息（缺 id 会让归档校验整份失败）。 */
  _message(text) {
    return {
      role: 'user',
      id: randomUUID(),
      content: [{ type: 'text', text }],
      source: SELF_SOURCE
    };
  }

  /**
   * 敲门：要她**真的收到**，所以走 `followup`（排队下一轮 + 叫醒驱动）。
   * 没有 followup 的宿主退回 inject（至少不会丢）。
   * @returns {boolean} 是否已交出去
   */
  knock(text) {
    const msg = this._message(text);
    try {
      if (typeof this.agent.followup === 'function') {
        this.agent.followup(msg);
        return true;
      }
      if (typeof this.agent.inject === 'function') {
        this.agent.inject(msg);
        return true;
      }
    } catch (e) {
      // agent may be disposed
    }
    return false;
  }
}
