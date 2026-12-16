# dsh-mood-changes（0.3.0 · 合并版）

给 DSH 的智能体装两套东西：

1. **情绪线**：随时间走的**思念**和**无聊**，纯时间/交互驱动，不判情绪、不调用任何模型。
2. **记忆库分值账本**：原 `dsh-memory-score` 的全部功能——翻阅加分、每日减分、生成 `该变薄了.md` / `霸榜.md` / `摘要.md`。

> 0.3.0 起记忆评分已并入本插件。**不要再同时启用独立的 `dsh-memory-score`**，否则两边会写同一份记忆数据。

## 情绪：思念 / 无聊

### 思念
- **增长**：每 15 分钟 +0.5；夜间（23–07）×0.4；跨档（30/60/80）额外加 2–4 / 4–8 / 8–12。
- **降值**：只有**主人**说话才 ×0.8，1 小时冷却（`lastHitAt`），**每笔减值都写进日志**（原因 `桌面输入 ×0.8` / `QQ 主人说话 ×0.8`）。
  - 「主人」= **桌面端对话框输入**（`source.kind = 'user'`），或 QQ 桥的**私聊**且昵称在 `ownerNames` 里；
  - 群聊、别人、解析不出昵称 → 不降；
  - `rpc` / `action-cards` / 其它非输入框来源、宿主脚手架（`runtime-context` 等）、定时任务（`schedule`）都不算主人。
- **敲门**：30 起掷骰，45 分钟一次，夜里停掷，≥80 直接敲门；交付成功才记 `lastNotifyAt`。

### 无聊
- **增长**：每 15 分钟 +4.5；夜间不涨。
- **降值（A）**：消息 ×0.7、工具 ×0.6——**消息与工具合并成同一个事件 A**，共用一条 1 小时 CD。
- **轮次计数（B）**：A 落地即开窗（A 那轮记第 0 轮）；之后每个**跟人说过话或调过工具**的轮 +1（同一轮调 48 次工具也只算一轮；纯 `bridge-qq-send` 不算干活；宿主脚手架、定时任务、她自己的敲门都不算一轮）；A 后 1 小时内数到**第 5 轮** → 再追加 ×0.6（B），只一次；B 之后关窗、并**刷新 A 的 1 小时 CD**；数到第 5 轮时已超窗 → 本次 B 作废。
- **敲门**：50 起掷骰，45 分钟一次，夜里停掷，≥80 直接敲门；交付成功才记 `lastNotifyAt`。

### 面板
- 输入框下一枚药丸：思念 / 无聊谁高显示谁（数值）。
- 点开卡片：两条进度条 + 「上次掷骰」一行（掷中/未掷中 · N 分钟前；没掷过「未掷过」；夜间「夜晚停掷」）+ 日志页（日期/块筛选，最新在前）。

## 记忆库分值（原 dsh-memory-score）

- **认路加分**：`read` / `edit` / `write` 的路径落在 `memoryRoot\<块>\<主体>\` 下（该主体目录有 `.id`），或 `wiki_open` 按页名打开认识页 → 该主体 +`step`（默认 +10）。**同一天只加一次**，翻完立刻落盘；`grep` / `glob` 不算。`fixed: true` 的主体不涨分。
- **每天减分**：每个主体每天 -1，错过一次 tick 会按天数一次减够；`fixed: true` 不减。默认每 60 秒（`memoryTickIntervalMs`）看一次日期，只有日期变了才真正跑减分。
- **出清单**（整份重写，不追加）：
  - `该变薄了.md`：低于 `thinAt` 提示概括改到 15 字内，低于 `titleAt` 提示只留标题，0 分提示待移出；
  - `霸榜.md`：分最高的 **8** 个主体，每块直接贴该主体的**整页原文**（不只是标题+一句概括）；`认识` 页不进；
  - `摘要.md`：按块列全部主体，块内分高的在前，同分按 `subOrder` 排；`认识` 页不进。
- **不碰注入、不改正文**：分值只写 `score.json` / `认识/_score/<页名>.json`。

## 数据文件

情绪：

- `worldDir/mood/state.json`：思念 / 无聊的当前值、上次降值/掷骰时刻等。
- `worldDir/mood/tuning.json`：运行参数（思念 / 无聊增速、衰减系数、冷却、夜间窗口）。没有设置页可改；手改后在启动时读取，重启 DSH 生效。
- `worldDir/room/情绪日志/YYYY-MM-DD.md`：情绪日志（**04:00 切天**）。

记忆：

- `memoryRoot/<块>/<主体>/`：`.id`（一行标识，缺了不认这个主体）、`score.json`（`score` / `updated` / `lastAdd` / `fixed`）、正文 `.md`。
- `memoryRoot/_tick.json`（或 `tickPath` 指定）：上次跑减分的日期。
- `memoryRoot/该变薄了.md`、`memoryRoot/霸榜.md`、`memoryRoot/摘要.md`（摘要文件名可用 `summaryFile` 改）。
- `wikiRoot/<页名>.md` 与 `wikiRoot/_score/<页名>.json`：认识页及其分值。

## 配置项

| 配置项 | 默认 | 说明 |
|---|---|---|
| `worldDir` | （空） | 世界目录（情绪 state / 日志存放地）；留空 = 情绪模块不启动 |
| `targetWorkspaceDir` | （空） | 她的工作目录：自动认该目录下最新创建、未归档、活着的根会话；敲门投送和思念/无聊降值都认它（配了它优先于 `targetSessionId`） |
| `targetSessionId` | （空） | 【已弃用】按会话 id 认她的会话；没有 `targetWorkspaceDir` 时才生效，建议改用目录 |
| `ownerNames` | `[]` | 主人在 QQ 消息里的显示名；**也可以填 QQ 号**（昵称取不到时桥会把号码当发信人写出来）。思念只对私聊里的这些人降 |
| `tickIntervalMs` | 900000 | **情绪** tick 间隔（毫秒，默认 15 分钟） |
| `memoryRoot` | （空） | 记忆根绝对路径（`块\主体\` 两层）；留空 = 记忆评分模块不启动 |
| `wikiRoot` | （空） | 认识根绝对路径（一页一个文件）；留空 = 不认认识页 |
| `tickPath` | （空） | 上次跑减分的日子文件；留空 = `<memoryRoot>\_tick.json` |
| `memoryTickIntervalMs` | 60000 | **记忆**评分多久看一次日期（毫秒，默认 60 秒） |
| `step` | 10 | 翻一次加多少分 |
| `cap` | 100 | 加分封顶 |
| `initial` | 50 | 新主体的初始分 |
| `thinAt` | 40 | 低于这个分 → 概括改到 15 字内 |
| `titleAt` | 20 | 低于这个分 → 只留标题 |
| `summaryFile` | `摘要.md` | 摘要文件的名字（在 `memoryRoot` 下） |
| `blockOrder` | 关系网,想做的事,做事的手艺,读过的书,想明白的事 | 摘要里块的先后（逗号分隔）；不在表里的排后面 |
| `subOrder` | 主人>汐涟>外人>很想做>想做>有想法>画画>工具>写法>说话>语音>三体>格林童话>别的>关于我 | 同分时的先后（`>` 分隔）；只跟同块内的比 |

`worldDir` 和 `memoryRoot` 可只配一个：两个都留空时插件不启动；至少配一个。

**两个时间分开**：`tickIntervalMs` 只负责情绪（思念 / 无聊多久涨一次、何时掷骰敲门），`memoryTickIntervalMs` 只负责记忆评分（多久检查一次是否跨日减分）；两者互不影响。profile 条目上的 `disabled` 是宿主加载开关，不属于插件 config。

## 设置界面已移除

- `client.js` 不再注册设置页（没有 `settings.section` / `settings.plugins.tab`），宿主也不再注册 `/dsh-mood-changes/config` 和 `/dsh-mood-changes/tuning`。
- 插件配置只能改当前 profile 的 `cordis.patch.yml` 里 `dsh-mood-changes` 条目的 `config`；改完重启 DSH 生效。旧版遗留的 `judgeBaseUrl` / `judgeModel` / `judgeTemperature` / `judgeContextPath` 已不参与功能，可删除。
- 药丸、卡片、日志接口（`/dsh-mood-changes/state`、`/log`、`/tick`）保持不变。

## 模型侧工具

| 工具 | 用途 |
|---|---|
| `mood_log` | 按天查思念 / 无聊的日志，可按块筛选 |

记忆评分不注册模型工具：它自动观察 `read` / `edit` / `write` / `wiki_open` 的调用结果，不改任何正文。

## 测试入口

在插件目录运行：

```bash
node run-tests.mjs
```

`run-tests.mjs` 是唯一的 test runner / 清单，`SUITES` 列全测试文件与各自的期望计数；是否通过以 runner 的输出为准（不要手抄旧的总数）。新增测试要更新清单。测试一律用临时目录，不碰真实世界数据。

## 不要再启用独立 dsh-memory-score

0.3.0 已包含 `dsh-memory-score` 的全部功能。profile 里只保留 `dsh-mood-changes`：`package.json` 不要再依赖/加载 `dsh-memory-score`，`bundles` 里也不要再有它。旧插件目录保留作回退，但不要再挂载，否则会和合并插件同时写同一份记忆数据。

## 风险与边界

- 这一版**不判情绪**：思念 / 无聊只按时间和交互走，不受对话内容影响。
- 思念只认主人：桌面输入框，或 QQ 私聊里 `ownerNames` 的昵称；群聊、别人、脚手架、定时任务都不降。
  - **QQ 侧按昵称认人，不按 QQ 号**：桥注入的正文只有「昵称：内容」，不带发信人 QQ 号。要按账号精确匹配，需要桥在入站消息的 `source` 里带一个 `userId`。
  - 桥偶尔取不到昵称，会把 QQ 号当发信人写进正文；把号码也加进 `ownerNames` 可以兜住这种消息。
- 夜里 23–07：不掷骰、不涨无聊、思念减速。
- 手改 `state.json` 后需重启 DSH 才可靠。
- `memoryRoot` 为空时记忆评分模块不启动；`tickPath` 为空且 `memoryRoot` 也为空时不会把文件写进进程当前目录。
- 六情 + 判官的完整版备份在 `F:\DSH\plugins-backups\dsh-mood-changes-v2`。
