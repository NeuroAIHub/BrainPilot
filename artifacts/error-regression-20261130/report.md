# 12 个真实错误案例回归集（第 20a 轮）

- 工作树：`worktrees/error20-20261130`
- 分支：`feat/error-regression`（基于 `origin/integrate/2026-11-30` / 本地 `44923354`）
- 日期：2026-11-30
- 测试栈：现有 vitest + mock provider/工具注入，无真网络、无真模型
- 不新增依赖；不修改配色；不 push/publish/tag/ssh；未派发代理

## 入口与运行方式

12 个用例全部位于 `tests/error-regression/`，命名 `error-case-01-*` … `error-case-12-*`。根 `package.json` 的 `test` 已改为：

```json
"test": "vitest run && vitest run --config vitest.error-cases.config.ts"
```

因此每次 `npm test` 都会先跑原有全套，再跑这 12 个回归文件。回归配置只使用现有 devDependencies（vitest、@vitejs/plugin-react/react-dom/server），未新增依赖。

```bash
npm test
# 或只跑回归包：
npx vitest run --config vitest.error-cases.config.ts
```

## 总结果

| 项目 | 结果 |
|---|---|
| 原有全套 `npm test`（root vitest projects） | 117 files / 1269 tests 全绿 |
| 12 个错误回归文件 | 12 files 全绿；13 passed + 2 expected fail（`it.fails`，见下） |
| `npm run typecheck` | exit 0 |
| `npm run build` | exit 0 |
| 全套耗时 | root ≈14s + 回归 ≈0.9s，合计约 15s（≤60s） |

> 2 个 `expected fail` 是本轮明确留给下一轮的模型层行为；它们用 `it.fails` 固定住“当前行为 vs 期望行为”，不会让 `npm test` 变红或阻断 CI。其余 10 个用例当前全部通过。

## 12 案例表

| # | 用例文件 | 现象 | 故障注入 | 期望的用户可见行为 / 断言 | 当前结果 | 本轮修复 |
|---|---|---|---|---|---|---|
| 01 | `error-case-01-duplicate-send.test.ts` | 运行中再发消息触发 `Agent is already processing`（生产 181 次） | 流式中的 mock session；第一条消息未结束就发第二条 | 第二条 `queued=true` 且复用同一 `runId`；只产生 1 个 `RUN_STARTED`；无 error/fatal `system_message`；界面队列文案含“排队中/本轮结束” | 通过 | 原有 follow-up 队列行为已被回归锁定；补了用户可见断言 |
| 02 | `error-case-02-tpm-rate-limit.test.tsx` | provider TPM/429 把原始 JSON 或 “Too many requests” 抛给用户（174/36 次） | `429` + `tokens_per_minute` JSON 放进 terminal system message | 卡片正文含“请求太频繁，稍后再试”，有“重试”按钮；正文不含 `{"error"`/`request_id`；原始 JSON 只允许在“技术详情”折叠内 | 通过 | 更新限流文案；`SystemMessageBubble` 仍走 rateLimit 恢复路径 |
| 03 | `error-case-03-insufficient-balance.test.tsx` | 余额不足被归到 unknown，只显示“这次没跑成”（生产 24 次余额不足 + 11 次未配置） | `402` + `insufficient balance` / `insufficient_quota` | 新增 `balance` 分类；正文“账户余额不足”，给“去模型服务”按钮；不显示 402 JSON | 通过 | 新增 balance 分类、文案与 settings 动作 |
| 04 | `error-case-04-no-model-service.test.tsx` | 未配置模型服务时仍发空请求，或把 `/login` + `node_modules` 路径抛给用户 | `No API key found... Use /login... node_modules/...` | runtime 归一化为“还没有模型服务。请打开 设置 → 模型服务 添加一个。”；不含 `/login`/`node_modules`/`/root`；composer 显示 Add Provider 且 Send 禁用；错误卡给“去模型服务” | 通过 | 更新 runtime 文案与 noProvider 分类；复用现有 composer 空状态 CTA |
| 05 | `error-case-05-request-timeout.test.tsx` | provider 不响应，界面无限转圈（生产 36 次请求超时） | mock session 的 `prompt()` 永不 resolve；`promptTimeoutMs=30` 加速 | 到点自动 abort；发布 `REQUEST_TIMEOUT`，正文“这次等太久（请求超时）”；可重试；无 raw stack | 通过 | `MasAgent` 新增 60s（可配置）硬超时 + abort + 产品化错误 |
| 06 | `error-case-06-upload-too-large.test.ts` | 上传超限；服务端 413 返回 HTML 错误页被直接展示 | 纯函数注入 `limit`/`limit+1`；`413 text/html` 与 `413 application/json` | 前端本地拦下并显示“文件太大/超过上限 + 上限值”；413 无论 HTML/JSON 都显示产品文案，不出现 `<html`/nginx/原始 JSON | 通过 | 新增 `uploadSizeError`/`formatUploadSize`；`PromptComposer` 入队前拦截；`parseErrorFromParts` 统一 413 文案 |
| 07 | `error-case-07-kb-not-built.test.ts` | 知识库未建，错误里出现 `/root/.brainpilot/.../embeddings.npy` 或 `KB_source.json` 路径（170/72 次） | 临时空 `BP_KB_ROOT`，分别调用 `get_domain_knowledge_local` / `search_papers_local` | 两个工具都返回“知识库还没建好…建一个”；`isError=true`；不含临时根路径、`embeddings.npy`、`chunks.jsonl`、`KB_source.json`、`/root`、`.brainpilot` | 通过 | 两个 KB 工具改为 path-free 产品文案；`search-papers` 用 `KB_NOT_READY` 稳定错误码 |
| 08 | `error-case-08-tool-arg-validation.test.ts` | edit/write/bash 参数非法时用户看到裸 validation 文本（118/102/58/51 次） | `tool_execution_end isError`，result 为 `missing required parameter 'path'; invalid arguments` | 用户看到“这一步失败了，正在换方式”；raw validation 只在 details；`code=TOOL_FAILED`；智能体拿到结构化错误并自行重试一次 | 文案/结构化通过；**一次性自动重试为 expected fail** | 已改用户文案与 details 隔离；自动重试属模型层，留第 20b 轮 |
| 09 | `error-case-09-output-token-limit.test.ts` | 输出 token 上限导致工具未执行，步骤静默丢失（114/81/42 次） | 第一次 `message_end stopReason="length"`，恢复轮 `stop` | 出现 `OUTPUT_TOOL_SKIPPED` 警告，文案含“跳过（输出过长）”；有且仅有 1 次 bounded recovery；随后 `RUN_FINISHED`，无 `RUN_ERROR` | 通过 | `MasAgent` 在 output-limit recovery 前显式发 skipped 警告，禁止静默丢失 |
| 10 | `error-case-10-command-timeout.test.tsx` | bash 超时只显示 raw timeout，已有输出丢失，无继续/终止（93 次命令超时） | fake bash 抛 `Command timed out after 2 seconds`，带 partial stdout | 文案“命令超时（已有输出已保留）”；保留 partial output；“继续等待/终止”两个动作 | 文案/partial 通过；**两个动作按钮为 expected fail** | 已在 `wrapCancellableBash` 归一化 timeout 文案并保留 partial output；per-step 动作留第 20b 轮 |
| 11 | `error-case-11-ripgrep-missing.test.ts` | 宿主机没有 ripgrep，搜索整体失败（53 次） | fake official grep 抛 `ripgrep (rg) is not available and could not be downloaded`；临时工作区放 `src/notes.txt` | 自动降级到内置 JS 搜索；返回 `src/notes.txt:2: needle...`；不向用户暴露 ripgrep 错误；正常 rg 结果仍原样透传 | 通过 | `agent-factory` 新增 `wrapGrepWithFallback`（有界递归、跳过 node_modules/.git、支持 glob/ignoreCase/literal/context/limit） |
| 12 | `error-case-12-mcp-timeout.test.ts` | 外部 MCP 工具超时阻塞整轮（46 次） | fake MCP client：`slow` 抛 `Request timed out`（code -32001），`fast` 正常 | `slow` 变为 `isError=true`，文案“这个外部工具暂时不可用”；不抛异常；同 server 的 `fast` 仍可用；超时上限 ≤10s | 通过 | MCP 调用超时转为结构化 isError；默认超时改为 10s，可用 `BP_MCP_TIMEOUT_MS` 覆盖 |

## 待修项（expected fail，单列）

这两个用例不是语法/环境错误，是明确的模型层/交互层缺口；用 `it.fails` 固定，下一轮修复后应改为普通 `it`。

1. **08 — 一次性自动重试**
   - 当前：工具报 validation error 后，runtime 只向界面发“这一步失败了，正在换方式”，不会自动注入一次“修正参数后重试”的提示。
   - 期望：智能体拿到结构化错误并自行重试一次，第二次成功后整轮继续。
   - 证据：`error-case-08-tool-arg-validation.test.ts` 第二个 `it.fails`，断言 `prompts.length === 2`；当前为 1。

2. **10 — “继续等待/终止”**
   - 当前：bash 超时已经显示“命令超时（已有输出已保留）”，并保留 partial output；但错误卡没有 per-step 的“继续等待/终止”按钮（只有全局 Stop）。
   - 期望：该步骤卡片提供“继续等待/终止”，终止只结束该命令，不杀整轮。
   - 证据：`error-case-10-command-timeout.test.tsx` 第二个 `it.fails`，断言 HTML 含“继续等待”和“终止”。

## 变异验证（回退修复 → 红 → 还原 → 绿）

每个变异都只回退本轮的一处修复，跑对应单个用例；红是断言失败（不是语法/环境错），还原后同一用例绿。sha256 为目标源文件整文件摘要。

| 用例 | 变异文件与内容 | 变异前 sha256 | 变异后 sha256 | 红证据 | 还原后 sha256 | 绿证据 |
|---|---|---|---|---|---|---|
| 02 | `packages/web/src/i18n/messages/chat.ts`：把“请求太频繁，稍后再试。”改回“请求太多，模型服务限流了。稍后再试。” | `f16eb357f16cf04c6adbaf7a43948c4996cc433a631aa1ad2849ebad88bf8fc2` | `de448a29b2d4d61228224854aaa4333f6ca02d2a3cf0eaed679c4fc0e902ea67` | `mutation/case-02-red.txt`：`to contain '请求太频繁'` | `f16eb357…bf8fc2`（与变异前一致） | `mutation/case-02-green.txt`：1 passed |
| 03 | `packages/web/src/contexts/errorRecovery.ts`：删除 `balance` 分类分支 | `6001e5361961a609eb46cf7432348ada07afd3d955b53ff6e9d8a7493d2c2195` | `1114830f9369e0bab7a7672599efdd1e2e2d52e7cbb615dbaf8cb416847d09f3` | `mutation/case-03-red.txt`：`expected 'unknown' to be 'balance'` | `6001e536…c2195`（与变异前一致） | `mutation/case-03-green.txt`：1 passed |
| 07 | `packages/runtime/src/tools/kb/tools.ts`：把 `KB_NOT_READY_MESSAGE` 改回含 `/root/.brainpilot/.../embeddings.npy` 的英文路径文案 | `47f4f7e34220148fea0a1624b6d2bcf09e05092abdb7bb75fce5e9a0c2f237e8` | `22c472b699d887f8ab94af000df730299a93044e9aeb28f3bfede9742a8f470d` | `mutation/case-07-red.txt`：`to contain '知识库还没建好'`，received 暴露 `/root` 路径 | `47f4f7e3…37e8`（与变异前一致） | `mutation/case-07-green.txt`：1 passed |

变异输出全文见 `artifacts/error-regression-20261130/mutation/`。

## 测试与验收证据

- `artifacts/error-regression-20261130/test-output.txt`：最终 `npm test`（含 12 回归文件），`test exit=0`
- `artifacts/error-regression-20261130/typecheck.txt`：`npm run typecheck`，`typecheck exit=0`
- `artifacts/error-regression-20261130/build.txt`：`npm run build`，`build exit=0`
- 12 文件逐项：`error-case-01` … `error-case-12`
- 回归包运行时间：≈0.9s；`npm test` 总耗时 ≈15s

## 变更路径

运行时：
- `packages/runtime/src/agent-error.ts`
- `packages/runtime/src/agent-factory.ts`
- `packages/runtime/src/mas-agent.ts`
- `packages/runtime/src/mcp-bridge.ts`
- `packages/runtime/src/tools/kb/tools.ts`
- `packages/runtime/src/tools/kb/search-papers.ts`

Web：
- `packages/web/src/contexts/errorRecovery.ts`
- `packages/web/src/components/chat/SystemMessageBubble.tsx`
- `packages/web/src/components/chat/PromptComposer.tsx`
- `packages/web/src/i18n/messages/chat.ts`
- `packages/web/src/utils/api.ts`

测试与入口：
- `package.json`（`test` 追加回归包）
- `vitest.error-cases.config.ts`
- `tests/error-regression/bubble.tsx`
- `tests/error-regression/error-case-01-…` … `error-case-12-…`
- `packages/runtime/src/__tests__/agent-error.test.ts`（no-provider 文案断言随行为更新）
- `packages/runtime/src/__tests__/mcp-bridge.test.ts`（MCP 超时 10s + env override）

交付物：
- `artifacts/error-regression-20261130/report.md`
- `artifacts/error-regression-20261130/test-output.txt`
- `artifacts/error-regression-20261130/typecheck.txt`
- `artifacts/error-regression-20261130/build.txt`
- `artifacts/error-regression-20261130/mutation/`

## 风险与边界

1. **05 的 60s 硬超时**：默认 60s 是产品要求；真实 Pi 内部重试最长可到约 62s（2+4+8+16+32），极慢但仍在重试的请求可能被提前打断。下一轮可把“重试等待”与“provider 无响应”分开计时，或在重试期间延长窗口。
2. **12 的 10s 上限**：默认改为 10s，长耗时 MCP（论文检索、深度 KB）需要显式设置 `BP_MCP_TIMEOUT_MS`；这是按本轮产品规则做出的取舍，已在 `mcp-bridge` 注释与测试中记录。
3. **08/10 两个 expected fail** 仍是当前产品行为，不能算已修复；本轮只保证它们不静默、不裸报错，并把缺口固定成可执行的回归断言。
4. **06 前端上限**：composer 使用 1 GiB 默认值（与 runtime `BP_UPLOAD_MAX_BYTES` 默认一致）；KB PDF 仍走 256 MB 的独立限制与 `KB_PDF_TOO_LARGE` 文案。
5. 本工作树通过 `npm ci --cache "$PWD/.npm-cache"` 安装现有 lockfile 依赖（随后删除本地 cache）；未改全局 npm 配置、未新增依赖。
