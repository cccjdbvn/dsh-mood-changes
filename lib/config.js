import Schema from '@deepseek-ai/schemastery';

/**
 * Merged configuration: the original mood engine plus the memory-score ledger.
 * `tickIntervalMs` belongs to the mood clock; the memory ledger keeps its own
 * `memoryTickIntervalMs` so the two timers can differ.
 */
export const Config = Schema.object({
  // ── 情绪：思念 / 无聊 ──────────────────────────────────────────────
  worldDir: Schema.string().default('').description('世界目录路径（存放 state 和日志）；留空 = 情绪模块不启动'),
  tickIntervalMs: Schema.number().default(900000).description('情绪 tick 间隔（毫秒，默认 15 分钟）'),
  ownerNames: Schema.array(Schema.string()).default([]).description('主人在 QQ 消息里的显示名；群聊一律不降思念，私聊且名字在列表里才降'),
  // 已弃用：认家只按 targetWorkspaceDir。
  targetSessionId: Schema.string().default('').description('【已弃用】按会话 id 认她的会话；请改用 targetWorkspaceDir，配了目录后本字段不生效'),
  targetWorkspaceDir: Schema.string().default('').description('她的工作目录：插件自动认这个目录下最新创建、未归档、活着的根会话；敲门投送、思念/无聊降值都用它；换会话自动跟上'),

  // ── 记忆库分值账本（原 dsh-memory-score） ─────────────────────────
  memoryRoot: Schema.string().default('').description('记忆根绝对路径（块\\主体\\ 两层）；留空 = 记忆评分模块不启动'),
  wikiRoot: Schema.string().default('').description('认识根绝对路径（一页一个文件）；留空 = 不认认识页'),
  tickPath: Schema.string().default('').description('上次跑减分的日子；留空 = <memoryRoot>\\_tick.json'),
  memoryTickIntervalMs: Schema.number().default(60000).description('记忆评分多久看一次日期（毫秒，默认 60 秒）'),
  step: Schema.number().default(10).description('翻一次加多少分'),
  cap: Schema.number().default(100).description('加分封顶'),
  initial: Schema.number().default(50).description('新主体的初始分'),
  thinAt: Schema.number().default(40).description('低于这个分 → 概括改到 15 字内'),
  titleAt: Schema.number().default(20).description('低于这个分 → 只留标题'),
  summaryFile: Schema.string().default('摘要.md').description('摘要文件的名字（在 memoryRoot 下）'),
  blockOrder: Schema.string().default('关系网,想做的事,做事的手艺,读过的书,想明白的事').description('摘要里块的先后（逗号分隔）；不在表里的排后面'),
  subOrder: Schema.string().default('主人>汐涟>外人>很想做>想做>有想法>画画>工具>写法>说话>语音>三体>格林童话>别的>关于我').description('同分时的先后（> 分隔）；只跟同块内的比'),
});
