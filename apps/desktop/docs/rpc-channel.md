# RPC 通道层规范（P0）

适用范围：`renderer → preload → Electron Main → CoreBridge → Core 子进程` 这条调用链。
协议版本不变（`0.1.0`），本次只改通道内部契约，Core 的 66 个方法与 6 个通知均未改动。

## 1. 数据流

```
renderer  src/lib/rpc.ts  request(method, params)
   │  期望 RpcEnvelope，失败时抛 AgentRpcError
   ▼
preload   window.agentApi.request  → ipcRenderer.invoke('agent:rpc-request')
   ▼
Main      electron/main.ts  ipcMain.handle
   │  统一返回 RpcEnvelope，绝不向 IPC 抛错
   ▼
Bridge    electron/core-bridge.ts  requestAny → vscode-jsonrpc
   │  方法级超时；1013 时重认证并只重试一次
   ▼
Core      packages/core  JSON-RPC 服务端（LSP Content-Length 帧）
```

关键点：Electron IPC 只能安全透传 `Error.message`，`code` / `data.reason` 会在边界丢失。
因此错误必须在 Main 侧转换成信封，再由渲染层解包。

## 2. 信封格式

定义在 `apps/desktop/shared/rpc-envelope.ts`。

```ts
type RpcEnvelope<T> =
  | { ok: true; result: T }
  | { ok: false; error: RpcEnvelopeError }

interface RpcEnvelopeError {
  code: number        // JSON-RPC 错误码：-32602 / 1001..1013 / 2001 / 3001..3005
  message: string     // 原始错误文本，不做本地化
  reason: string | null  // Core data.reason；通道自身错误用 request_timeout / core_not_ready / channel_error
  data: JsonValue | null // Core data.detail
}
```

渲染层唯一入口是 `src/lib/rpc.ts` 的 `request()`：

- 成功：直接返回 `result`，调用方代码与改造前一致。
- 失败：抛出 `AgentRpcError`，暴露 `code`、`reason`、`data`、`guidance`、`isTimeout`、`displayMessage`。

`AgentRpcError.guidance` 来自错误码映射表，包含 `title` / `hint` / `retryable`，
未知错误码回退到 `UNKNOWN_ERROR_GUIDANCE`，不会阻断渲染。

## 3. 超时白名单

默认 15s，仅下列方法放宽。新增方法不登记即沿用默认值。

| 方法 | 超时 | 原因 |
| --- | --- | --- |
| `model.testConnection` | 65s | 真实 HTTP 探测，UI 侧建议 60s |
| `plugin.benchmark` | 120s | 按轮次执行，可能持续数十秒 |
| `plugin.codegen` | 90s | 可能拉起外部 CLI |
| `task.create` / `task.start` / `task.retry` | 30s | 真实 Reasoner 冷启动与规划耗时 |

超时只代表“前端没等到结果”，Core 可能仍在执行。
**非幂等操作**（`task.create`、`resume_node`、`approval.file.decide`、`artifact.review.*`、`task.cancel`）
超时后重试前必须先查询去重，否则可能产生重复任务或重复提交。

## 4. 错误码映射

`describeRpcError(code)` 覆盖以下分组，完整表见 `shared/rpc-envelope.ts`：

| 错误码 | 结论 | 是否可重试 |
| --- | --- | --- |
| `1009` invalidState | 当前状态不允许该操作 | 否 |
| `1011` revisionConflict | 配置已被修改，需重新拉取 | 是 |
| `1012` coreNotReady | 内核未就绪 | 是 |
| `1013` unauthorized | 会话失效 | 是 |
| `-32602` invalidParams | 参数不合法（含 `unknown_line_ids` 等 reason） | 否 |
| `-32601` methodNotFound | 前端与内核版本不一致 | 否 |
| `2001` engineError | 内核执行失败 | 是 |
| `3001`–`3005` | 插件相关失败 | 视具体码 |

## 5. 新增 RPC 方法时的检查清单

1. 在 `packages/protocol` 补方法与类型（先版本化，再实现）。
2. Core 侧 `ROUTE_MANIFEST` 与 handler 同步登记，错误统一用 `CoreRpcError`，并携带 `data.reason`。
3. 若耗时可能超过 15s，在 `REQUEST_TIMEOUT_OVERRIDES` 登记。
4. 渲染层只用 `request()`，不要直接调用 `window.agentApi.request`。
5. 补一条通道测试：成功路径 + 至少一个业务错误码路径。

## 6. 运维与排障

| 现象 | 判断 | 处理 |
| --- | --- | --- |
| 提示“内核未就绪” | Core 子进程未 ready 或已退出 | 看顶栏内核状态，必要时重启内核 |
| 提示“会话已失效” | `1013`，桥接已尝试重认证一次仍失败 | 重新认证；持续失败查 auth token |
| 提示“内核内部错误”且文案含 `timed out` | 通道超时，任务可能仍在跑 | 先刷新任务状态，不要立即重试非幂等操作 |
| 大量 `-32602` | 前端字段与协议不一致 | 对照协议类型检查必填键与 `null` 语义 |

内核日志：`runtime.logs.list` / `runtime.log` 通知（内存上限 500 条，`core.ready` 后重新拉取）。
Main 侧错误统一走 `toEnvelopeError`，不会再把 `ResponseError` 直接抛到 IPC。

## 7. 兼容性

- 协议版本、RPC 方法集、通知集：未变。
- 渲染层对外行为：`request()` 仍是 async 返回结果，仅异常类型更具体；
  未捕获的 `AgentRpcError` 仍是 `Error` 子类，旧代码的 `instanceof Error` 分支继续可用。
- 未纳入本次范围：`setModelApiKey` / `deleteModelApiKey` / `getModelApiKeyStatus` 仍沿用抛错语义（V1 遗留）。
