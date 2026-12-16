# dsh-mood-changes（0.3.0 合并版）· 情绪引擎 + 记忆库分值

给智能体装两套功能：**思念 / 无聊**情绪线，以及原 `dsh-memory-score` 的记忆库分值账本。情绪部分不判情绪、不调用任何模型。

## 情绪线

1. **思念**：没人说话时自己涨（夜里慢）；主人说话 ×0.8（1 小时一次，减值入日志）；跨档加一笔；到 30 起掷骰敲门（≥80 直接）。
2. **无聊**：没人理时自己涨（夜里不涨）；有人说话 ×0.7、她干活 ×0.6——合并成事件 A，共用 1 小时 CD；A 后第 5 个「跟人说过话或调过工具」的轮再 ×0.6（B，系统提示 / 定时任务不算一轮），B 刷新 CD；到 50 起掷骰敲门（≥80 直接）。
3. **记账**：每笔变化写进当天日志（时间/情绪/变化/原因/状态/生效），可查。
4. **显示**：输入框下药丸（思念/无聊谁高显示谁）+ 卡片（两条进度条 + 上次掷骰 + 日志页）。

## 记忆库分值（原 dsh-memory-score）

1. **加分**：`read` / `edit` / `write` 落在 `memoryRoot\<块>\<主体>\` 下（有 `.id`），或 `wiki_open` 按页名打开认识页 → 主体 +`step`（默认 10）；同一天只加一次，`fixed: true` 不涨分；`grep` / `glob` 不算。
2. **减分**：每个主体每天 -1（跨多天一次补够），`fixed: true` 不减；默认每 60 秒看一次日期（`memoryTickIntervalMs`）。
3. **清单**：跨阈值整份重写 `该变薄了.md`；分最高的 8 个主体进 `霸榜.md`，**每块贴整页原文**；`摘要.md` 按块列全部主体、分高在前、同分按 `subOrder`。`认识` 页不进霸榜和摘要。
4. **不改正文**：分值只写 `score.json` / `认识/_score/<页名>.json`。

## 数据

- 情绪：`worldDir/mood/state.json`、`worldDir/mood/tuning.json`（运行参数，无设置页，手改后重启读取）、`worldDir/room/情绪日志/YYYY-MM-DD.md`（04:00 切天）。
- 记忆：`memoryRoot/<块>/<主体>/{.id,score.json,正文.md}`、`memoryRoot/_tick.json`（或 `tickPath`）、`memoryRoot/{该变薄了.md,霸榜.md,摘要.md}`（摘要名可用 `summaryFile`）、`wikiRoot/<页名>.md` 与 `wikiRoot/_score/<页名>.json`。

## 配置项

| 配置项 | 默认 | 说明 |
|---|---|---|
| `worldDir` | （空） | 世界目录（情绪数据和日志的存放地）；留空 = 情绪模块不启动 |
| `targetWorkspaceDir` | （空） | 她的工作目录：自动认该目录下最新创建、未归档、活着的根会话；敲门投送和降值都认它 |
| `targetSessionId` | （空） | 【已弃用】按会话 id 认；没有 `targetWorkspaceDir` 时才生效 |
| `ownerNames` | `[]` | 主人在 QQ 消息里的显示名（思念只对私聊里的这些人降） |
| `tickIntervalMs` | 900000 | 情绪心跳间隔（默认 15 分钟） |
| `memoryRoot` | （空） | 记忆根绝对路径（`块\主体\` 两层）；留空 = 记忆评分模块不启动 |
| `wikiRoot` | （空） | 认识根绝对路径（一页一个文件）；留空 = 不认认识页 |
| `tickPath` | （空） | 上次跑减分的日子文件；留空 = `<memoryRoot>\_tick.json` |
| `memoryTickIntervalMs` | 60000 | 记忆评分多久看一次日期（默认 60 秒） |
| `step` | 10 | 翻一次加多少分 |
| `cap` | 100 | 加分封顶 |
| `initial` | 50 | 新主体的初始分 |
| `thinAt` | 40 | 低于这个分 → 概括改到 15 字内 |
| `titleAt` | 20 | 低于这个分 → 只留标题 |
| `summaryFile` | `摘要.md` | 摘要文件名（在 `memoryRoot` 下） |
| `blockOrder` | 关系网,想做的事,做事的手艺,读过的书,想明白的事 | 摘要里块的先后 |
| `subOrder` | 主人>汐涟>外人>很想做>想做>有想法>画画>工具>写法>说话>语音>三体>格林童话>别的>关于我 | 同分时的先后（同块内比较） |

`worldDir` 和 `memoryRoot` 可只配一个：两个都留空时插件不启动；至少配一个。

**两个时间分开**：`tickIntervalMs` 管情绪（多久涨一次、何时掷骰），`memoryTickIntervalMs` 管记忆评分（多久检查一次是否跨日减分）；互不影响。

## 模型可用的工具

- `mood_log` — 按天查思念 / 无聊的日志，可按块筛选
- 记忆评分没有模型工具：自动观察 `read` / `edit` / `write` / `wiki_open` 的结果

## 注意

- 不判情绪、不调模型；六情 + 判官的完整版备份在 `F:\DSH\plugins-backups\dsh-mood-changes-v2`。
- 思念只认两处：桌面端对话框输入（`source.kind = 'user'`），或 QQ 私聊里 `ownerNames` 的昵称；`runtime-context` / `time-context` 等脚手架、定时任务（`schedule`）、其它非输入框来源都不算。
- 思念的减值会写进日志（原因「桌面输入 ×0.8」/「QQ 主人说话 ×0.8」）；QQ 侧按昵称认人，桥的消息里没有发信人 QQ 号。
- 夜里 23–07：不掷骰、不涨无聊、思念减速。
- 设置界面已移除：没有 `settings.section` / `settings.plugins.tab`，也没有 `/dsh-mood-changes/config`、`/dsh-mood-changes/tuning`。插件配置只能改 profile 的 `cordis.patch.yml` 中 `dsh-mood-changes` 的 `config`（重启生效）。
- 不要再同时启用独立的 `dsh-memory-score`：功能已并入本插件，同时启用会重复写同一份记忆数据。
- 测试在插件目录运行 `node run-tests.mjs`，期望计数以 `run-tests.mjs` 的 `SUITES` 清单为准。
