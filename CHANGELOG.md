# Changelog

## 0.3.0 · 2026-12-17

### 合并 dsh-memory-score
- 并入记忆库分值账本：`read` / `edit` / `write`（主体目录下）与 `wiki_open`（认识页）触发加分、每日减分、生成 `该变薄了.md` / `霸榜.md` / `摘要.md`。
- `霸榜.md` 最高 8 个主体改为每块贴**整页原文**（不再只有标题+一句概括）；新增 `摘要.md`（按块列出全部主体，分高在前、同分按 `subOrder`）。
- `认识` 页不进霸榜 / 摘要；同一天只加一次分；`fixed` 主体不涨分、不减分。
- 新增配置：`memoryRoot`、`wikiRoot`、`tickPath`、`memoryTickIntervalMs`、`step`、`cap`、`initial`、`thinAt`、`titleAt`、`summaryFile`、`blockOrder`、`subOrder`。记忆评分使用自己的 `memoryTickIntervalMs`，与情绪的 `tickIntervalMs` 分开。

### 分层重构
- `index.js` 只做组装 / 导出；新增 `lib/features/mood.js`、`lib/features/memory.js`；状态、日志、评分账本、纯规则留在 `lib/`。
- 测试统一由 `run-tests.mjs` 清单驱动（列出测试文件与期望计数）。

### 移除
- 移除自定义设置界面：`client.js` 不再注册 `settings.section` / `settings.plugins.tab`，宿主不再注册 `/dsh-mood-changes/config` 与 `/dsh-mood-changes/tuning`。
- 移除已不参与功能的判官配置 `judgeBaseUrl` / `judgeModel` / `judgeTemperature` / `judgeContextPath`。
- 不再需要独立插件 `dsh-memory-score`：升级后在 profile 里删除它的依赖与 bundle，改为只挂 `dsh-mood-changes` 并配置 `memoryRoot` / `wikiRoot`。
