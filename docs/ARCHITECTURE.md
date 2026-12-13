# 后端架构设计

> 范围：Phase 1 后端与内核架构。当前阶段不实现正式 UI，现有 React 页面仅作为 Core Bridge 验证工具。

## 1. 技术栈确认

| 层 | 选型 | 说明 |
|---|---|---|
| 桌面壳 | Electron 45 | Main 进程负责窗口、IPC、Core 子进程守护 |
| Core 运行时 | Node.js 24 / TypeScript 5.9 | 独立子进程，ESM，可替换为 Rust/Python |
| 通信 | JSON-RPC 2.0 over stdio | `vscode-jsonrpc` 10，LSP 风格 `Content-Length` 帧 |
| 数据库 | SQLite（`node:sqlite`） | 零外部服务，WAL + 外键，版本化迁移 |
| 参数校验 | Zod 4 | 每个 RPC 方法独立 Schema，失败返回 `-32602` |
| 鉴权 | 本地 Bearer Token | Main 生成并持久化，经环境变量注入 Core |
| 插件运行时 | `@deepseek-ai/cordis` 4.1.0 | 与 dsh（DeepSeek Harness）相同的插件内核，插件零修改运行 |
| 测试 | Vitest 5 | 单元测试 + 真实 Core 子进程集成测试 |
| 文档 | 代码生成 | `pnpm --filter @agent-demo/core run docs` 从路由清单生成 `docs/RPC_API.md` |

## 2. 模块与分层

```text
Electron Renderer（React 19 + 原生 CSS，见 apps/desktop/src）
  │  window.agentApi（preload contextBridge，唯一白名单 API）
  ▼
Electron Main
  ├─ electron/main.ts       窗口、IPC handler、状态广播
  ├─ electron/core-bridge.ts Core 子进程拉起 / JSON-RPC / 鉴权 / 崩溃重启
  └─ electron/auth-token.ts 本地令牌读取与首次生成
  │
  │  stdio · JSON-RPC 2.0 · Content-Length
  ▼
Core 子进程
  ├─ jsonrpc/server.ts       传输层：帧解析、请求分发、错误转 JSON-RPC
  ├─ jsonrpc/router.ts       中间件层：认证 → Zod 校验 → handler
  ├─ routes/manifest.ts      83 个方法的元数据：摘要、Schema、结果、错误码
  ├─ routes/handlers.ts      方法到领域服务的类型安全绑定
  ├─ auth/auth-service.ts    本地 Token 校验与会话状态
  ├─ validation/schemas.ts   全部请求参数的 Zod Schema
  ├─ plugins/plugin-service.ts 插件子系统门面：初始化、错误映射、plugin.changed
  ├─ mcp/mcp-service.ts      MCP 子系统：stdio 子进程、握手、工具发现/调用、审计
  ├─ arena/arena-service.ts  Arena 子系统：多路由并行对比、确定性判胜
  ├─ engine/mock-engine.ts   应用/领域层：Task/Step/Artifact/审批/Fork 编排
  ├─ engine/model-router.ts  路由解析与配置引用完整性校验
  ├─ engine/permission-policy.ts 权限规则、allowlist 与策略评估
  ├─ domain/persistence.ts   数据访问端口（引擎只依赖接口）
  ├─ db/database.ts          SQLite 连接、PRAGMA、事务、迁移执行
  ├─ db/migrations.ts        建表 SQL（版本化）
  └─ db/repositories/        SQLite 数据访问实现
```

### 层间约束

1. **Renderer 不直接访问 `fs`、`child_process`、SQLite、模型 SDK**，只能调用 preload 暴露的 `agentApi`。
2. **Main 只负责进程与窗口生命周期**，业务请求全部转发给 Core。
3. **传输层不写业务逻辑**：`JsonRpcServer` 只负责协议报文与异常映射。
4. **路由层不写 SQL**：只做认证、参数校验、handler 调用。
5. **领域层不依赖 SQLite**：`MockEngine` 只依赖 `TaskPersistence` 接口。
6. **协议层唯一真实源**：所有跨进程结构来自 `packages/protocol/src/index.ts`。

## 3. 数据流转

### 3.1 创建任务

```text
renderer
  → preload agentApi.request('task.create', params)
  → ipcMain 'agent:rpc-request'
  → CoreBridge.requestAny
  → stdio JSON-RPC
  → JsonRpcServer
  → RpcRouter：auth.assertAuthenticated → Zod safeParse
  → MockEngine.createTask
  → touch(task) → TaskPersistence.saveTask → SQLite
  → event.topology / task.changed notifications
  → CoreBridge → webContents.send
  → renderer 订阅更新
```

### 3.2 审批与继续

```text
MockEngine 执行到 Tool 节点
  → buildPermissionAction（file_write / shell_exec ... + risk）
  → evaluatePermission：任务策略 → 权限规则 → allowlist → Mock approval_mode
  → decision=deny：节点 failed(PERMISSION_DENIED)
  → decision=ask：生成 PendingPermission，节点 paused，推送 event.topology(node.paused)
  → UI 点击批准/拒绝/修改参数
  → rpc.resume_node
  → RpcRouter 校验后进入 MockEngine.resumeNode
  → 唤醒挂起的 Promise，记录 ApprovalRecord
  → 继续执行并生成 Diff Artifact
  → saveTask 持久化
```

### 3.3 Core 崩溃重启

```text
Core 子进程异常退出
  → CoreBridge 捕获 exit/error
  → 状态 restarting，500ms → 8s 指数退避
  → 重新 spawn（复用同一 authToken 与 dataDir）
  → Core 读取 SQLite、恢复历史任务
  → 对无法继续的在途任务标记 failed(CORE_RESTARTED)
  → 发送 core.ready
  → CoreBridge 调用 auth.authenticate
  → 认证成功后状态 ready
```

### 3.4 Artifacts 产出与修订

```text
规划完成
  → publishPlanArtifact：markdown_plan（document 表示）
  → completeStep(planStep) 捕获当时的拓扑与产物快照

工具写入获批
  → publishArtifact：code_diff（diff 表示）
  → UI 行级评论 / 批准 / 拒绝
  → artifact.review.submit 打包评论 → 排修订 Step
  → addRevision 保持原表示形式（文档仍为文档，代码仍为 Diff）
```

## 4. 鉴权模型

- 令牌文件：`<app.getPath('userData')>/core-auth-token`，首次启动生成 32 字节随机值。
- 注入方式：Main 通过 `AGENT_CORE_AUTH_TOKEN` 环境变量传给 Core 子进程。
- 会话建立：Main 收到 `core.ready` 后调用 `auth.authenticate`。
- 会话注销：`auth.logout` 立即清除当前 stdio 会话认证，幂等；之后受保护方法返回 `1013`。
- 可选 TTL：`AGENT_CORE_AUTH_TTL_MS` 为正整数时，会话到期自动失效；默认不设置，进程生命周期内有效。
- 自动重认证：Main 的 `CoreBridge` 捕获受保护方法返回的 `1013`，用同一本地令牌重新 `auth.authenticate` 并重试一次；并发请求共享同一次重认证，失败时原错误透传给 renderer。
- 保护范围：除 `auth.authenticate`、`auth.status`、`auth.logout` 外，所有方法要求已认证。
- 错误码：未认证、会话过期或令牌错误返回 `1013 unauthorized`。
- renderer 不接触令牌；令牌不会出现在 IPC 或页面状态中。

## 5. 参数校验与统一异常

- 每个方法在 `routes/manifest.ts` 绑定独立 Zod Schema。
- 校验失败统一返回：

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "error": {
    "code": -32602,
    "message": "Invalid params for task.get",
    "data": {
      "reason": "validation_failed",
      "detail": { "issues": [] }
    }
  }
}
```

- 业务异常统一抛出 `CoreRpcError(code, message, data)`，由 `JsonRpcServer` 转为 JSON-RPC error。
- 成功响应直接使用 JSON-RPC `result`，不再额外包一层 `{ code, data }`，避免双重信封。

## 6. 持久化策略

- 数据库：SQLite 单文件，WAL 模式，开启外键与 5s busy timeout。
- 迁移：`MIGRATIONS` 数组 + `schema_migrations` 表，逐版本在事务内执行。
- 聚合写入：领域层每次 `touch(task)` 调用 `TaskPersistence.saveTask`。
  - Task、Branch、Step、Node、Edge、Artifact、Revision、Comment、Submission、PendingPermission、ApprovalHistory、Breakpoint 全部使用 `INSERT ... ON CONFLICT DO UPDATE` 增量 upsert。
  - 随后按 `NOT IN` 删除内存聚合中已不存在的子实体，不再整表删除重建。
  - TopologyEvent 按 `sequence` 增量追加；超过 `AGENT_CORE_EVENT_RETENTION`（默认 10000）后从最旧 sequence 清理。
  - StateSnapshot 以 `snapshot_hash` 为幂等键 upsert。
- 事件回放：`task.events.replay` 以 SQLite 为权威读取，并合并内存中尚未落盘的事件尾部。
- 启动恢复：加载全部任务；对 `planning/running/paused/waiting_approval` 的任务标记失败并清理待审批，避免悬挂 paused 状态。

更细的表结构与字段说明见 [DATABASE.md](./DATABASE.md)。

## 7. 模型路由、权限与运行时观测

### 7.1 模型路由

- `ModelRouterConfig` 是唯一模型路由来源，解析优先级：`node_type_overrides` → `role_route_ids` → `default_route_id`。
- 只有 route、provider、model 同时存在且 `enabled` 才命中；否则继续回退，最终使用内置 Mock 徽标，保证执行链不中断。
- `model.config.update` 校验重复 ID、悬空 provider/model/route 引用与非法 role/node_type 键，失败返回 `-32602`。
- 每次节点执行写入 `ModelInvocationRecord`（route/provider/model、token 用量与可选成本），持久化到 `model_invocations`，通过 `model.invocations.list` 查询。

### 7.2 权限评估
- 任务创建时固化 `permission_policy`；`permission.config.update` 影响规则、allowlist、自动审批规则与角色豁免。
- 评估顺序：readonly 拒绝写操作 → enabled 的 `deny` 规则 → **完全访问豁免**（actor + action_type + path_patterns）→ **自动审批规则** → 其余 allow/ask 规则 → 任务策略（ask / auto_safe + allowlist）→ Mock `approval_mode` 放宽。
- `deny` 优先级最高，豁免与自动审批都不能绕过；`never_ask` 同样不能绕过 deny；`ask_first_write` 在本任务已有一次成功审批后自动放行。
- 自动审批仍写入 `ApprovalRecord`（`decided_by=policy`），`note` 记录命中的规则或豁免 ID；`runtime.log` 会带上 `auto=exemption|auto_approve`。
- 文件级审批单走 `approval.file.request/list/decide`，按 `task_id + file_path` 归档并可关联 Artifact Revision 与 Diff 统计；它不进入执行链暂停，属于变更记录的审批管理，持久化在 `file_approvals`。
- 评估结果写入 `runtime.log`（`scope=permission`），便于 UI 解释暂停、自动放行或被拒绝的原因。

### 7.3 运行时观测

- 断点在 `plan / sub_agent / tool / review` 节点执行前评估，命中后暂停并可继续或终止；支持 node、node_type、step 三种目标。
- `runtime.log` 通知 + `runtime.logs.list` 提供最近 500 条内存日志（task / permission / artifact / review / model / auth / core）。
- `runtime.status.changed` 只在活跃任务、queued 数量或 `last_error` 变化时推送，避免无效刷新。
- `task.events.replay` 以 SQLite 为权威并合并内存尾部，适用于 Core 重启或 renderer 重连。

## 8. 插件子系统（dsh 兼容）

插件子系统位于 `packages/plugins`（`@agent-demo/plugins`），Core 通过 `plugin.*` 方法暴露。

### 8.1 兼容内核

- 直接使用 dsh 同款运行时 `@deepseek-ai/cordis` 4.1.0：函数 / 对象 / 类三种插件形态、`Config`（Standard Schema，含 Schemastery）、`inject` 服务门控、`provide`、fiber effect 自动回收，全部由 Cordis 原生语义保证。
- 模块解析与 dsh 一致：支持包名、相对/绝对路径、`data:` 内联模块；`package.json` 的 `exports`/`main` 按 Node 条件解析。
- 清单解析：`dsh.bundle.patch`（组合包）、`dsh.profile.bundles`、`dsh.client.{platform,inject}`、`engines.dsh`（不满足时拒绝激活）。宿主对外声明的 dsh 兼容版本默认为 `0.3.0`，可用 `AGENT_PLUGINS_DSH_VERSION` 覆盖；它与本仓库 Core 版本号相互独立。
- 组合层：解析 `cordis.yml` / `cordis.patch.yml`，支持 `insert` 行、按 `id` 覆盖、`disabled`、`inject`、`!!js` 表达式（挂载时以 `ctx` 求值），后层胜出且 `config` 整体替换。
- 兼容服务：内置 `sessionProjections`、`tools`、`llm` 的 dsh 形状子集（注册即 effect）；未实现的服务不会伪造，插件停在 `waiting_dependencies` 并给出 `MISSING_DEPENDENCY` 诊断。

### 8.2 三层增强

| 层 | 实现 | 机制 |
|---|---|---|
| 加载 / 运行时 | `PluginScheduler` + `ResourceTracker` | 并发闸门、critical/normal/background 三级优先队列、排队超时、p50/p95 指标；`isolation=guarded` 时启用 effect/能力预算与服务白名单，fiber 仍归属插件 |
| 能力扩展 | `CodegenProvider` + `RuntimeInjector` | Mock 模板生成或 Codex CLI（`AGENT_PLUGINS_CODEGEN=codex`）；生成源码经 `data:` URL 导入后由同一宿主挂载，可热替换，与普通插件同生命周期 |
| 交互适配 | `IntentResolver` + `ParameterAdapter` + `PluginOrchestrator` | 规则型（中英 2-gram + 触发词）或 Claude（`ANTHROPIC_API_KEY`，失败自动回退）；参数类型强制、枚举模糊匹配、默认值与来源置信度；多目标拆解为依赖有序计划，无 `input` 依赖的步骤并行 |

### 8.3 新插件的统一增强接口

- `definePlugin({ name, inject, Config, capabilities, apply })` 返回合法 dsh 插件对象；`capabilities` 中的 `handler` 可被 `plugin.invoke` / `plugin.orchestrate` 直接触发。
- 运行期可 `inject: ['enhance']` 使用 `ctx.enhance.listCapabilities()` / `ctx.enhance.invoke()` 跨插件调用。
- 已有 dsh 插件无需任何改动；增强能力对它们是透明的。

### 8.4 兼容边界

1. 依赖 dsh 内部完整服务图（如 `@deepseek-ai/dsh-llm`、`dsh-session-projection` 全部实现）的插件不在“零修改”保证内；当前提供同名形状子集，缺失依赖会被显式诊断而不是静默降级。
2. 类形态（`Service` 子类）插件由 Cordis 直接构造，不经受控上下文，因此不强制 effect 预算。
3. 以 `.ts` 源码加载插件需要 tsx/esbuild 类加载器（测试环境默认可用）；生产环境建议加载构建后的 JS 产物，与 dsh 对 `lib/` 的要求一致。
4. `!!js` 表达式会执行组合层中的代码，仅应加载可信 profile。
5. 性能基准见 [PLUGIN_BENCHMARK.md](./PLUGIN_BENCHMARK.md)，完整验证记录见 [PLUGIN_VERIFICATION.md](./PLUGIN_VERIFICATION.md)，插件开发流程见 [PLUGIN_DEV_GUIDE.md](./PLUGIN_DEV_GUIDE.md)，数值随机器负载变化。

## 9. MCP 与 Arena 子系统（0.4.0）

### 9.1 MCP（`mcp/mcp-service.ts`）

```text
设置页 mcp.server.connect
  → McpService.connect(serverId)
  → spawn(command, args, { env: 白名单 + config.env })      // stdio 子进程
  → request('initialize')                                     // 递增 id + 超时
  → notify('notifications/initialized')
  → request('tools/list', { cursor })                         // 最多 10 页
  → snapshot: { state: 'ready', tools[], server_info, stderr_tail }
```

- **分帧**：`onStdout` 按 `\n` 切分并保留残余缓冲，单条上限 4MB（超限丢弃并记入 `stderr_tail`）。
- **错误分层**：握手/传输失败抛 `4002` / `4003`；工具自身执行失败不抛错，落 `status:'failed'` 的 `McpCallRecord`（`4004` 仅用于 RPC 层失败）。
- **信任边界**：`command` 来自本机用户的配置，权限等价于其终端，不构成新的信任边界；Windows 下 `npx`/`uvx` 是 `.cmd`，经 shell 启动并自行加引号。
- **持久化**：配置写 `mcp_servers`，调用写 `mcp_calls`；**连接态不落库**，Core 重启后全部 `disconnected`。

### 9.2 Arena（`arena/arena-service.ts`）

```text
设置页 arena.run { prompt, route_ids[] }
  → ArenaService.status() 过滤出 ready 路由     // mock 恒 ready；真实 Provider 需 apiKey !== null
  → Promise.allSettled(每条路由并发调用 Reasoner)
  → 胜者 = 最早完成且成功的路由
  → 落 arena_runs（contestants[] + winner_route_id + judge_note）
```

- **判胜是确定性的**：`fastest_success`；全失败时 `winner_route_id = null`、`judge_note = 'all_failed'`。传 `judge_route_id` 只改变 note 为 `fastest_success_judge_reserved`（LLM 评审预留，当前未启用）。
- **不估算用量**：`usage` 缺字段返回 `null`；`cost_usd` 仅在 provider 声明 pricing 时计算，否则 `null`。

## 10. 错误码

| 范围 | 示例 | 说明 |
|---|---|---|
| JSON-RPC 标准 | `-32700` / `-32600` / `-32601` / `-32602` / `-32603` | 解析、请求、方法、参数、内部错误 |
| 资源不存在 | `1001`–`1008` | task / step / node / artifact / revision / comment / approval / pause |
| 状态冲突 | `1009`–`1012` | invalidState / forkNotAllowed / revisionConflict / coreNotReady |
| 鉴权 | `1013` | unauthorized |
| 引擎 | `2001` | engineError |
| 插件 | `3001`–`3005` | pluginNotFound / pluginLoadFailed / pluginIncompatible / pluginInvocationFailed / pluginConflict |
| MCP | `4001`–`4004` | mcpServerNotFound / mcpServerUnavailable / mcpHandshakeFailed / mcpToolCallFailed |
| Arena | `5001`–`5003` | arenaDisabled / arenaRunFailed / arenaNoContestant |

完整的方法级错误码见自动生成的 [RPC_API.md](./RPC_API.md)。

## 11. 测试策略

```text
pnpm --filter @agent-demo/core test
```

- 单元测试：
  - `AuthService` 正确/错误令牌、TTL 过期与 logout。
  - Zod Schema 正例与反例。
  - SQLite 迁移、Task 聚合往返、重复保存幂等与事件读取。
  - 权限规则匹配、allowlist、readonly 与 `ask_first_write`。
  - 模型路由解析、配置引用校验与调用记录。
- 集成测试：
  - 真实 spawn Core 子进程。
  - 未认证请求被拒绝；认证后 ping 成功；logout 后再次被拒绝。
  - 参数校验返回 `-32602`。
  - 创建任务 → 审批暂停 → 批准 → Artifact 完成。
  - `auto_safe` 免审批完成、`readonly` 返回 `PERMISSION_DENIED`。
  - `task.start` 启动 queued 任务并完成执行。
  - 行级评论写入 SQLite；非法评论锚点被拒绝。
  - Core 重启后任务、Artifact、评论、事件回放与模型调用记录仍存在。
  - 在途任务重启后标记 `CORE_RESTARTED`。
- 插件子系统（`pnpm --filter @agent-demo/plugins test`）：
  - 真实 dsh 组合包模板（`dsh.bundle.patch` + `dsh.client`）安装后按组合行运行。
  - 真实 dsh 宿主插件（`message-quotes` 的 TS 源码）零修改加载。
  - `engines.dsh` 不满足、组合行引用未安装包时给出可诊断失败而非崩溃。
  - `Config` 默认值、`inject` 待激活 → 服务就绪自动激活、`apply` 抛错隔离。
  - 调度器并发闸门、优先级、排队超时；代码生成与运行时注入、热替换。
  - 自然语言触发、参数适配、跨插件编排（串行/并行）。
- MCP / Arena（`tests/integration/mcp-arena-rpc.test.ts`）：
  - 内联最小 MCP Server 夹具（`process.execPath` 启动），覆盖 `upsert → connect → tool.list → tool.call → calls.list → disconnect` 全链路。
  - 断开后调用返回 `4002 mcpServerUnavailable`；审计记录落 `mcp_calls`。
  - `arena.status` / `arena.run` 并行对比 / `arena.runs.list`；空路由与未知路由返回 `-32602`。

当前规模：`packages/core` 17 个测试文件 / 98 个用例全绿；`pnpm typecheck` 覆盖 protocol / plugins / core / desktop / hello-plugin。
  - 通过真实 Core 进程验证 `plugin.*` RPC 与 `plugin.changed` 通知。

## 12. 扩展点

新增一个 RPC 方法的标准流程：

1. 在 `packages/protocol/src/index.ts` 增加方法、参数与结果类型。
2. 在 `validation/schemas.ts` 增加 Zod Schema。
3. 在 `routes/manifest.ts` 增加元数据与错误码。
4. 在 `routes/handlers.ts` 绑定领域方法。
5. 在领域层实现业务逻辑；需要持久化时通过 `TaskPersistence`。
6. 增加单元/集成测试。
7. 执行 `pnpm run docs` 重新生成接口文档。

后续可替换项：

- `MockEngine` → 真实 Agent Runtime（保持 `TaskPersistence` 与路由层不变）。
- `node:sqlite` → 其他 SQLite 驱动（只替换 `AppDatabase`）。
- stdio → 本地 WebSocket（只替换 `JsonRpcServer` 传输构造）。
- Mock Provider → OpenAI Compatible / Anthropic Provider（`ModelRouterConfig` 已预留）。
- 文件快照 → 影子 Git / 内容寻址存储（`StateSnapshot` 接口已预留）。
- 插件能力来源 → 继承 `tools` / `llm` 等 dsh 服务的注册结果，进一步减少手工 `capabilities` 声明。

## 13. 当前边界

1. 执行链是进程内异步 Promise；Core 重启后无法从暂停点继续，在途任务会显式标记失败。
2. 单 Core 进程服务单个 Electron Main 会话；鉴权状态是进程级，可选 TTL 由环境变量控制，Main 会在 `1013` 时自动重认证一次。
3. TopologyEvent 在内存中最多保留 5000 条；SQLite 默认保留最近 10000 条，可用 `AGENT_CORE_EVENT_RETENTION` 调整。
4. `runtime.log` 为会话级内存日志（最多 500 条），Core 重启后清空；`model_invocations` 会持久化。
5. 插件注册表是进程内状态：Core 重启后需重新 `plugin.load`；插件配置不落库。
6. UI 已实现（`apps/desktop/src`，React 19 + 原生 CSS + Web Animations）；设计语言来自 `design/agent-core-prototype.html`，样式令牌见 `styles/tokens.css`。
7. MCP 子进程只在 `mcp.server.connect` 后存在，Core 退出时 `dispose()` 统一断开，不做常驻守护。
8. Arena 不做 LLM 评审，判胜规则固定为确定性 `fastest_success`；`judge_route_id` 仅为协议预留。
