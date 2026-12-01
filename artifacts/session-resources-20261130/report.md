# 第 18a 轮：会话内资源选择器 + 对话页快捷入口

## 结论

这一轮把「这次对话用哪些技能、知识库、数据集、外部工具」放进了输入框。资源选择不再只是前端状态：会话创建/更新会写入 `resources`，runtime 在创建智能体时按它收窄技能目录、知识库工具和 MCP 工具；切换会话、刷新页面都会恢复。

真正生效的类别：

| 类别 | 状态 | 端到端证据 |
| --- | --- | --- |
| 技能 | **真正生效** | 选中的 always-on 技能目录通过 `additionalSkillPaths` 挂载；选中的 router 技能通过 `skill_search` 白名单限制。未选 router 技能时 `skill_search` 不注册。 |
| 知识库 | **真正生效（单库）** | 当前 runtime 只有一个本地 KB。`knowledgeBaseIds` 不含 `local` 时，`get_domain_knowledge_local` 与 `search_papers_local` 从本会话工具表移除。 |
| 外部工具 | **真正生效** | `resources.toolIds` 按 MCP server 名过滤 `mcp__<server>__*`；未列出的 server 不向本会话提供工具。 |
| 内置工具开关 | **真正生效（只能收窄）** | 快捷入口写入 `resources.builtinToolIds`；全局 `tool_toggles.json` 关闭的工具不能被会话重新打开。 |
| 数据集 | **只做 UI，已明确禁用** | 数据集目录没有“按会话检索/挂载”的 runtime 接缝，只有下载到 workspace 的下载器。面板里 48 个数据集全部禁用并标注「暂不支持按对话选择」。 |

数据集缺的接缝：`packages/backend-core/src/datasets.ts` 只负责目录、下载任务和落盘；runtime 没有 dataset 工具、检索器或 per-session 数据挂载点。硬做只能在前端假装勾选，因此没有做。

## 工作树与环境

- 工作树：`/Users/lucasli/Desktop/BrainPilot/worktrees/resources18-20261130`
- 分支：`feat/session-resources`
- 基线：`origin/integrate/2026-11-30`（本地集成工作树 HEAD `03aa9b65`）
- 依赖：在本地工作树执行 `npm ci --ignore-scripts`，未改 `package-lock.json`，未新增依赖。
- 未触碰 9777/9477/9688–9695，未杀 9311/9312/5173。

## 改动路径

### Protocol / runtime

- `packages/protocol/src/domain.ts`
  - 新增 `SessionResourcesSchema`：`skillIds`、`knowledgeBaseIds`、`datasetIds`、`toolIds`，并扩展 `builtinToolIds` 用于会话内收窄内置工具。
  - `SessionSchema` 增加 `resources`。
- `packages/protocol/src/http.ts`
  - 创建/更新会话请求都接受 `resources`。
- `packages/runtime/src/session-resources.ts`（新增）
  - 资源解析、规范化、持久化容错。
  - 会话级工具开关：全局关闭优先，会话只能再关。
  - MCP 工具按 server 过滤。
  - 技能 id 解析：`category/name` → always-on 目录或 router 白名单。
- `packages/runtime/src/session-manager.ts`
  - 创建/更新/恢复/列表/`meta.json` 都带 `resources`。
  - `ensureAgent` 与子智能体创建按会话资源收窄技能路径、router 白名单、KB 工具、MCP 工具和内置工具。
  - 更新资源时若会话空闲，销毁旧智能体，让下一轮真正拿到新工具；运行中拒绝修改。
- `packages/runtime/src/tools/skill-search.ts`
  - `searchSkills` 增加 router 白名单：关键词结果、按名加载、browse 都只看到已选技能。
- `packages/runtime/src/tools/system-tools.ts`
  - `ToolDeps` 增加 `skillAllowlist`。

### Backend

- `packages/backend-core/src/skills.ts`（新增）
  - 扫描 `bp_template/skills` 与 `bp_template/skills-router`，输出 id、名称、说明、来源（内置/已安装）。
  - 来源规则：`99_Marketplace_*` 为已安装，其余为内置。
- `packages/backend-core/src/app.ts`
  - 新增 `GET /api/skills`；数据目录为空时先幂等物化内置技能，避免首次打开面板看到空列表。

### Web

- `packages/web/src/components/chat/SessionResourcesPanel.tsx`（新增）
  - 四个 tab、搜索、勾选、来源、禁用说明、底部计数与清空。
- `packages/web/src/components/chat/sessionResources.ts`（新增）
  - 选择状态、会话恢复、默认继承、chip、内置工具收窄等纯函数。
- `packages/web/src/components/chat/useSessionResourcesCatalog.ts`（新增）
  - 技能/知识库/数据集/MCP 四路并行加载，单路失败不拖垮其他三路。
- `packages/web/src/components/chat/SessionQuickControls.tsx`（新增）
  - 「资源」「工具」两个紧凑入口；工具面板与设置里的内置工具开关同源。
- `packages/web/src/components/chat/PromptComposer.tsx`
  - 回形针右侧加「资源」「工具」「更多设置」。
  - 输入框上方显示可删除 chip，最多两行；超过 8 项提供展开/收起。
- `packages/web/src/contexts/SessionContext.tsx`、`utils/api.ts`、`contracts/backend.ts`、`mocks/backend.ts`
  - 创建/更新请求带 `resources`，会话归一化与 mock 同步。
- `packages/web/src/components/shell/DesktopShell.tsx`
  - 「更多设置」跳到设置的工具分区。
- `packages/web/src/i18n/messages/chat.ts`
  - 中英文案；按钮均为 2–6 字（资源、工具、更多设置、清空、收起）。
- `packages/web/src/styles/global.css`
  - 只加尺寸、间距、显隐和布局；未改 `tokens.css`、未改配色。

## 交互细节

- 资源按钮在回形针旁边，同一按钮组；图标 + 文字「资源」。
- 面板：技能 / 知识库 / 数据集 / 外部工具。
  - 每行：勾选框、名称、一句说明、来源（内置/已安装）。
  - 顶部搜索；底部「本次对话已选 N 项」和「清空」。
  - 数据集行禁用，右侧常驻「暂不支持按对话选择」。
- chip：输入框上方，可删除；CSS 最大高度 52px（两行），超过 8 项显示展开/收起。
- 快捷入口：
  - 「模型」复用现有 `ProviderModelControl`。
  - 「资源」打开同一面板。
  - 「工具」只列三个本会话可开关的内置工具；设置里全局关闭的显示「设置中已关闭」且不可打开。
  - 「更多设置」仅跳转设置工具分区，不复制设置页。
- 默认值：没有显式 `resources` 时继承 runtime 默认（全部可用）。用户第一次改动后才物化完整选择并写入会话；因此默认状态不会因为一次误触把 74 个技能全部写死。

## 测试

新增/扩展测试：

- `packages/web/src/__tests__/sessionResources.test.tsx`
  - 面板打开、四个 tab、搜索框、已选计数。
  - 勾选回调、清空回调。
  - 数据集行禁用且 helper 不改变选择。
  - 两个会话各自恢复；legacy 会话继承全部。
  - 清空只清四类资源，不动内置工具。
- `packages/web/src/__tests__/api.test.ts`
  - `resources` 从 snake_case 归一化。
  - 创建请求体写入 `resources`。
  - 更新请求体写入 `resources`。
- `packages/runtime/src/__tests__/session-resources.test.ts`
  - 只挂载选中的 always-on 技能。
  - `skill_search` 只返回选中的 router 技能。
  - 不选 KB 时移除两个本地检索工具；选 `local` 时保留。
  - 只保留选中的 MCP server。
  - 内置开关只能收窄，全局关闭优先。
  - 资源持久化、恢复、更新后下一次智能体创建生效。
  - `domainResources=base` 优先于资源选择。
- `packages/backend-core/test/skills.test.ts`
  - 扫描内置与 marketplace 技能、来源标签、折叠 description。
- `packages/protocol/test/domain.test.ts` / `http.test.ts`
  - `SessionSchema` 与创建/更新请求接受 `resources`，非法内置工具 id 被拒绝。

命令结果（最终）：

```text
npm run typecheck                         -> 0
npx tsc -b packages/web                   -> 0
npm test                                  -> 117 files, 1269 tests, 0 failed
npm test -w @brainpilot/web               -> 130 files, 1191 tests, 0 failed
npm run build                             -> 0
```

补充分组：

```text
npm test -w @brainpilot/protocol          -> 6 files, 65 tests, 0 failed
runtime session-resources + backend skills -> 2 files, 8 tests, 0 failed
```

## 变异检查

两次变异都是撤掉本轮新增的关键接缝，确认测试会红；还原后 hash 与变异前一致。

1. `packages/web/src/utils/api.ts`：从创建请求体删掉 `resources`。
   - 红：`src/__tests__/api.test.ts`，1 failed / 64 passed。
   - 还原后：65 passed。
   - 变异前 sha256：`a2b2c17444f96c461c012e7b67566195ead45d9b84265acbe3ded6be2276b202`
   - 还原后 sha256：`a2b2c17444f96c461c012e7b67566195ead45d9b84265acbe3ded6be2276b202`

2. `packages/runtime/src/session-resources.ts`：让 `filterMcpToolsForSession` 原样返回全部工具。
   - 红：`session-resources.test.ts`，2 failed / 5 passed。
   - 还原后：7 passed。
   - 变异前 sha256：`d789498fd087dde867a1e8198a565c01dd57ee928a13e06554346ab5a555e390`
   - 还原后 sha256：`d789498fd087dde867a1e8198a565c01dd57ee928a13e06554346ab5a555e390`

## Mock 实例与截图

- 方式：`BP_MOCK=1`，`node packages/cli/dist/bin.js up --dir /tmp/bp-res18-data --port 9696 --no-open`，Python `start_new_session=True`（等价 `os.setsid`）。
- 端口：后端 9696，runtime 9697。
- 数据目录：`/tmp/bp-res18-data`。
- 截图完成后已 `SIGTERM`，9696/9697 均已释放。
- 为了截图，创建了两个本地会话和一个明显的 mock provider（`https://example.invalid`，占位 key），没有真实 provider 调用。
- 截图脚本：`artifacts/session-resources-20261130/capture.mjs`；断言结果：`artifacts/session-resources-20261130/checks.json`。

截图：

| 文件 | 内容 |
| --- | --- |
| `shots/01-composer-quick-entries-1440x900.png` | 回形针右侧「资源」「工具」「更多设置」，模型入口 |
| `shots/02-resource-panel-tabs-1440x900.png` | 面板四个 tab、搜索、底部计数/清空 |
| `shots/03-resource-panel-selected-skill-1440x900.png` | 搜索后看到已选技能与勾选状态 |
| `shots/04-resource-panel-datasets-1440x900.png` | 数据集禁用 + 「暂不支持按对话选择」 |
| `shots/05-chips-after-select-1440x900.png` | 取消 pymol 后的 chip |
| `shots/06-session-b-restored-1440x900.png` | 切到会话 B，恢复 verify-skill |
| `shots/07-session-a-restored-1440x900.png` | 切回会话 A，恢复 paper-to-skill + 本地知识库 |
| `shots/08-refresh-restored-1440x900.png` | 刷新后仍恢复同一选择 |
| `shots/09-tools-popover-1440x900.png` | 三个内置工具开关与说明 |
| `shots/10-narrow-datasets-1024x900.png` | 1024 宽下四个 tab、禁用项、无横向溢出 |

`checks.json` 关键断言：

- 资源按钮与回形针同一行，间距 4px。
- 四个 tab 文案：技能 / 知识库 / 数据集 / 外部工具。
- 数据集禁用数：48；禁用文案匹配。
- 取消 pymol 后 API 读取的会话 `resources.skillIds` 不含 pymol。
- 切会话：B 为 `verify-skill`，A 为 `paper-to-skill` + `本地知识库`。
- 刷新后仍为 A 的选择。
- 1024 视口 `documentWidth = bodyWidth = innerWidth = 1024`。
- 除切换会话时 EventSource 主动断开产生的既有 `[SSE] onerror` 重连日志外，无 console error/page error。

## 剩余风险

1. **数据集**仍只能看和搜，不能按对话选择；这是当前 runtime 缺接缝，不是本轮遗漏。面板已明确禁用。
2. **知识库只有单库**：`knowledgeBaseIds` 目前只有 `local` 有语义。多知识库需要先有 runtime 的多库根目录和检索路由。
3. **技能 id 是路径型**：`category/name`。技能被删除或改名后，旧会话里的 id 会被忽略，不会报错；用户重新选一次即可。
4. **插件系统技能按目录 basename 过滤**：auditor 等系统插件技能与 router 投影同名时能正确命中；如果未来插件技能 id 与目录名不一致，需要改成显式 id 映射。
5. **运行中不能改资源**：`updateSession` 在 `runActive` 时返回错误，避免销毁正在跑的智能体。前端会显示该错误，用户需要等本轮结束再改。
6. **默认全部 vs 显式选择**：没有存过 `resources` 的会话仍表示“全部可用”，只有用户改动后才物化成显式列表。这样避免把默认行为改成“空资源”。
7. 截图是 `BP_MOCK=1` 的界面验收，不验证真实 provider、真实 MCP 进程启动或真实 KB 检索质量；这些由对应的 runtime 单测覆盖工具选择逻辑。
8. 未推送、未发布、未打 tag、未改全局配置。

## 提交

- 实现提交：`1c37ed3c1348d62d86a96c66c3d60d35b69e0741`（`feat(web): add in-conversation resource picker and quick controls`）。
- 本报告哈希回填为第二个本地提交；`git log -2` 可看到两条，均未推送。
