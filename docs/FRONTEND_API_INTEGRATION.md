# 面向前端策划的接口对接说明

> 项目：Agent Demo（Electron 桌面端 Coding Agent）
> 协议版本：`PROTOCOL_VERSION = 0.4.0`（0.2.0 新增 `thread.*`；0.3.0 新增 `provider.list` / `provider.changed`；0.4.0 新增 MCP 7 个 + Arena 3 个接口）
> 后端形态：独立 Core 子进程（Node/TS，Mock 内核），通过 **JSON-RPC 2.0 over stdio** 与 Electron Main 通信，再由 Main 通过 IPC 转给渲染进程。
> 本文档基于代码实际实现整理，非设计意图推测。核对来源：
> - 类型唯一真实源：`packages/protocol/src/index.ts`
> - 路由说明与示例：`packages/core/src/routes/manifest.ts`
> - 参数必填与边界：`packages/core/src/validation/schemas.ts`
> - 真实行为与默认值：`packages/core/src/engine/mock-engine.ts`、`workspace/files.ts`、`model-probe.ts`
> - 字段级全量参考（自动生成，239KB）：`docs/RPC_API.md`

---

## 0. 先看这 10 条（给策划的结论速览）

1. **接口总数 83 个 RPC 方法 + 8 个服务端通知**（0.2.0 新增 5 个 `thread.*`；0.3.0 新增 `provider.list` 与 `provider.changed`；0.4.0 新增 MCP 7 个 + Arena 3 个）。当前渲染进程实际调用 **50 个**，Main 进程专用 3 个；其余 30 个已实现但页面未接入（工作区文件树、任务暂停/续跑、完整 Step 树、插件深度操作等，清单见 `docs/UNCONNECTED_API_BACKLOG.md`）。
2. **渲染进程不直连 Core**，也不能碰 `fs`/`child_process`。所有调用统一走 `window.agentApi.request(method, params)`，返回**信封**（见第 5 条），经 `src/lib/rpc.ts` 的 `request()` 解包后即为 `result`。
3. **鉴权是全自动的**：Main 启动 Core 后自动 `auth.authenticate`，令牌对渲染进程不可见。前端**不要**调用 `auth.authenticate` / `auth.logout`。
4. **所有参数 schema 都是 `strictObject`**：多余字段会直接报 `-32602`；**可空字段（`| null`）不等于可省略**，必须显式传 `null`。这是最容易踩的坑（详见 §5.1）。
5. **通道层已返回结构化信封**：`window.agentApi.request` 解析为 `{ok:true,result}` 或 `{ok:false,error:{code,message,reason,data}}`，渲染层统一走 `src/lib/rpc.ts` 的 `request()` 抛 `AgentRpcError`，可直接按 `code`/`reason` 分支（§1.5）。
6. **默认桥接超时 15 秒**，`model.testConnection`(65s)、`plugin.benchmark`(120s)、`plugin.codegen`(90s)、`task.create|start|retry`(30s) 已在 `REQUEST_TIMEOUT_OVERRIDES` 单独放宽；`thread.create` / `thread.send` 立即返回，沿用默认值。
7. **`task.get` 返回的 `topology` 只包含「当前活跃分支」的节点**，其他分叉分支的节点不在里面；多分支画布需自行聚合事件或用 `step.state.get` 补齐（§7 需确认项 C1）。
8. **流式输出靠 `node.output.delta` 事件**（`stream` / `delta` / `message_id` / `chunk_index` / `done`），同一 `message_id + chunk_index` 必须去重，否则重复渲染。
9. **执行流是 Mock 且不可续跑**：Core 进程重启时，运行中的任务会被强制置为 `failed`（`error.code = CORE_RESTARTED`，`retryable = true`），审批记录清空，需引导用户"重跑"。
10. **缺失的关键能力**：没有"把 Artifact 应用到工作区"的接口、没有文件写入接口、没有全文搜索、没有单节点查询、没有分支列表接口、没有导出/下载接口。凡涉及"确认修改落地到磁盘"的交互，当前后端无法闭环（§7 阻断项 B3）。

---

## 1. 接入基础（所有接口共用）

### 1.1 调用通道

| 能力 | 前端调用方式 | 说明 |
| --- | --- | --- |
| 发起 RPC | `window.agentApi.request(method, params)` | 泛型绑定 `RpcMethodMap`，返回 `Promise<result>`；失败抛异常 |
| 订阅服务端通知 | `window.agentApi.onNotification(cb)` | 返回取消订阅函数；回调参数 `{ jsonrpc, method, params }` |
| Core 连接状态 | `window.agentApi.getCoreStatus()` / `onCoreStatus(cb)` | `state: starting / ready / restarting / crashed / stopped`，含 `pid`、`restart_attempts`、`handshake` |
| 重启 Core | `window.agentApi.restartCore()` | 仅 Main 有；**不是** RPC 方法 |
| API Key 托管 | `setModelApiKey / deleteModelApiKey / getModelApiKeyStatus` | 走系统钥匙串（safeStorage），由 Main 自动同步给 Core 内存 |

> 通道定义：`apps/desktop/shared/ipc.ts`、`apps/desktop/electron/preload.ts`。
> 渲染进程的 `sandbox: true`、`contextIsolation: true`，**没有** `require`，不要设计任何需要 Node 能力的方案。

### 1.2 报文格式

请求（Main ↔ Core，前端不需要拼装，但排障时会看到）：

```json
{ "jsonrpc": "2.0", "id": 12, "method": "task.get", "params": { "task_id": "task_abc" } }
```

成功：`{ "jsonrpc": "2.0", "id": 12, "result": { ... } }`
失败：`{ "jsonrpc": "2.0", "id": 12, "error": { "code": 1001, "message": "Task not found: task_abc", "data": { ... } } }`

通知（无 `id`，无响应）：`{ "jsonrpc": "2.0", "method": "task.changed", "params": { ... } }`

### 1.3 命名与类型约定（影响前端字段绑定）

| 约定 | 内容 | 前端注意 |
| --- | --- | --- |
| 字段命名 | 全链路 **snake_case**（`step_id`、`node_type`、`state_snapshot_hash`） | 不要写成驼峰，也不要"美化"字段名 |
| ID | 全部为不透明字符串，前缀仅作排障用：`task_`、`step_`、`branch_`、`node_`、`artifact_`、`revision_`、`comment_`、`approval_`、`pause_`、`breakpoint_` | **禁止解析 ID 内部格式**（不要按 `_` split 推断类型） |
| 时间 | ISO-8601 字符串，建议 UTC（`2026-01-01T00:00:00.000Z`） | 展示前本地化；比较/筛选请按字符串或转 Date |
| 空值 | 显式 `null`；只有"补丁/可选参数"用 `?` | 展示层要区分 `null`（无值）与 `undefined`（未传） |
| 数值 | Token 数、字节数、毫秒均为 number；费用 `cost_usd` 为 number 或 `null` | `cost_usd === null` 表示"无定价"，**不是 0 元** |
| 枚举 | 全部小写下划线（`waiting_approval`、`in_review`、`changes_requested`） | 需与文案表一一对应 |

### 1.4 鉴权要求

| 项 | 规则 |
| --- | --- |
| 令牌来源 | Main 从 `dataDir` 读取/生成，经环境变量 `AGENT_CORE_AUTH_TOKEN` 注入 Core；渲染进程不可见 |
| 自动认证 | Core 启动即通知 `core.ready`，Main 立即 `auth.authenticate`，成功后才把状态置 `ready` |
| 受保护范围 | **除 `auth.authenticate` / `auth.status` / `auth.logout` 外，全部受保护** |
| 会话过期 | 若设置 `AGENT_CORE_AUTH_TTL_MS`，过期后受保护方法返回 `1013`；Main 捕获 1013 会自动重认证并**重试一次**（并发请求合并为一次重认证） |
| 前端职责 | **只处理"最终仍失败"的结果**（提示"会话失效，请重启应用"）；不要自己调 `auth.authenticate` |
| 认证失败 | Main 直接终止 Core 并把状态置 `crashed`（`last_error` 带原因），此时所有请求都会失败 |

### 1.5 错误结构与错误码

错误对象：

```ts
interface RpcErrorObject {
  code: number
  message: string          // 英文技术文案，可直接展示但不好看
  data?: {
    reason: string | null  // 稳定语义标签，建议前端按 reason 分支
    task_id: string | null
    step_id: string | null
    node_id: string | null
    detail: JsonValue | null  // 字段级校验错误、未知行号等
  }
}
```

**完整错误码表**

| code | 名称 | 触发场景 | 前端处理建议 |
| --- | --- | --- | --- |
| -32700 | parseError | 报文非合法 JSON（前端基本遇不到） | 忽略 |
| -32600 | invalidRequest | JSON-RPC 结构非法（前端基本遇不到） | 忽略 |
| -32601 | methodNotFound | 方法名拼错/未注册 | 开发期即暴露，检查常量表 |
| -32602 | invalidParams | **Zod 校验失败**；`data.reason = validation_failed`，`data.detail.issues[]` 含 `path/message/code` | 表单字段级报错（见下方说明） |
| -32603 | internalError | Core 内部异常，`data.reason` 为异常文本 | 通用"操作失败，请重试"+ 日志抽屉引导 |
| 1001 | taskNotFound | 任务不存在/已删除 | 从列表移除并回列表页 |
| 1002 | stepNotFound | Step 不存在 | 刷新任务详情 |
| 1003 | nodeNotFound | 节点不存在 | 刷新任务详情 |
| 1004 | artifactNotFound | Artifact 不存在 | 关闭审查面板并刷新 |
| 1005 | revisionNotFound | Revision 不存在 | 回退到 `current_revision_id` 重新拉取 |
| 1006 | commentNotFound | 评论不存在/已删 | 刷新评论列表 |
| 1007 | approvalNotFound | **声明但实现未返回**（实际用 -32602 + `reason=file_approval_not_found`） | 按 reason 处理 |
| 1008 | pauseNotFound | **声明但实现未返回**（实际用 1009 `invalid_state`） | 按 1009 处理 |
| 1009 | invalidState | 状态不允许该操作（对已结束任务取消、对未暂停节点恢复、重复决策审批、重复提交修订） | 提示 + 刷新状态，**不要盲目重试** |
| 1010 | forkNotAllowed | 分叉失败（无有效分支） | 提示并刷新 Step 树 |
| 1011 | revisionConflict | 模型路由配置 `expected_revision` 过期 | 重新 `model.config.get` 后让用户确认再提交 |
| 1012 | coreNotReady | **声明但实现未返回**（Core 未就绪时请求在 Main 侧就失败） | 用连接状态横幅 |
| 1013 | unauthorized | 未认证/会话过期 | Main 已自动重试一次；仍失败→引导重启 |
| 2001 | engineError | **声明但实现未返回**（工作区错误实际返回 -32602） | — |
| 3001 | pluginNotFound | 插件/能力不存在 | 刷新插件列表 |
| 3002 | pluginLoadFailed | 模块解析、清单校验、apply 失败；配置被拒也用它 | 展示 `data.detail` 诊断 |
| 3003 | pluginIncompatible | 与宿主版本/隔离策略不兼容 | 提示版本要求 |
| 3004 | pluginInvocationFailed | 能力执行失败 | 展示步骤级失败原因 |
| 3005 | pluginConflict | `plugin_id` 已占用 | 引导用 `plugin.reload` |

**已知 `data.reason` 取值（建议前端做分支）**

`validation_failed`、`invalid_params`、`task_not_found`、`step_not_found`、`node_not_found`、`artifact_not_found`、`revision_not_found`、`comment_not_found`、`invalid_state`、`fork_not_allowed`、`invalid_token`、`unauthenticated`、`revision_mismatch`、`invalid_anchor`（`detail.unknown_line_ids` / `detail.line_count`）、`path_outside_workspace_or_not_file`、`path_not_found`、`path_forbidden`、`model_provider_not_found`、`model_not_found`、`invalid_model_config`（`detail.issues`）、`file_approval_not_found`、`PLUGIN_NOT_FOUND`、`PLUGIN_LOAD_FAILED`、`PLUGIN_INCOMPATIBLE`、`PLUGIN_INVOCATION_FAILED`、`PLUGIN_CONFLICT`、`PLUGIN_NOT_ACTIVE`、`PLUGIN_MANIFEST_INVALID`。

**字段级校验错误的真实结构（前端可复用做表单高亮）**

```json
{
  "code": -32602,
  "message": "Invalid params for task.create",
  "data": {
    "reason": "validation_failed",
    "detail": {
      "issues": [
        { "code": "too_small", "path": ["prompt"], "message": "String must contain at least 1 character(s)" },
        { "code": "invalid_type", "path": ["mock", "failure_rate"], "message": "Expected number, received string" }
      ]
    }
  }
}
```

> ⚠️ **阻断问题**：`apps/desktop/electron/main.ts` 的 `ipcMain.handle('agent:rpc-request')` 直接 `return bridge.requestAny(...)`，Electron 在跨 IPC 传递 `Error` 时**只保留 message**，`code` 与 `data` 会丢失。因此当前前端拿到的只有一段英文文本（`Error invoking remote method ...`）。要支持上表的分支处理与字段级报错，Main 必须改为返回结构化信封，例如 `{ ok: false, error: { code, message, data } }`，由前端 `request` 封装解包并抛出自定义错误对象（不改变协议层，仅改通道封装）。

### 1.6 超时与并发

| 项 | 现状 | 影响 |
| --- | --- | --- |
| 单请求超时 | `CoreBridge.requestTimeoutMs` 默认 **15 000ms**（Main 未覆盖） | `model.testConnection`（允许 `timeout_ms` ≤ 60s）、`plugin.benchmark`（iterations ≤ 50）可能超时 |
| 超时后的表现 | 抛 `Core request timed out after 15000ms: <method>` | 后端操作**可能仍在继续**（无取消机制），前端不要假设"失败=未执行" |
| 并发 | JSON-RPC 连接多路复用，可并发发起；`plugin` 侧限并发 8（`AGENT_PLUGINS_CONCURRENCY`） | 列表页可并行拉取，但同一任务的高频刷新需合并（现有 `RefreshScheduler`：debounce 120ms / maxWait 420ms） |
| 幂等性 | `auth.logout`、重复 `task.pause`、重复 `task.resume` 幂等或返回既有状态；`approval.file.decide`、`artifact.review.decide` **非幂等**（二次调用报 1009） | 按钮必须做"提交中"锁定 |

### 1.7 服务端通知（推送）

| 通知方法 | 载荷 | 触发时机 | 前端现状 |
| --- | --- | --- | --- |
| `core.ready` | `CoreHandshake`（`protocol_version` / `core_version` / `engine` / `workspace_root` / `capabilities`） | Core 启动 | 已处理：刷新任务列表 + 日志 |
| `task.changed` | `TaskSummary` | **每次任务状态/角标变化**（`touch()` 内触发，频率较高） | 已处理：就地替换列表项；若为当前任务则触发详情刷新 |
| `event.topology` | `TopologyEvent`（17 种，见 §2.D） | 节点创建/更新/流式输出/暂停/完成/失败/Artifact 发布等 | 已处理：`node.output.delta` 累积流式文本，其余统一触发详情刷新 |
| `runtime.status.changed` | `RuntimeStatus` | 活跃任务数/队列/最近错误变化 | **未处理**（建议接入状态条） |
| `runtime.log` | `RuntimeLogEntry` | 后端写日志 | 已处理：追加日志抽屉（上限 500） |
| `plugin.changed` | `PluginDescriptor` | 插件加载/卸载/配置变更 | **未处理**（插件页接入时需处理） |
| `event.topology.batch` | `{ events, latest_sequence }` | **声明但实现从未发送** | 可忽略（详见 §7 不一致项 C4） |

---

## 2. 接口清单（按业务功能分组）

**表头约定**：`方法` 即 JSON-RPC 路径；参数列中 `★` 必填、`☆` 必传但可为 `null`、`○` 可选/有默认；`前端` 列标注当前是否已接入。

### A. 会话与运行时（Auth / Runtime）

| 方法 | 用途 | 参数（★必填 ☆可为null ○可选） | 响应关键字段 | 主要错误 | 前端 |
| --- | --- | --- | --- | --- | --- |
| `auth.authenticate` | 校验本地令牌，激活会话 | `token` ★ | `authenticated` / `session_id` / `expires_at` | 1013 | ❌（Main 专用，前端禁用） |
| `auth.status` | 查询当前会话认证状态 | 无 | 同上 | -32602/-32603 | ❌ |
| `auth.logout` | 注销会话（幂等，不杀进程） | 无 | `authenticated=false` | — | ❌（不建议暴露） |
| `runtime.ping` | 存活探测 | 无 | `pong` / `now` / `protocol_version` / `core_version` / `engine` | 1013 | ✅ 顶部"连接检测" |
| `runtime.status` | Core 运行时聚合状态 | 无 | `state`（`ready`/`busy`）/ `uptime_ms` / `active_task_ids` / `queued_tasks` / `last_error` | 1013 | ❌（建议状态条接入） |
| `runtime.logs.list` | 拉取本会话内存日志（环形缓冲 ≤500 条，按时间升序） | `limit` ☆（默认 200，上限 500）/ `level` ☆ | `logs[]`：`log_id` / `level` / `scope` / `message` / `timestamp` / `data` | 1013 | ✅ 日志抽屉 |
| `runtime.shutdown` | 优雅关闭 Core（返回后进程退出） | `force` ★ | `accepted: true` | 1013 | ❌（仅"退出应用"可用，慎用） |
| `events.replay` | **跨任务**事件补发（断线/重启后重建） | `after_event_id` ☆（null=从头）/ `task_id` ☆ / `limit` ☆（默认 200，上限 2000） | `events[]` / `latest_event_id` / `has_more` / `anchor_found` | 1013 | ❌ **强烈建议接入**（见 §4.10） |

**要点**
- `runtime.status.state` 实际只会是 `ready` 或 `busy`（`busy` = 有 planning/running/paused/waiting_approval 的任务）；协议里声明的 `starting/degraded/shutting_down` **不会出现**。
- `anchor_found = false` 表示锚点事件已被裁剪或不存在，**必须整页刷新**，不能继续增量。
- `events.replay` 的 `task_id = null` 才是全量；排序为 `timestamp → task_id → sequence`，与 `task.events.replay`（纯 sequence）不同。

### B. 任务（会话）管理

任务状态机（前端展示与按钮可用性以此为准）：

```
queued ──task.start──▶ planning ──▶ running ──┬─▶ completed │ failed │ cancelled
   ▲                                          ├─▶ paused（task.pause / 命中断点）
   │                                          └─▶ waiting_approval（挂起待审批）
   └────────── task.retry（仅终态）◀────────────┘
```

| 方法 | 用途 | 参数 | 响应 | 主要错误 | 前端 |
| --- | --- | --- | --- | --- | --- |
| `task.create` | 创建任务/会话，可自动启动 | `prompt` ★ / `workspace_root` ★ / `auto_start` ★ / `title` ☆ / `context` ☆ / `permission_policy` ☆ / `mock` ☆（Partial） | **`TaskDetail`**（完整快照） | 1013、-32602 | ✅ 新建面板 |
| `task.start` | 启动 `auto_start=false` 的排队任务 | `task_id` ★ | `TaskSummary`（`planning`） | 1001、**1009**（非 queued） | ✅ |
| `task.list` | 分页查询任务列表（`updated_at` **倒序**） | `workspace_root` ☆ / `status` ☆（数组）/ `limit` ☆（默认 50，上限 200）/ `cursor` ☆ | `tasks[]`（`TaskSummary`）+ `next_cursor` | 1013、-32602 | ✅ 左侧列表 |
| `task.get` | 拉取任务完整聚合 | `task_id` ★ | `TaskDetail` | 1001 | ✅ 主视图刷新 |
| `task.rename` | 重命名 | `task_id` ★ / `title` ★（trim 后为空则忽略） | `TaskSummary` | 1001 | ✅ 列表内联改名 |
| `task.cancel` | 取消（清定时器/挂起/待审批） | `task_id` ★ / `reason` ☆ | `TaskSummary`（`cancelled`） | 1001、**1009**（已终态） | ✅ 停止按钮 |
| `task.pause` | 暂停 | `task_id` ★ / `reason` ☆ | `TaskSummary`（`paused`） | 1001、**1009**（终态） | ❌ |
| `task.resume` | 继续暂停任务（回到暂停前状态） | `task_id` ★ | `TaskSummary` | 1001、**1009**（未暂停） | ❌ |
| `task.retry` | 重跑（仅 completed/failed/cancelled） | `task_id` ★ / `from_step_id` ☆ / `prompt` ☆ | `TaskSummary` | 1001、1002、**1009**、1010 | ❌ **建议接入（重启后任务均为 failed）** |
| `task.delete` | 删除并级联清理 SQLite 子实体 | `task_id` ★ | `{ deleted: true }` | 1001 | ✅ 二次确认 |
| `task.injectContext` | 向指定/活跃 Step 注入上下文 | `task_id` ★ / `step_id` ☆（null=活跃步骤）/ `contexts` ★（**至少 1 条**，完整 `ContextPayload`） | `step_id` / `created_step`（恒 false）/ `injected_context_ids[]` | 1001、1002、-32602 | ❌ |
| `task.events.replay` | 单任务事件回放（`sequence > since_sequence`） | `task_id` ★ / `since_sequence` ★（≥0）/ `limit` ☆（上限 5000，null=全量） | `events[]` / `latest_sequence` / `truncated` | 1001 | ❌（被"整页重拉详情"替代） |

**TaskSummary 字段（列表项 / 顶栏共用）**

| 字段 | 含义 | 展示建议 |
| --- | --- | --- |
| `task_id` | 任务 ID | 仅内部使用 |
| `title` | 标题（未传则取 prompt 前若干字） | 列表主标题，超长省略 |
| `status` | 8 种状态 | 状态徽标（见 §3 映射表） |
| `workspace_root` | 创建时传入的工作区根 | 可显示为"项目"标签 |
| `permission_policy` | `readonly`/`ask`/`auto_safe` | 盾牌图标 + Tooltip |
| `created_at` / `updated_at` | 时间 | 相对时间（现有 `formatRelativeTime`） |
| `active_branch_id` / `active_step_id` | 当前分支/步骤 | 用于"时间机器"定位 |
| `branch_count` | 分支数（≥1） | 分叉入口角标 |
| `active_model` | `ModelBadge \| null` | 模型徽标（provider/model/role） |
| `engine` | `mock` / `real` | 开发期标识，正式版可隐藏 |
| `badges` | `pending_approvals` / `open_review_comments` / `running_nodes` / `failed_nodes` / `artifact_count` | **列表角标数据源，不要自己再算** |

**TaskDetail 结构（几乎所有页面的数据源）**

```ts
{
  task: TaskSummary,
  step_tree: StepTree,            // 全部 Step + 全部 Branch（含其他分支）
  topology: TopologySnapshot,     // ⚠️ 仅 active_branch_id 的节点与边
  artifacts: Artifact[],          // 全部 Artifact（跨分支、跨 Step）
  pending_permissions: PendingPermission[],
  breakpoints: BreakpointConfig[],
  model_router_revision: number   // 与 model.config.update 的乐观锁对应
}
```

### B.1 会话线程（Thread，0.2.0 新增）

线程是**任务的对话式读模型**，`thread_id` 恒等于 `task_id`，不引入第二套执行状态。
工具卡、Diff、审批分别继续来自 `tool.call.*` 事件、`artifact.*` 与 `PendingPermission`，线程接口只做聚合。

| 方法 | 用途 | 参数 | 响应 | 主要错误 | 前端 |
| --- | --- | --- | --- | --- | --- |
| `thread.list` | 左侧线程列表（`updated_at` 倒序） | `workspace_root` ☆ / `limit` ☆（默认 50，上限 200） | `threads[]`（`ThreadSummary`） | 1013、-32602 | ✅ 左侧列表 |
| `thread.create` | 新建线程，可选立即执行第一轮 | `prompt` ★ / `workspace_root` ★ / `auto_start` ★ / `title` ☆ / `permission_policy` ☆ / `context` ☆ | **`ThreadDetail`** | -32602、2001 | ✅ 底部输入框 |
| `thread.get` | 读取线程时间线 | `thread_id` ★（= `task_id`） | `ThreadDetail`（`thread` + `items` + `artifacts` + `pending_permissions`） | 1001 | ✅ 中间对话区 |
| `thread.send` | 追加用户消息并启动新一轮 | `thread_id` ★ / `text` ★ / `permission_policy` ☆ | `thread` + `queued` | 1001、**1009（上一轮未结束）**、-32602 | ✅ 底部输入框 |
| `thread.interrupt` | 中断当前轮次（终止子进程/取消未完成节点） | `thread_id` ★ / `reason` ☆ | `thread` + `interrupted` | 1001 | ✅ 停止按钮 |

**ThreadSummary 关键字段**

| 字段 | 含义 |
| --- | --- |
| `run_state` | `idle` / `running` / `waiting_approval` / `failed`，左侧状态点直接用它 |
| `message_count` / `preview` / `last_message_at` | 列表预览，无需再拉明细 |
| `agent_session_id` | 真实 Reasoner 会话 ID；`thread.send` 用它续接同一个 CLI 会话（Mock 下为 `null`） |
| `engine` | `mock` / `real`，用于决定是否显示 Mock 标签 |

**ThreadDetail.items 时间线（判别字段 `kind`）**

| kind | 来源 | 关键字段 |
| --- | --- | --- |
| `message` | Step 里的 user / assistant 文本消息 | `role`、`text`、`model` |
| `tool_call` | `node_type='tool'` 的节点 + 该 Step 的 tool 输出 | `command`、`status`、`output`、`diff_stats` |
| `artifact` | `artifact.*` | `artifact_kind`、`review_status`、`diff_stats`（`+x −y`） |
| `approval` | 挂起中的 `PendingPermission` | `pause_id`、`node_id`、`action`（用 `rpc.resume_node` 答复） |

兼容约定：未知 `kind` 必须被忽略，不得抛错或整页崩溃；新增字段只增不改。

### B.2 Provider 调度器监控（0.3.0 新增）

| 方法 | 用途 | 参数 | 响应 | 前端 |
| --- | --- | --- | --- | --- |
| `provider.list` | 节点池健康 / 负载 / 调度指标 | 无 | `ProviderSchedulerSnapshot` | ✅ 对话区顶部监控条 |

`provider.changed` 通知推送的是**完整快照**（与 `provider.list` 同构），前端直接替换状态即可，不需要拼接增量。
字段口径：

| 字段 | 含义 |
| --- | --- |
| `providers[].health` | `unknown` / `healthy` / `degraded` / `unhealthy`，`unhealthy` 在冷却期内不参与调度 |
| `providers[].inflight` / `max_concurrency` | 该节点当前负载与并发上限 |
| `providers[].successes` / `failures` / `failovers` | 节点级真实执行计数 |
| `metrics.queued` / `running` | 全局排队数与执行中尝试数 |
| `metrics.failed_over` / `retried` / `timed_out` | 故障转移、重试、超时计数 |

### C. 工作区与文件（文件树 / 预览）

| 方法 | 用途 | 参数 | 响应 | 主要错误 | 前端 |
| --- | --- | --- | --- | --- | --- |
| `workspace.info` | 工作区元信息（根路径、是否 git、当前分支） | 无 | `root` / `name` / `exists` / `is_git_repo` / `git_branch` / `captured_at` | 1013 | ❌ |
| `workspace.tree` | 读取文件树（BFS，受深度与数量双重限制） | `path` ☆（相对根，null=根）/ `depth` ☆（1-6，默认 **2**）/ `limit` ☆（≤5000，默认 **2000**）/ `include_files` ★ | `entries[]` / `truncated` / `scanned` | **-32602**（`path_outside_workspace_or_not_file` / `path_not_found` / `path_forbidden`） | ❌ |
| `workspace.readFile` | 读取单文件内容 | `path` ★ / `max_bytes` ☆（≤4 000 000，默认 **524 288**） | `size` / `encoding`（`utf8`/`binary`）/ `language` / `content`（binary 时 null）/ `truncated` / `modified_at` | -32602（同上） | ❌ |

**规则**
- 路径必须是**相对工作区根**的正斜杠路径；绝对路径、盘符、含 `..` 一律拒绝（且会 `realpath` 解析符号链接防绕过）。
- 目录名命中忽略名单时 `ignored = true` **且不展开**：`node_modules`、`.git`、`.hg`、`.svn`、`dist`、`build`、`out`、`coverage`、`.next`、`.nuxt`、`.turbo`、`.cache`、`.venv`、`__pycache__`、`target`。
- `child_count` 是"已收录子项数"（不是真实文件数），深度截断时会偏小 —— **不要用它显示"共 N 个文件"**。
- 二进制判定：前 8KB 出现 NUL 字节即 `binary`。
- ⚠️ **契约冲突**：`task.create` 允许传任意 `workspace_root`，但 `workspace.*` 只作用于 **Core 进程启动时绑定的根**（`AGENT_CORE_WORKSPACE`）。若二者不同，文件树/读文件会指向另一个目录。详见 §7 需确认项 C2。

### D. Step 树、时间机器与分叉

**17 种拓扑事件（`event.topology.payload` 对应类型）**

| 事件 `kind` | 载荷要点 | 推荐处理 |
| --- | --- | --- |
| `node.created` | `title`/`summary`/`created_by`/`agent`/`plan`/`tool_call`/`hook`/`model` | 画布新增节点 |
| `node.updated` | **补丁语义**，未出现字段=不修改（`title`/`summary`/`progress`/`plan`/`tool_call`/`model`） | 局部合并，勿整体替换 |
| `node.message` | `message: StepMessage` | 消息流追加 |
| `node.output.delta` | `stream`（`assistant`/`reasoning`/`stdout`/`stderr`）/ `delta` / `message_id` / `chunk_index` / `done` | 流式打字机 + **按 `message_id:chunk_index` 去重** |
| `node.log` | `level` / `message` / `data` | 节点内日志 |
| `node.paused` | `pause: NodePauseInfo`（含 `approval` / `breakpoint` / `review` / `editable`） | 弹审批/断点面板 |
| `node.resumed` | `pause_id` / `action` / `resumed_at` | 关闭面板、恢复运行态 |
| `node.completed` | `summary` / `duration_ms` / `usage` / `artifact_ids` / `result` | 节点完成 + 角标 |
| `node.failed` | `error`（`code`/`message`/`retryable`/`source`）/ `retryable` | 红色节点 + 重跑入口 |
| `node.cancelled` | `reason` | 灰色节点 |
| `plan.updated` | `plan: PlanDocument`（含 `items[]` 与每项 `status`） | 计划清单进度 |
| `tool.call.requested` | `tool_call`（`tool_name`/`kind`/`arguments`/`requires_approval`） | 工具卡片 |
| `tool.call.completed` | `result`（`ok`/`output`/`error`/`duration_ms`/`truncated`） | 工具结果 |
| `review.completed` | `report: ReviewReport`（`verdict`/`summary`/`findings[]`/`reviewer`） | 审查报告卡 |
| `artifact.published` | `artifact` + `revision` | 右侧 Artifacts 新增 |
| `artifact.updated` | `artifact` + `revision` + `change`（`revision_added`/`review_updated`/`status_changed`） | 局部刷新审查状态 |
| `checkpoint.created` | `snapshot: StateSnapshot`（`snapshot_hash`/`files[]`/`strategy`） | 时间线快照点 |

**接口**

| 方法 | 用途 | 参数 | 响应 | 主要错误 | 前端 |
| --- | --- | --- | --- | --- | --- |
| `step.tree.get` | 取 Step 树（全部 Step + 全部 Branch） | `task_id` ★ | `StepTree`：`root_step_id` / `steps{}` / `branches{}` / `active_branch_id` / `active_step_id` / `active_step_ids_by_branch{}` | 1001 | ❌（详情已内含） |
| `step.state.get` | **时间机器**：历史 Step 的只读快照 | `task_id` ★ / `step_id` ★ | `StepStatePreview`：`step` / `snapshot`（可为 null）/ `topology` / `artifacts` / `pending_approval` / `is_historical` / `can_fork` | 1001、1002 | ✅ 点击历史 Step |
| `step.fork` | 从历史 Step 分叉重跑 | `task_id` ★ / `from_step_id` ★ / `mode` ★（`retry`/`branch`/`parallel`）/ `branch_name` ☆ / `parallel_branch_count` ☆（2-8）/ `override_prompt` ☆ / `override_context` ☆ / `override_model_route_id` ☆ / `note` ☆ | `branches[]` / `new_step_ids[]` / `active_branch_id` / `active_step_id` | 1001、1002、1010、1009 | ✅ |
| `rpc.resume_node` | 恢复暂停节点（审批/断点/审查） | `task_id` ★ / `node_id` ★ / `pause_id` ★ / `action` ★（见下） | `accepted` / `node` / `queued_step_id` | 1001、1003、1009（非 paused/pause_id 不匹配） | ✅ 审批面板 |

**`action`（`NodeResumeAction`）四种形态**

| type | 必传字段 | 语义 | UI 对应 |
| --- | --- | --- | --- |
| `approve` | `remember` ☆（`once`/`session`/`always`） | 批准 | "允许"按钮（+ "本会话都允许"下拉） |
| `reject` | `reason` ☆ | 拒绝 → 任务整体 `failed`，`error.code = PERMISSION_DENIED` | "拒绝"（建议必填理由） |
| `modify` | `modified_params` ☆ / `modified_prompt` ☆ / `reason` ☆ | 改参数后继续（进入审批记录 `modified_action`） | "修改后继续"抽屉 |
| `continue` | 无 | 断点/审查场景直接继续 | "继续执行" |

**规则**
- `pause_id` 必须与节点当前 `pause.pause_id` 严格一致，否则 1009；恢复成功后该 `pause` 清除。
- **同一任务同时只能有一个挂起**（内部约束）：第二个挂起会直接让执行链失败，UI 不要设计"批量审批多个挂起"。
- `step.state.get` 的 `can_fork` **恒为 `true`**，不代表业务上一定可分支；请以 `step.fork` 的错误（1010）为准。
- `parallel` 模式会创建 2-8 个 branch，`branches[]` 逐个返回；只有第一个成为 `active_branch_id`。
- `override_model_route_id` **当前实现未使用**（传了也被忽略），不要让策划把它写成"分叉时换模型"的卖点（见 §7 不一致项 C5）。

### E. 断点

| 方法 | 用途 | 参数 | 响应 | 主要错误 | 前端 |
| --- | --- | --- | --- | --- | --- |
| `breakpoint.set` | 设置/取消断点（按 node / node_type / step 三选一） | `task_id` ★ / `target` ★（`type` + `node_id`/`node_type`/`step_id` **恰好一个非 null**）/ `enabled` ★ / `note` ☆ | `{ breakpoint: BreakpointConfig \| null }`（取消时 null） | 1001、-32602 | ✅ 时间轴断点开关 |
| `breakpoint.list` | 列出断点 | `task_id` ★ | `{ breakpoints[] }` | 1001 | ❌（详情已内含） |

**规则**：`target` 三个定位字段必须**恰好一个**非 null，传两个或零个都报 -32602；同一目标重复设置会更新 `note` 而非新建；`enabled=false` 时删除匹配断点并返回 `null`（前端需判断 null 而不是当失败）。

### F. 权限与审批（两套并存，务必区分）

| 方法 | 用途 | 参数 | 响应 | 主要错误 | 前端 |
| --- | --- | --- | --- | --- | --- |
| `permission.config.get` | 取全局权限配置（`task_id` 仅做存在性校验） | `task_id` ☆ | `PermissionConfig` | 1001 | ✅ 审批页/设置页 |
| `permission.config.update` | **整份替换**并持久化 | `task_id` ☆ / `config` ★（完整 `PermissionConfig`） | 更新后的配置 | 1001、-32602 | ✅ |
| `permission.pending.list` | 待审批 + 审批历史 | `task_id` ☆（null=全部任务） | `pending[]`（`PendingPermission`）/ `history[]`（`ApprovalRecord`，按决策时间倒序） | 1001 | ❌（详情已内含 `pending_permissions`） |
| `approval.file.request` | 发起**文件级审批单**（不阻塞执行） | `task_id` ★ / `file_path` ★ / `artifact_id` ☆ / `revision_id` ☆ / `action_type` ☆ / `risk` ☆ / `reason` ★（1-2000） | `FileApprovalRecord`（`status=pending`） | 1001、1004、1005 | ✅ 文件审批页 |
| `approval.file.list` | 查询文件级审批单（按发起时间倒序） | `task_id` ☆ / `file_path` ☆ / `status` ☆ / `limit` ☆（默认 100，上限 500） | `{ approvals[] }` | 1001 | ✅ |
| `approval.file.decide` | 批准/拒绝文件审批单（仅 pending） | `approval_id` ★ / `decision` ★（`approve`/`reject`）/ `note` ☆ | `FileApprovalRecord` | **1009**（重复决策）、-32602（不存在，`reason=file_approval_not_found`） | ✅ |

**关键区别（最容易做错的地方）**

| | `PendingPermission`（`waiting_approval`） | `FileApprovalRecord`（文件审批单） |
| --- | --- | --- |
| 本质 | **执行链挂起**，任务停在 `waiting_approval` | **变更记录的审批管理**，不阻塞执行 |
| 来源 | Agent 工具调用触发权限门禁 | 用户在文件详情页主动发起 |
| 答复方式 | **`rpc.resume_node`**（带 `pause_id`） | **`approval.file.decide`**（带 `approval_id`） |
| 数据位置 | `TaskDetail.pending_permissions` / `node.pause.approval` | `approval.file.list` |
| 决策后的结果 | 批准→继续执行并产出 Diff Artifact；拒绝→任务 `failed` | 仅改审批单状态，不动任务 |

**`PendingPermission` 字段（审批弹窗必需）**

`approval_id`、`task_id`、`step_id`、`node_id`、`pause_id`、`action{ action_type, target, arguments, cwd, risk, description }`、`policy`、`proposed_verdict`、`reason`、`preview{ kind: diff|command|network|none, diff, command, urls, paths }`、`requested_at`、`expires_at`（当前恒 `null`）。

> `preview.kind` 决定用哪个预览组件：`diff` → Diff 视图；`command` → 等宽命令行；`network` → 域名列表；`none` → 纯文本。

**`PermissionConfig` 字段**：`default_policy`（`readonly`/`ask`/`auto_safe`）、`rules[]`（`decision`: `allow`/`ask`/`deny`）、`allowlist{commands, paths, hosts}`、`workspace_root`（**服务端强制覆盖为 Core 绑定根，前端传什么都会被改写**）、`auto_approve_rules[]`、`exemptions[]`（`actor` + `action_type` + `path_patterns`）。

### G. Artifact 与文档式审查（核心功能区）

| 方法 | 用途 | 参数 | 响应 | 主要错误 | 前端 |
| --- | --- | --- | --- | --- | --- |
| `artifact.list` | 按 task / branch / step 过滤 Artifact | `task_id` ★ / `branch_id` ☆ / `step_id` ☆（有 step 时返回该 Step 当时可见快照） | `{ artifacts[] }` | 1001、1002 | ❌（详情 `artifacts` 已含全量） |
| `artifact.get` | 取 Artifact + 指定 revision 内容 + **该 revision 的评论** | `artifact_id` ★ / `revision_id` ☆（null=当前版） | `artifact` / `revision` / `comments[]`（按创建时间升序） | 1004、1005 | ✅ 审查面板 |
| `artifact.comment.create` | 创建行级/文档级/整文件评论 | `artifact_id` ★ / `revision_id` ★ / `anchor` ★ / `body` ★（≥1）/ `severity` ★（`note`/`issue`/`blocker`） | `ReviewComment` | 1004、1005、-32602（`revision_mismatch` / `invalid_anchor`） | ✅ 划选行后评论 |
| `artifact.comment.reply` | 回复评论 | `comment_id` ★ / `body` ★ | `ReviewComment`（含 `replies[]`） | 1006 | ✅ |
| `artifact.comment.update` | 改正文/严重级别/状态 | `comment_id` ★ / `body` ○ / `status` ○ / `severity` ○（三者均可选，但**至少传一个**才有实际变化；不可传其它键） | `ReviewComment` | 1006 | ✅ 解决/驳回 |
| `artifact.comment.delete` | 删除评论并同步 open/resolved 索引 | `comment_id` ★ | `{ deleted: true }` | 1006 | ✅ |
| `artifact.review.submit` | **打包评论发起修订**，派生 Revision Agent 并生成新 revision | `task_id` ★ / `artifact_id` ★ / `revision_id` ★ / `comment_ids` ☆（null=该 revision 全部 `open` 评论）/ `instruction` ☆ / `intent` ★（`revise`/`regenerate`/`explain`） | `submission`（不可变快照，含 `comments[]` 副本）/ `queued_step_id` / `queued_node_id` | 1001、1004、1005、**1009**（该 Artifact 已有排队中的提交） | ✅ |
| `artifact.review.decide` | 批准/拒绝 Artifact（不改文件） | `artifact_id` ★ / `revision_id` ★ / `decision` ★ / `note` ☆ | `{ artifact, revision }` | 1004、1005 | ✅ |

**`ReviewAnchor` 三种锚点（评论定位，最易错）**

| target | 必传字段 | 服务端校验 |
| --- | --- | --- |
| `diff` | `file_path`、`side`（`old`/`new`）、`start_line`、`end_line`、`line_ids[]`、`hunk_id` ☆、`selected_text` ☆ | revision 必须是 diff；`file_path` **必须等于** `diff.file_path`；`line_ids` **非空且每个都必须存在于该 diff 的 hunk 行中**（否则 -32602 + `detail.unknown_line_ids`） |
| `document` | `start_line`、`end_line`、`file_path` ☆、`selected_text` ☆ | revision 必须是 document；`1 ≤ start ≤ end ≤ line_count`（否则 `detail.line_count`） |
| `file` | `file_path` ☆ | 无校验（整文件评论） |

> 行 ID 约定：`${side}:${line_number}`（`new:12` / `old:7`），同一 revision 内稳定、跨 revision 可复用。**折叠/虚拟滚动的 Diff 视图必须保留每行原始 `line_id`**，否则无法创建评论。

**Artifact / Revision 展示字段**

| 字段 | 说明 |
| --- | --- |
| `kind` | `code_diff` / `code_file` / `markdown_plan` / `review_report` / `terminal_output` / `image` / `other` —— 决定用 Diff 视图还是文档/图片视图 |
| `review_status` | `draft` / `in_review` / `changes_requested` / `approved` / `rejected` —— 徽标 |
| `current_revision_id` / `revision_ids[]` | 默认打开当前版；多版可切换 |
| `body.representation` | `diff`（`UnifiedDiff`）/ `document`（`ArtifactDocument`：`format`/`text`/`language`/`line_count`/`content_hash`）/ `binary`（`mime_type`/`uri`/`size_bytes`） |
| `diff.stats` | `additions` / `deletions` / `files_changed` —— **直接用，不要自己数行** |
| `diff.truncated` / `is_new_file` / `is_deleted_file` | 截断提示、新建/删除文件标记 |
| `review.open_comment_ids` / `resolved_comment_ids` | 评论进度（`3/5 已解决`） |
| `model` | `ModelBadge \| null`：产出该 revision 的模型 |

### H. 模型路由、用量与密钥

| 方法 | 用途 | 参数 | 响应 | 主要错误 | 前端 |
| --- | --- | --- | --- | --- | --- |
| `model.config.get` | 取完整路由配置 | 无 | `ModelRouterConfig`：`revision` / `providers[]` / `routes[]` / `default_route_id` / `role_route_ids` / `node_type_overrides` / `arena` | 1013 | ❌ |
| `model.config.update` | 更新路由配置（乐观锁） | `config` ★ / `expected_revision` ☆（null=不做校验） | 新配置（`revision + 1`） | **1011**（revision 冲突）、-32602（`invalid_model_config` + `detail.issues`） | ❌ |
| `model.invocations.list` | 模型调用记录（按 `started_at` 倒序） | `task_id` ☆ / `limit` ☆（默认 200，上限 1000） | `invocations[]`：`route_id`/`provider_id`/`model_id`/`status`/`usage`/`error` | 1001 | ✅ 用量抽屉 |
| `model.usage.summary` | 按维度聚合 token 与费用 | `task_id` ☆ / `group_by` ★（`task`/`model`/`provider`/`route`/`day`）/ `from` ☆ / `to` ☆ / `limit` ☆（默认 50，上限 500） | `group_by` / `totals` / `rows[]`（含 `label`）/ `generated_at` | 1001、-32602 | ❌（**建议接入：设置页"用量与费用"**） |
| `model.testConnection` | 连通性测试（最小请求） | `provider_id` ★ / `model_id` ☆ / `api_key` ☆（null=用 Core 内存里的）/ `timeout_ms` ☆（500-60000，默认 15000） | `ok` / `endpoint` / `latency_ms` / `http_status` / `error` / `checked_at` | -32602（`model_provider_not_found`/`model_not_found`） | ❌ |
| `model.apiKey.set` | 写入密钥到 **Core 内存**（不落盘） | `provider_id` ★ / `api_key` ★（8-4096） | `ModelApiKeyStatus`（掩码） | -32602 | ⚠️ Main 专用（渲染进程应走钥匙串 IPC） |
| `model.apiKey.delete` | 移除内存密钥 | `provider_id` ★ | `{ deleted: boolean }` | -32602 | ⚠️ Main 专用 |
| `model.apiKey.status` | 查询密钥是否配置（**只回掩码**） | `provider_id` ☆（null=全部） | `keys[]` / `configured_provider_ids[]` | -32602 | ❌（渲染进程用 `getModelApiKeyStatus()`） |

**用量字段语义（做报表必须理解）**

- `cost_usd` **只累加有定价的调用**；无定价调用计入 `unpriced_invocation_count`，**不要**把 `cost_usd` 当成"总花费"。
- `totals` 与每行 `rows[]` 字段结构相同（`ModelUsageTotals`），可直接复用同一张表组件。
- `group_by = 'day'` 的 `key` 是 UTC 日期 `YYYY-MM-DD`。
- `from` / `to` 是**字符串比较**、含端点：`started_at < from` 或 `> to` 时排除。**必须传完整 ISO 时间**，只传 `2026-12-12` 会把当天 00:00 之后的事件全部排除（字符串前缀比较陷阱）。
- 默认 `limit=50` 行，超出会被截断且**没有截断标记**（`rows.length === limit` 时自行提示）。

**默认配置（空库首次启动）**：1 个 `mock` Provider、1 个模型 `mock-reasoner`（200k 上下文 / 8192 输出）、6 条路由 `route-plan` / `route-code` / `route-review` / `route-chat` / `route-summarize` / `route-title`，`default_route_id = route-chat`，`arena.enabled = false`。

**`model.testConnection` 失败时的 `error.code`（注意带 `model.` 前缀）**：`model.missing_api_key`、`model.unauthorized`、`model.rate_limited`、`model.endpoint_not_found`、`model.server_error`、`model.http_error`、`model.timeout`、`model.network_error`；`error.retryable` 已给出是否可重试。其中 `detail.body_preview` 是服务端响应前 400 字符，**可用于展示排障信息，注意脱敏**。

### I. 插件体系（15 个接口，已接入 3 个）

> 若产品一期不做插件市场，本节可整体延后；但需在策划稿中明确"该能力暂不开放"，避免评审时被当成遗漏。
> `plugin.changed` 已接通（`NOTIFICATION_METHODS.pluginChanged` + `App.tsx` switch → `pluginRevision`），设置页收到推送后自动重拉列表，无需轮询。

| 方法 | 用途 | 参数 | 响应 |
| --- | --- | --- | --- |
| `plugin.list` | 列出已注册插件 | `state` ☆（状态数组）/ `include_disabled` ★ | `plugins[]`（`PluginDescriptor`） |
| `plugin.inspect` | 单插件详情 + 配置字段 + 组合层来源 | `plugin_id` ★ | `plugin` / `config_fields[]` / `layers[]` |
| `plugin.load` | 按模块/包名/内联加载插件 | `module_id` ★ / `plugin_id` ☆ / `config` ☆ / `isolation` ★（`in_process`/`guarded`） | `PluginDescriptor` |
| `plugin.loadBundle` | 加载 dsh 组合包（逐行挂载） | `package_dir` ★ / `layer_id` ☆ | `{ plugins[] }` |
| `plugin.unload` | 卸载并回收 effect/服务/能力 | `plugin_id` ★ | `{ unloaded: true }` |
| `plugin.reload` | 新配置热替换重挂 | `plugin_id` ★ / `config` ☆ | `PluginDescriptor` |
| `plugin.enable` | 启用/停用（停用保留记录） | `plugin_id` ★ / `enabled` ★ | `PluginDescriptor` |
| `plugin.configure` | 按插件 Config schema 校验后热替换 | `plugin_id` ★ / `config` ★ | `PluginDescriptor` |
| `plugin.capabilities.list` | 列出可调用能力（触发词 + 参数） | `plugin_id` ☆ | `capabilities[]` |
| `plugin.invoke` | 自然语言触发单个能力 | `text` ★ / `plugin_id` ☆ / `parameters` ☆ / `execute` ★ | `PluginInvocationResult`（`matched[]`/`adapted_arguments[]`/`plan[]`/`executed_steps[]`） |
| `plugin.orchestrate` | 跨插件智能编排（依赖有序） | `text` ★ / `max_steps` ★（1-10）/ `execute` ★ | 同上 |
| `plugin.codegen` | 生成插件源码 | `prompt` ★ / `kind` ★（`plugin_skeleton`/`capability`/`hook`）/ `plugin_id` ☆ / `inject` ★（字符串数组） | `code` / `generated_by` / `validation{syntax_ok, issues[]}` |
| `plugin.completion` | 前缀补全 | `prefix` ★ / `plugin_id` ☆ / `limit` ★（≤100） | `items[]` / `source` |
| `plugin.metrics` | 调度器与插件指标 | 无 | `scheduler{queued,running,completed,failed,avg_wait_ms,avg_run_ms,p95_run_ms}` / `plugins{}` / `concurrency_limit` / `generated_modules` |
| `plugin.benchmark` | 现场跑基准（会阻塞数秒） | `iterations` ★（1-50）/ `plugin_count` ★（2-64） | `cases[]`（p50/p95/throughput）/ `baseline[]` / `improvements[]` |

**规则**
- 插件注册表是**进程内状态**，Core 重启后全部丢失，需重新 `plugin.load`；插件配置不落库。
- `execute = false` 时 `plugin.invoke` / `plugin.orchestrate` **只返回计划不执行**（"试运行/预览"很有价值，建议做成两段式交互）。
- `plugin.benchmark` 是重操作，且会超过 15s 桥接超时，需确认是否能延长超时（见 §7 B2）。
- ⚠️ `plugin.load` / `loadBundle` 会加载任意本地模块，属于高权限入口。**当前协议没有对这两个方法做权限门禁**（不经过 `PermissionGate`）。若页面要暴露"加载本地插件"，必须先补审批，否则不建议对最终用户开放。

---

### J. MCP（0.4.0 新增，7 个接口，已接入 6 个）

> 设置 › MCP 已在用：`server.list / upsert / connect / disconnect / remove`、`tool.call`、`calls.list`（其中 `tool.list` 尚未接）。

| 方法 | 用途 | 参数 | 响应 |
| --- | --- | --- | --- |
| `mcp.server.list` | 列出已配置 MCP server 及其连接态 | 无 | `servers[]`（`McpServerSnapshot`：`config` / `state`（`disconnected`/`connecting`/`ready`/`failed`）/ `server_info` / `tools[]` / `stderr_tail[]` / `stats`） |
| `mcp.server.upsert` | 新增或修改 server 配置（以 `server_id` 为键） | `config` ★（`McpServerConfig`） | `McpServerSnapshot` |
| `mcp.server.remove` | 删除配置（**不自动断开**，需先 `disconnect`） | `server_id` ★ | `{ removed: true }` |
| `mcp.server.connect` | 拉起子进程并完成 `initialize` 握手 + 首轮 `tools/list` | `server_id` ★ | `McpServerSnapshot` |
| `mcp.server.disconnect` | 优雅断开并回收子进程 | `server_id` ★ | `McpServerSnapshot` |
| `mcp.tool.list` | 主动重拉工具清单 | `server_id` ☆（null=全部）/ `refresh` ☆ | `tools[]` / `servers[]` |
| `mcp.tool.call` | 调用 MCP 工具 | `server_id` ★ / `tool_name` ★ / `arguments` ★（对象）/ `timeout_ms` ☆ | `McpCallRecord`（`status`/`result`/`error`/`duration_ms`） |
| `mcp.calls.list` | 调用审计 | `server_id` ☆ / `limit` ☆ | `calls[]`（`McpCallRecord`） |

**规则**
- **工具自身失败不抛 RPC 错误**：`mcp.tool.call` 在工具返回错误时给 `status:'failed'` 的审计记录，`RpcError` 只用于传输/握手层失败（`4001`–`4004`）。UI 不要用 catch 判断"工具跑失败"。
- `McpServerConfig.transport` 当前只支持 `'stdio'`；Windows 下 `npx`/`uvx` 等 `.cmd` 包装由 Core 经 shell 启动。
- 子进程只继承白名单环境变量（PATH / HOME / TEMP 等）+ `config.env` 显式声明的键。
- `stderr_tail` 是环形缓冲的最后若干行，排障价值最高，接进"连接失败"提示里。
- 连接态 `failed` 不会自动重连，需用户手动 `connect`；`tools/list` 支持 `nextCursor` 分页（最多 10 页）。

---

### K. Arena（0.4.0 新增，3 个接口，全部已接入）

多路由并行对比：同一条 prompt 同时打多条路由，取首个成功者为胜。

| 方法 | 用途 | 参数 | 响应 |
| --- | --- | --- | --- |
| `arena.status` | 各路由可用性 + 是否启用 | 无 | `enabled` / `routes[]`（`ArenaRouteAvailability`：`route_id` / `state`（`ready`/`missing_key`/`disabled`）/ `model_id`） |
| `arena.run` | 并行跑多路由对比 | `prompt` ★ / `route_ids` ★（≥2）/ `judge_route_id` ☆ / `timeout_ms` ☆ | `ArenaRunResult`（`winner_route_id` / `contestants[]`（`ok`/`text`/`latency_ms`/`usage`/`cost_usd`/`error`）/ `judge_note`） |
| `arena.runs.list` | 历史对比记录 | `limit` ☆ | `runs[]`（`ArenaRunResult` + `run_id` / `created_at`） |

**规则**
- 判胜规则是确定性 `fastest_success`：取**最早完成且成功**的那条；全失败时 `winner_route_id = null`、`judge_note = 'all_failed'`。传了 `judge_route_id` 时 note 为 `fastest_success_judge_reserved`（预留，当前不做 LLM 评审）。
- `cost_usd` 只在 provider 声明了 pricing 时计算，否则为 `null`；`usage` 缺字段返回 `null`，**不估算**。展示时要把 `null` 当"未知"而不是"0"。
- 真实 Provider 路由要求 Core 内存里已有 API Key（`missing_key` 态），mock 路由恒可用。
- `route_ids` 少于 2 条会报 `5003 arenaNoContestant`；空数组或未知路由报 `-32602`。

---

## 3. 关键字段映射（前端展示 ↔ 协议字段）

### 3.1 状态枚举 → 文案

| 协议值 | 建议中文 | UI 表现 |
| --- | --- | --- |
| `queued` | 排队中 | 灰色点 |
| `planning` | 规划中 | 蓝色脉冲 |
| `running` | 执行中 | 蓝色脉冲 + 进度 |
| `paused` | 已暂停 | 黄色，显示"继续"按钮 |
| `waiting_approval` | 等待审批 | **橙色强提示**，红点角标 |
| `completed` | 已完成 | 绿色勾 |
| `failed` | 失败 | 红色，显示"重跑" |
| `cancelled` | 已取消 | 灰色斜线 |

| 节点/Step 状态 | 文案 |
| --- | --- |
| `pending` | 等待中 |
| `running` | 执行中 |
| `paused` | 已挂起（需人介入） |
| `completed` | 完成 |
| `failed` | 失败 |
| `cancelled` | 已取消 |

| Artifact 审查状态 | 文案 |
| --- | --- |
| `draft` | 草稿 |
| `in_review` | 审查中 |
| `changes_requested` | 待修订 |
| `approved` | 已通过 |
| `rejected` | 已拒绝 |

| 评论状态 / 级别 | 文案 |
| --- | --- |
| `open` / `resolved` / `dismissed` | 待处理 / 已解决 / 已驳回 |
| `note` / `issue` / `blocker` | 建议 / 问题 / 阻断 |

### 3.2 页面元素 → 字段来源

| 页面元素 | 唯一数据源 | 备注 |
| --- | --- | --- |
| 左侧任务列表项 | `task.list.tasks[]` 或 `task.changed` | 角标用 `badges.*`，不要自己统计 |
| 顶栏连接状态 | `getCoreStatus()` / `onCoreStatus` | `state` + `handshake.workspace_root` |
| 顶栏"运行中/队列" | `runtime.status` 或 `runtime.status.changed` | `active_task_ids.length` / `queued_tasks` |
| 执行时间轴（节点列表） | `TaskDetail.topology.nodes[]` + 事件增量 | 排序用 `created_at` 或拓扑 `edges` |
| 节点画布连线 | `TaskDetail.topology.edges[]`（`kind`: `parent`/`dependency`/`retry`/`fork`） | 仅活跃分支 |
| 节点详情 | `step.state.get` 或 `topology.nodes[].{agent,plan,tool_call,review,hook,model,progress}` | 节点内嵌了各类载荷 |
| 计划清单进度 | `node.plan.items[]`（`status`: `pending`/`running`/`completed`/`failed`/`skipped`） | `depends_on[]` 可画依赖 |
| 流式输出 | `node.output.delta` | 按 `stream` 分 `assistant`/`reasoning`/`stdout`/`stderr` 四个通道 |
| 审批弹窗 | `TaskDetail.pending_permissions[]` 或 `node.pause.approval` | 用 `preview.kind` 选组件 |
| 审批历史 | `permission.pending.list.history[]` | `verdict` / `decided_by`（`policy`=自动） |
| 文件审批列表 | `approval.file.list.approvals[]` | 不阻塞执行，可与待审批分开呈现 |
| Artifact 列表 | `TaskDetail.artifacts[]` | `review_status` 分组 |
| Diff 视图 | `artifact.get.revision.body.diff`（`hunks[].lines[]`） | 每行 `line_id` 必须保留 |
| 文档视图 | `revision.body.content.text` + `line_count` | 行号 = 数组下标 + 1 |
| 评论气泡/标记 | `artifact.get.comments[]` → `anchor.line_ids` | Diff 行标记按 `line_ids` 批量打点 |
| 修订提交快照 | `artifact.review.submit.submission` | 含 `comments[]` 副本，可做"已提交 N 条"回执 |
| 模型徽标 | `ModelBadge{ provider_name, model_name, role }` | 节点、Step、Revision、Task 上都有 |
| 用量报表 | `model.usage.summary.totals/rows` | 注意 `unpriced_invocation_count` |
| 日志抽屉 | `runtime.logs.list.logs[]` + `runtime.log` 通知 | 上限 500 条，超出丢最旧 |
| 插件卡片 | `plugin.list.plugins[]` | `state` + `diagnostics[]` + `metrics` |

### 3.3 易混字段对照

| 容易混的两组 | 区别 |
| --- | --- |
| `pending_permissions[].approval_id` vs `file_approvals[].approval_id` | 前者配 `rpc.resume_node`（带 `pause_id`），后者配 `approval.file.decide`；**ID 前缀都是 `approval_`，不能混用** |
| `step.state_snapshot_hash` vs `snapshot.snapshot_hash` | 前者是 Step 指针（可为 null），后者是 `StateSnapshot` 实体 |
| `diff.stats` vs 行数 | 一律用 `stats`，不要数 `hunks[].lines` |
| `artifact.step_id` vs `revision.created_by_step_id` | 前者=Artifact 归属步骤，后者=该版产出的步骤（可能不同） |
| `submission.status` vs `artifact.review_status` | 前者是提交流程（`queued`/`completed`/`superseded`），后者是审查结论 |
| `usage.total_tokens` vs `input+output` | `total_tokens` 可选，缺省时用 `input_tokens + output_tokens` |

---

## 4. 前端调用时机与页面/交互调整建议

### 4.1 启动与断线重连（最高优先级，建议一期就做）

**现状**：只在 `core.ready` / 状态变 `ready` 时重拉列表与当前任务，靠"整页重拉 `task.get`"恢复；未使用 `events.replay`，Core 重启期间丢失的事件无法补齐。

**建议**：
1. `onCoreStatus` 中区分 `starting / ready / restarting / crashed`：`restarting` 显示"正在重启内核"横幅并**禁用所有写操作按钮**。
2. 记录最后一条 `event.topology` 的 `event_id` 与 `sequence`；`ready` 后调用 `events.replay({ after_event_id, task_id: null, limit: 500 })`，循环直到 `has_more = false`。
3. `anchor_found = false` → 直接整页刷新（清空本地聚合的节点/评论缓存）。
4. `crashed` 且 `restart_attempts >= 5` → 展示"内核反复崩溃"专用态，提供"重启"按钮（调 `restartCore()`）与"查看日志"入口。

### 4.2 任务列表（左侧）

- 首次：`task.list({ workspace_root: handshake.workspace_root, status: null, limit: 50, cursor: null })`。
- 增量：只依赖 `task.changed` 就地替换，**不要轮询**。
- 分页：`next_cursor` 是**偏移量字符串**（`"50"`），不是稳定游标。任务列表按 `updated_at` 排序，任何时候有任务更新都会改变顺序 → **翻页结果可能重复或漏项**。建议：列表默认只展示前 50 条 + "加载更多"（追加去重），不做严格的分页器。
- 分组筛选（全部/进行中/待审批/已完成）**应在前端做**，因为 `status` 是数组且 8 个值，一次拉全量更稳；如要服务端过滤，注意 `status` 必须传数组。

### 4.3 新建任务

- `task.create` 一次性传全 7 个键（`title` / `prompt` / `workspace_root` / `context` / `permission_policy` / `mock` / `auto_start`），缺键即 -32602。
- 推荐 `auto_start: true`：立即返回 `TaskDetail`（`status = planning`），页面直接进入执行视图，后续靠通知推进；`auto_start: false` 则需额外 `task.start`，多一次状态流转，适合"先配置再开跑"的高级交互。
- `mock` 参数建议做成"演示/调试"折叠面板（`seed` / `step_delay_ms` / `approval_mode` / `failure_rate` / `parallel_branch_count`）；默认值走服务端，不传也行（但键要传 `null`）。
- 返回的 `TaskDetail` 可直接作为初始渲染数据，**不需要再调 `task.get`**。

### 4.4 执行视图（时间轴 + 拓扑画布）

- 数据源：`TaskDetail.topology`（活跃分支）+ `event.topology` 增量。
- **必须处理的两点**：
  1. `topology` 只含活跃分支 → 画布上如果出现"其他分支的节点"（来自事件流），要么按 `branch_id` 分区展示，要么明确只画活跃分支。
  2. `node.updated` 是**补丁**，`title/summary/progress/plan/tool_call/model` 都是可选的，不能整体替换节点对象。
- 刷新策略：现有"任意拓扑事件 → debounce 120ms 重拉 `task.get`"可用，但流式期间会产生大量请求；建议改为 **`node.output.delta` 只走本地累积、不触发重拉**，其余事件才重拉。
- 节点失败：`node.failed.payload.error.retryable = true` 时才提供"重跑"（`task.retry` 或 `step.fork`）。

### 4.5 时间机器（点击历史 Step）

- 调 `step.state.get`，用返回的 `topology` / `artifacts` / `snapshot` **替换**当前视图，并显示"历史视图"横幅 + "回到最新"按钮。
- `is_historical = false` 表示点的就是当前活跃 Step，此时应直接退出历史模式，避免"看起来能编辑实际不能"。
- `pending_approval` 不为 null 时，历史视图里也允许直接审批（后端不限制），但须知会改变真实执行流 —— 建议历史模式下审批按钮只做跳转提示。

### 4.6 审批弹窗（`waiting_approval`）

- 触发：`task.changed`（`status = waiting_approval`，`badges.pending_approvals > 0`）或 `node.paused`。
- 弹窗内容用 `pause.approval.preview`：`kind = diff` → 内嵌 Diff（可复用审查面板组件）；`command` → 命令行；`network` → URL 列表；`none` → 仅 `action.description`。
- 三个主按钮对应 `approve` / `reject` / `modify`；"本会话内都允许"映射 `remember: 'session'`，"永久允许"映射 `'always'`。
- **拒绝会导致任务整体失败**（`error.code = PERMISSION_DENIED`），必须二次确认，文案写清"拒绝将终止本次任务"。
- 提交中锁定按钮；成功后不要本地改状态，等 `node.resumed` / `task.changed`。

### 4.7 Artifact 审查（文档式评论）

- 打开：从 `TaskDetail.artifacts` 选一个 → `artifact.get({ artifact_id, revision_id: null })`。
- 切换版本：`artifact.get({ artifact_id, revision_id })`，评论会**按 revision 隔离**，切换后旧评论消失属正常。
- 划选评论：Diff 必须带**精确的 `line_ids`**（来自 hunk 行），文档模式带行区间；锚点校验失败会返回 `invalid_anchor` + 未知行号，可直接定位前端 bug。
- 折叠/虚拟滚动实现要保证 `line_id` 不丢、行号与 `old_line_number`/`new_line_number` 一致。
- "提交修订"：`artifact.review.submit`，`comment_ids` 传**用户勾选的 open 评论**（传 null 会带上该 revision 全部 open 评论，容易误伤）。同一 Artifact 已有排队提交时会返回 1009 —— 需把"排队中"状态做出来（提交后按钮置灰，直到收到新的 `artifact.updated`）。
- "通过/拒绝"：`artifact.review.decide` 只改审查结论，**不会把代码写入磁盘**（见 §7 B3）。

### 4.8 文件审批页

- 列表：`approval.file.list({ task_id, file_path, status, limit })`；建议默认 `status: 'pending'`。
- 发起：`approval.file.request`，`file_path` 建议从 `artifact.file_path` 带出（避免手输不一致），关联 `artifact_id` / `revision_id` 后服务端会自动补 `diff_stats`（**前端不要自己算增删行**）。
- 决策：`approval.file.decide`，仅 `pending` 可决策；重复点击报 1009。
- 权限配置区：`permission.config.get` → 修改 → `permission.config.update`（**整份提交**，注意 `auto_approve_rules` / `exemptions` 必须一起带上，否则会被覆盖为空数组；`workspace_root` 由服务端强制改写，前端只读展示）。

### 4.9 模型设置与用量（已实现：设置 › 模型 / 用量）

- 路由配置页：`model.config.get` 拿到 `revision`，保存时带 `expected_revision`；遇 1011 提示"配置已被其他窗口修改"，重新拉取后让用户再确认。
- 密钥管理：**必须走 `window.agentApi.setModelApiKey`**（系统钥匙串 + 自动回灌 Core），不要调 `model.apiKey.set`（那是 Main 的职责，渲染进程直调会让密钥只存在内存、重启丢失）。展示"已配置/未配置"用 `getModelApiKeyStatus().provider_ids`。
- 连通性测试：`model.testConnection({ provider_id, model_id, api_key: null, timeout_ms: 10000 })`。⚠️ `timeout_ms` 不要超过 10 秒（桥接硬超时 15s），否则前端先超时、后端仍在跑。
- 用量报表：`model.usage.summary({ group_by })`，五个维度做成 Tab；顶部 KPI 用 `totals`，表格用 `rows`；**必须显式提示** `unpriced_invocation_count > 0` 时"部分调用无定价，金额不完整"。

### 4.10 日志与诊断

- 抽屉打开时 `runtime.logs.list({ limit: 200, level: null })` 补齐历史，之后靠 `runtime.log` 增量追加（保留 500 条上限）。
- 级别筛选建议**前端过滤**（后端按 level 过滤后仍受 limit 截断，容易"筛完什么都看不到"）。
- Core 重启后日志清空，需在 `core.ready` 时重置本地日志缓存，否则会出现新旧混合。

### 4.11 空状态与降级（策划需明确文案）

| 场景 | 后端信号 | 建议文案/交互 |
| --- | --- | --- |
| Core 未就绪 | `getCoreStatus().state !== 'ready'` | 全屏骨架 + "正在连接内核" |
| Core 崩溃 | `state = crashed` | "内核已停止"，按钮：重启 / 查看日志 |
| 任务因重启中断 | `task.status = failed` 且节点 `error.code = CORE_RESTARTED` | "内核重启导致中断，可重跑"，按钮：重跑 |
| 审批被拒 | `error.code = PERMISSION_DENIED` | "已拒绝该操作，任务终止" |
| 无 Artifact | `task.artifacts.length === 0` | "本次执行尚未产出变更" |
| 二进制文件 | `workspace.readFile.encoding = 'binary'` | "无法预览二进制文件"（不给下载入口，见 B3） |
| 文件被截断 | `truncated = true` | "内容过大，仅显示前 N KB" |
| Diff 被截断 | `diff.truncated = true` | "Diff 过大已截断，请在文件视图查看" |
| 用量无定价 | `unpriced_invocation_count > 0` | "部分调用缺少定价，费用仅供参考" |
| 插件未注册 | `plugin.list.plugins = []` | "尚未加载插件"（并提供加载入口或说明暂未开放） |
| MCP 未配置 | `mcp.server.list.servers = []` | "尚未配置 MCP server"，按钮：新增（走 stdio 命令表单） |
| MCP 连接失败 | `snapshot.state = 'failed'` | "连接失败"，展开 `stderr_tail` 最后 5 行；按钮：重连 / 删除 |
| MCP 工具失败 | `McpCallRecord.status = 'failed'` | "工具返回错误"，展示记录里的 `error`（**不是** RPC 异常） |
| Arena 无可用路由 | `arena.status.routes` 全为 `missing_key` | "没有可对比的可用路由，请先在模型页配置密钥" |
| Arena 全失败 | `winner_route_id = null`、`judge_note = 'all_failed'` | "本轮全部失败"，按 `contestants[].error` 逐条列出原因 |
| Arena 费用未知 | `cost_usd = null` | 显示 "—"，不要显示 `$0.00` |

### 4.12 MCP 与 Arena 页（0.4.0 新增）

**MCP（设置 › MCP）**
- 表单字段全部来自 `McpServerConfig`：`server_id` / `label` / `command` / `args[]` / `env` / `cwd` / `enabled` / `auto_discover_tools` / `request_timeout_ms`。
- 保存走 `mcp.server.upsert`（新增与修改同一个方法）；`connect` 是**显式动作**，保存后不会自动连接。
- 连接成功后 `snapshot.tools` 已带首轮工具清单，不必再调 `mcp.tool.list`；`tool.list` 用于用户点"刷新"或清单分页补拉。
- 工具调用表单建议用 `tool.input_schema` 自动生成（JSON Schema → 字段），`arguments` 必须是对象。
- 审计表用 `mcp.calls.list`，**工具失败也在表里**（`status: 'failed'`），不要当成网络错误。

**Arena（设置 › Arena）**
- 先 `arena.status` 拿可用路由；`state != 'ready'` 的路由在下拉里置灰并标注原因（`missing_key`）。
- `arena.run` 至少要 2 条路由；并行执行，耗时取决于最慢的一条，UI 要显示"仍在执行"而不是进度条（无中间进度事件）。
- 结果对比：按 `latency_ms` 升序排列，给 `winner_route_id` 打胜者标记；`cost_usd` / `usage` 为 `null` 时显示 "—"。
- 历史用 `arena.runs.list`；`judge_note` 是机器可读的判胜说明，不要直接展示给最终用户，翻译成中文标签。

---

## 5. 特殊规则速查

### 5.1 参数必填规则（最高频踩坑）

```ts
// ❌ 会被 -32602 拒绝（缺 status / limit / cursor 三个键）
await request('task.list', { workspace_root: root })

// ✅ 全部键都在，可空值显式传 null
await request('task.list', { workspace_root: root, status: null, limit: 50, cursor: null })
```

- 所有顶层参数对象都是 `z.strictObject`：**多传字段也会报错**（比如给 `task.get` 多传 `branch_id`）。
- 唯一例外：`permissionConfigSchema`（`auto_approve_rules` / `exemptions` 有默认值可省略）、`artifact.comment.update`（三个字段均可选）。
- 嵌套对象多为 `z.object`（非 strict）：多传的键会被**静默丢弃**，不要依赖它传递额外信息。

### 5.2 分页 / 条数上限

| 接口 | 默认 | 上限 | 分页方式 |
| --- | --- | --- | --- |
| `task.list` | 50 | 200 | `next_cursor` = 偏移量字符串 |
| `approval.file.list` | 100 | 500 | 仅 `limit`，无游标 |
| `model.invocations.list` | 200 | 1000 | 仅 `limit` |
| `model.usage.summary` | 50 行 | 500 | 仅 `limit` |
| `runtime.logs.list` | 200 | 500（环形缓冲上限） | 仅 `limit`，取最新 N 条 |
| `task.events.replay` | 全量 | 5000 | 仅 `limit` |
| `events.replay` | 200 | 2000（DB 侧另限 4000 条） | `has_more` + `latest_event_id` 循环 |
| `workspace.tree` | 深度 2 / 2000 项 | 深度 6 / 5000 项 | `truncated` + 继续按子目录请求 |

### 5.3 筛选能力现状（决定页面能不能做）

| 需要的筛选 | 后端是否支持 | 结论 |
| --- | --- | --- |
| 任务按状态 | ✅ `task.list.status[]` | 可用 |
| 任务按工作区 | ✅ 精确字符串匹配 | 可用（大小写/斜杠敏感） |
| 任务按标题/内容搜索 | ❌ | **前端只能本地过滤已加载项** |
| Artifact 按类型/状态 | ❌（只能按 task/branch/step） | 前端本地过滤 |
| 评论按状态/严重级别 | ❌（`artifact.get` 全量返回） | 前端本地过滤 |
| 审批按状态/文件 | ✅ `approval.file.list` | 可用 |
| 用量按时间窗 | ✅ `from`/`to`（需完整 ISO） | 可用 |

### 5.4 上传 / 下载 / 导出

- **没有上传接口**。图片只能作为 `ContextPayload` 内联（`content.type = 'image'`，`data_uri` 或 `file_path`），且需前端自行构造完整 `ContextPayload`（含 `context_id`、`source`、`mime_type`、`created_at`、`metadata{size_bytes,truncated,origin_app,cursor,extra}`）。**没有"创建上下文"的辅助接口**，`context_id` 由前端生成。
- **没有下载/导出接口**。Artifact 正文以文本形式随 `artifact.get` 返回；二进制只有 `uri`（可能是本地路径），没有取流接口。
- **没有文件写入/删除接口**。Core 侧的工具执行是 Mock（`fs.write_file` 仅产出 Diff 工件）。
- 大文件读取上限：`workspace.readFile` 默认 512KB、最大 4MB。

### 5.5 流式与去重

- 流式仅通过 `node.output.delta` 通知，**没有**"流式 RPC 返回值"。
- 去重键：`message_id:chunk_index`（`chunk_index` 从 0 递增）；`done = true` 表示该消息结束，可收起"输入中"。
- 若 `message_id` 为 null，则无法去重（当前实现总会带 `message_id`，防御性处理即可）。
- 通道隔离：`stream` 四个值应渲染到不同区域（`reasoning` 建议折叠为"思考过程"）。

### 5.6 幂等与竞态

| 操作 | 幂等 | 前端策略 |
| --- | --- | --- |
| `task.pause`（已暂停） | ✅ 返回当前状态 | 可安全重试 |
| `task.resume`（未暂停） | ❌ 1009 | 只在 `paused` 时启用按钮 |
| `rpc.resume_node` | ❌ 1009（pause 已消费） | 提交后立即禁用，等事件回执 |
| `approval.file.decide` / `artifact.review.decide` | ❌ 1009 | 同上 |
| `artifact.review.submit` | ❌ 1009（已有排队提交） | 提交后置灰 |
| `task.cancel` | ❌ 1009（已终态） | 只在非终态显示 |
| `task.delete` | ❌ 1001（已删） | 二次确认 + 提交锁 |
| `permission.config.update` | ✅（整份替换） | 注意不要覆盖他人修改 |

---

## 6. 联调注意事项（Checklist）

**环境与启动**

1. Core 是**独立子进程**，页面白屏/请求全失败时先看 `getCoreStatus()`，再看终端 `[core]` 前缀的 stderr 输出。
2. 工作区由 `AGENT_WORKSPACE_ROOT`（Main 读取）/ `AGENT_CORE_WORKSPACE`（Core 读取）决定，默认是仓库根；**改了环境变量务必两边一致**。
3. 数据库在 `AGENT_CORE_DB_PATH` 或 `<dataDir>/agent-demo.db`（dataDir 默认 `userData`）。想从干净状态复现，需同时删库并重启 Core。
4. 事件保留：内存 5000 条 / SQLite 10000 条（`AGENT_CORE_EVENT_RETENTION`）。长任务回放可能被裁剪 → 依赖 `anchor_found`。

**契约一致性**

5. 字段一律 snake_case；`null` 与缺省不同；ID 不解析。
6. 时间字段按字符串原样传递，不要 `toLocaleString()` 后再回传。
7. 枚举值不要"翻译后回传"（例如把"执行中"映射回 `running` 时注意拼写）。
8. 空数组 ≠ null：`status: []` 等价"不过滤"（后端显式判断 `length > 0`），但 `status: null` 才是标准写法。

**状态一致**

9. 任何写操作成功后**不要本地造状态**，等 `task.changed` / `event.topology` 回执；否则极易出现"界面已完成、后端还在跑"。
10. 流式期间的高频刷新要合并（debounce + maxWait），否则 500 条日志/秒的节点会把 IPC 打满。
11. 历史视图（`is_historical`）里不要发写操作（后端不拦，但语义不对）。
12. 多分支场景：`TaskDetail.topology` 只有活跃分支；切换分支后必须重新 `task.get` 才能拿到新活跃分支的节点集。

**错误处理**

13. 当前只能拿到 message 文本（见 §1.5 阻断项）：一期至少做"按 message 关键词兜底 + 通用错误码提示"，同时推动 Main 改造。
14. `invalidParams` 的 `detail.issues[].path` 是数组（如 `["mock","failure_rate"]`），可用于表单定位。
15. 超时不代表未执行：`task.create` 若超时，列表里可能已存在该任务 —— 重试前先 `task.list` 去重。

**安全**

16. 不要在前端日志/上报里打印 `api_key`、`token`、`Authorization`。
17. `model.testConnection` 返回的 `detail.body_preview` 可能包含服务端错误详情，展示前做截断与脱敏。
18. 不要把 `plugin.load` / `runtime.shutdown` 暴露给普通用户操作路径。

---

## 7. 缺失接口与不一致点（评审重点）

### 7.1 阻断项（不修则功能无法闭环）

| 编号 | 问题 | 证据 | 影响 | 建议 |
| --- | --- | --- | --- | --- |
| **B1** | IPC 只透传 `Error.message`，`code` / `data` 丢失 | `main.ts` `ipcMain.handle('agent:rpc-request')` → `bridge.requestAny()` 直接抛出 | 无法按错误码分支、无法做字段级表单报错、无法识别 1013/1009 | Main 改为返回 `{ ok, result } / { ok: false, error: { code, message, data } }`；前端 `request` 封装统一解包并抛结构化错误 |
| **B2** | 桥接硬超时 15s，但存在允许更长耗时的接口 | `CoreBridge.requestTimeoutMs ?? 15_000`；`model.testConnection.timeout_ms ≤ 60_000`；`plugin.benchmark` 长跑 | 用户看到"超时失败"，后端实际仍在执行并改变状态 | 按方法设置超时白名单（`model.testConnection` / `plugin.*` 放宽到 60s+），或在 UI 上明确"长任务请稍候" |
| **B3** | 没有"应用/落地变更"与"文件写"接口，也没有下载/导出接口 | 协议中无 `workspace.writeFile`、`artifact.apply`、`export` 类方法；`fs.write_file` 仅 Mock 产出 Diff | 审查通过 ≠ 代码落地；用户无法拿到产物文件；"通过后合并"类交互无法实现 | 策划阶段明确一期为"审查演示"，不承诺落地；或后端补 `artifact.apply` / `workspace.writeFile`（需走权限门禁） |
| **B4** | 任务重启后全部失败，但页面没有"重跑/续跑"入口 | `recoverInterruptedTasks()` 把活动任务置 `failed`；前端未接 `task.retry` | Core 一崩，用户面前全是红色失败任务，无恢复路径 | 接入 `task.retry`（空 `from_step_id`）与 `step.fork`（`retry` 模式），在失败态直接给"重跑"按钮 |

### 7.2 需确认/需产品决策（不影响跑通，但影响体验完整性）

| 编号 | 问题 | 证据 | 说明 |
| --- | --- | --- | --- |
| **C1** | `task.get.topology` 只返回活跃分支节点 | `buildTaskDetail()` → `buildTopologyForBranch(task, active_branch_id)` | 多分支画布/分支对比页无法只靠详情渲染；需聚合事件或逐分支 `step.state.get` |
| **C2** | `task.create.workspace_root` 与 Core 绑定根不一致时无校验 | `createTask` 只存字符串；`workspace.*` 用 `this.workspaceRoot` | 任务列表可能混入"别的项目"的任务却无法浏览其文件；建议前端固定用 `handshake.workspace_root`，或后端补一致性校验 |
| **C3** | 大量"声明但未实现/未使用"的错误码与方法字段 | 1007 `approvalNotFound`、1008 `pauseNotFound`、1012 `coreNotReady`、2001 `engineError` 从未返回；`workspace.*` 声明 `engineError` 实际返回 -32602 | 前端不要为这些码写分支；文档也不应承诺 |
| **C4** | `event.topology.batch` 从未发送；`plugin.changed` 不在 `NOTIFICATION_METHODS` 常量里 | 全仓库仅 `event.topology` 单发；`plugin-service` 会 `notify('plugin.changed')` 但常量表漏登记 | 若前端用常量表做类型穷举会漏掉 `plugin.changed`；批量事件不要依赖 |
| **C5** | `step.fork.override_model_route_id` 传了也被忽略 | `forkStep()` 未读取该字段 | 不要设计"分叉时切换模型"Arena 式卖点 |
| **C6** | `model.testConnection` 错误码带 `model.` 前缀，与 manifest 描述不符 | manifest 写 `missing_api_key / unauthorized / ...`；实际 `model.missing_api_key / model.unauthorized / ...` | 前端按 `error.code` 匹配时必须带前缀 |
| **C7** | `runtime.status.state` 只会是 `ready`/`busy` | `getRuntimeStatus()` 返回类型收窄 | 不要为 `degraded`/`shutting_down` 设计界面 |
| **C8** | `task.pause` 立即改状态，但实际"下一个检查点"才停 | `pauseTask` 直接置 `paused`；执行链内部靠 `pauseAwareSleep` 感知 | 文案避免"立即暂停"造成误解 |
| **C9** | `artifact.list` / `step.tree.get` / `breakpoint.list` / `permission.pending.list` 存在但被 `task.get` 覆盖 | 前端分别用 `TaskDetail.artifacts` / `step_tree` / `breakpoints` / `pending_permissions` | 保留接口用于局部刷新（如只刷 Artifacts 列表以减少负载） |
| **C10** | 缺少"单节点查询"与"分支列表" | 无 `node.get`、`branch.list`；只能通过 `task.get` / `step.tree.get` 全量取 | 节点详情频繁切换时只能整包拉取（大任务会重） |

### 7.3 已知缺失能力清单（建议写入一期"不做"边界）

| 缺失 | 影响页面 |
| --- | --- |
| 全文/任务搜索 | 任务列表搜索框只能本地过滤 |
| 文件写入/删除/重命名 | 文件树只能看，不能改 |
| Artifact 应用到工作区 | 审查通过后无后续动作 |
| 导出（Diff / Artifact / 报告） | 无"复制/下载"能力 |
| 二进制/图片取流 | 图片 Artifact 只能显示 `uri` |
| 批量审批 / 批量操作 | 一次只能处理一个挂起 |
| 任务标签/分组/收藏 | 列表只能按状态筛 |
| 通知订阅过滤 | 全量事件都推到前端，需自行丢弃 |
| 请求取消 | 长操作无法中止 |
| 会话多窗口隔离 | 单 Core 单会话，多窗口会争用同一状态 |

---

## 8. 附录：83 个方法全量索引与接入状态

> 本表按 `docs/RPC_API.md`（方法来源）+ `apps/desktop/src`（实际调用点）对照生成；改动代码后需重新核对。
> `model.apiKey.set` / `model.apiKey.delete` 标 Main 专用：渲染层经 `window.agentApi.setModelApiKey` / `deleteModelApiKey` 间接使用，不直调 RPC。

| 分组 | 方法 | 实现 | 前端接入 |
| --- | --- | --- | --- |
| Auth | `auth.authenticate` | ✅ | Main 专用 |
| Auth | `auth.logout` | ✅ | ❌ |
| Auth | `auth.status` | ✅ | ❌ |
| Runtime | `runtime.logs.list` | ✅ | ✅ |
| Runtime | `runtime.ping` | ✅ | ✅ |
| Runtime | `runtime.shutdown` | ✅ | ❌ |
| Runtime | `runtime.status` | ✅ | ✅ |
| Thread | `thread.create` | ✅ | ✅ |
| Thread | `thread.get` | ✅ | ✅ |
| Thread | `thread.interrupt` | ✅ | ✅ |
| Thread | `thread.list` | ✅ | ✅ |
| Thread | `thread.send` | ✅ | ✅ |
| Task | `task.cancel` | ✅ | ✅ |
| Task | `task.create` | ✅ | ❌ |
| Task | `task.delete` | ✅ | ✅ |
| Task | `task.events.replay` | ✅ | ❌ |
| Task | `task.get` | ✅ | ✅ |
| Task | `task.injectContext` | ✅ | ❌ |
| Task | `task.list` | ✅ | ✅ |
| Task | `task.pause` | ✅ | ❌ |
| Task | `task.rename` | ✅ | ✅ |
| Task | `task.resume` | ✅ | ❌ |
| Task | `task.retry` | ✅ | ❌ |
| Task | `task.start` | ✅ | ✅ |
| Step | `step.fork` | ✅ | ✅ |
| Step | `step.state.get` | ✅ | ✅ |
| Step | `step.tree.get` | ✅ | ❌ |
| Breakpoint | `breakpoint.list` | ✅ | ❌ |
| Breakpoint | `breakpoint.set` | ✅ | ✅ |
| Permission | `permission.config.get` | ✅ | ✅ |
| Permission | `permission.config.update` | ✅ | ✅ |
| Permission | `permission.pending.list` | ✅ | ❌ |
| Approval | `approval.file.decide` | ✅ | ✅ |
| Approval | `approval.file.list` | ✅ | ✅ |
| Approval | `approval.file.request` | ✅ | ✅ |
| Artifact | `artifact.comment.create` | ✅ | ✅ |
| Artifact | `artifact.comment.delete` | ✅ | ✅ |
| Artifact | `artifact.comment.reply` | ✅ | ✅ |
| Artifact | `artifact.comment.update` | ✅ | ✅ |
| Artifact | `artifact.get` | ✅ | ✅ |
| Artifact | `artifact.list` | ✅ | ❌ |
| Artifact | `artifact.review.decide` | ✅ | ✅ |
| Artifact | `artifact.review.submit` | ✅ | ✅ |
| Model | `model.apiKey.delete` | ✅ | Main 专用 |
| Model | `model.apiKey.set` | ✅ | Main 专用 |
| Model | `model.apiKey.status` | ✅ | ✅ |
| Model | `model.config.get` | ✅ | ✅ |
| Model | `model.config.update` | ✅ | ✅ |
| Model | `model.invocations.list` | ✅ | ✅ |
| Model | `model.testConnection` | ✅ | ✅ |
| Model | `model.usage.summary` | ✅ | ✅ |
| Provider | `provider.list` | ✅ | ✅ |
| Plugin | `plugin.benchmark` | ✅ | ❌ |
| Plugin | `plugin.capabilities.list` | ✅ | ❌ |
| Plugin | `plugin.codegen` | ✅ | ❌ |
| Plugin | `plugin.completion` | ✅ | ❌ |
| Plugin | `plugin.configure` | ✅ | ❌ |
| Plugin | `plugin.enable` | ✅ | ✅ |
| Plugin | `plugin.inspect` | ✅ | ❌ |
| Plugin | `plugin.invoke` | ✅ | ❌ |
| Plugin | `plugin.list` | ✅ | ✅ |
| Plugin | `plugin.load` | ✅ | ❌ |
| Plugin | `plugin.loadBundle` | ✅ | ❌ |
| Plugin | `plugin.metrics` | ✅ | ✅ |
| Plugin | `plugin.orchestrate` | ✅ | ❌ |
| Plugin | `plugin.reload` | ✅ | ❌ |
| Plugin | `plugin.unload` | ✅ | ❌ |
| Mcp | `mcp.calls.list` | ✅ | ✅ |
| Mcp | `mcp.server.connect` | ✅ | ✅ |
| Mcp | `mcp.server.disconnect` | ✅ | ✅ |
| Mcp | `mcp.server.list` | ✅ | ✅ |
| Mcp | `mcp.server.remove` | ✅ | ✅ |
| Mcp | `mcp.server.upsert` | ✅ | ✅ |
| Mcp | `mcp.tool.call` | ✅ | ✅ |
| Mcp | `mcp.tool.list` | ✅ | ❌ |
| Arena | `arena.run` | ✅ | ✅ |
| Arena | `arena.runs.list` | ✅ | ✅ |
| Arena | `arena.status` | ✅ | ✅ |
| Events | `events.replay` | ✅ | ❌ |
| Workspace | `workspace.info` | ✅ | ❌ |
| Workspace | `workspace.readFile` | ✅ | ❌ |
| Workspace | `workspace.tree` | ✅ | ❌ |
| Rpc | `rpc.resume_node` | ✅ | ✅ |

**统计**：83 个方法全部已实现；渲染进程接入 50 个，Main 专用 3 个，其余 30 个未接入（清单与优先级见 `docs/UNCONNECTED_API_BACKLOG.md`）。
**未接入高价值 Top 5（建议一期补齐）**：`events.replay`（断线重建）、`task.retry`（失败恢复）、`permission.pending.list`（全局待审批中心）、`step.tree.get`（完整分支画布）、`workspace.tree` + `workspace.readFile`（文件浏览）。
