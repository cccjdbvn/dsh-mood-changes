import { MoodLog } from './log.js';

/**
 * 精简版工具：只保留 mood_log（查思念 / 无聊的日志）。
 * mood_settle（判句核算）、mood_rollback（六情回滚）、mood_baseline（六情基线）
 * 都随六情/判官一起移除。
 */
export function registerTools(ctx, store) {
  const tools = ctx.get('tools');
  if (!tools) return [];

  const disposers = [];

  disposers.push(tools.register({
    name: 'mood_log',
    description: '查询指定日期的情绪日志（思念 / 无聊），可按块筛选。时间=记录时刻，生效=衰减起点。',
    parameters: {
      type: 'object',
      properties: {
        date: { type: 'string', description: '日期，YYYY-MM-DD 格式；不填默认今天' },
        block: { type: 'string', description: '块筛选：思念/无聊；不填返回全部', enum: ['思念', '无聊'] }
      },
      required: []
    },
    output: {
      schema: { type: 'object', properties: { date: { type: 'string' }, entries: { type: 'array' } } },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }]
    },
    async execute(args) {
      const moodLog = new MoodLog(store.worldDir);
      const date = args.date || MoodLog.dateFor(Date.now());
      const entries = await moodLog.read(date, args.block || null);
      return { date, entries };
    }
  }));

  return disposers;
}
