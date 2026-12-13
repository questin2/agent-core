# Core JSON-RPC API

> 本文件由 `pnpm docs` 自动生成，请勿手工修改。协议类型唯一真实源位于 [packages/protocol/src/index.ts](../packages/protocol/src/index.ts)。

- 协议版本：`0.4.0`
- 传输：stdin/stdout，LSP 风格 `Content-Length` 帧
- 编码：UTF-8 JSON，JSON-RPC 2.0
- 日志：Core 的日志只写 stderr，stdout 仅用于协议数据

## 认证流程

1. Core 启动后发送 `core.ready` 通知，携带 `CoreHandshake`。
2. Electron Main 从 `app.getPath('userData')/core-auth-token` 读取本地 Bearer Token，并通过 `AGENT_CORE_AUTH_TOKEN` 注入 Core。
3. Main 调用 `auth.authenticate`，参数为 `{ "token": "<token>" }`。成功后当前 stdio 会话才可调用其余受保护方法。
4. renderer 永远不接触令牌；所有请求都经 Electron Main 转发。

## 统一报文格式

请求：

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "task.create",
  "params": {
    "title": null,
    "prompt": "修改 greet 函数",
    "workspace_root": "G:\\work\\demo",
    "context": null,
    "permission_policy": "ask",
    "mock": null,
    "auto_start": true
  }
}
```

成功响应：

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "result": {
    "task": {
      "task_id": "task_abc",
      "status": "planning"
    }
  }
}
```

失败响应：

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "error": {
    "code": -32602,
    "message": "Invalid params for task.get",
    "data": {
      "reason": "validation_failed",
      "detail": {
        "issues": [
          {
            "code": "invalid_type",
            "path": [
              "task_id"
            ],
            "message": "Invalid input: expected string, received undefined"
          }
        ]
      }
    }
  }
}
```

## 错误码总表

| Code | Name | Description |
|---:|---|---|
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| 1001 | `taskNotFound` | 指定 task_id 不存在。 |
| 1002 | `stepNotFound` | 指定 step_id 不存在。 |
| 1003 | `nodeNotFound` | 指定 node_id 不存在。 |
| 1004 | `artifactNotFound` | 指定 artifact_id 不存在。 |
| 1005 | `revisionNotFound` | 指定 revision_id 不存在。 |
| 1006 | `commentNotFound` | 指定 comment_id 不存在。 |
| 1008 | `pauseNotFound` | 指定 pause_id 不存在或已恢复。 |
| 1009 | `invalidState` | 当前任务或节点状态不允许该操作。 |
| 1010 | `forkNotAllowed` | 当前 Step 不允许分叉。 |
| 1011 | `revisionConflict` | 模型路由配置 revision 冲突，需要重新获取最新配置。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |
| 2001 | `engineError` | 内核执行失败，详见 data.detail。 |
| 3001 | `pluginNotFound` | 指定 plugin_id 或能力不存在。 |
| 3002 | `pluginLoadFailed` | 插件模块解析、清单校验或 apply 执行失败。 |
| 3004 | `pluginInvocationFailed` | 插件能力执行失败，详见 data.detail。 |
| 3005 | `pluginConflict` | plugin_id 已被占用，需使用 plugin.reload。 |
| 4001 | `mcpServerNotFound` | 指定 server_id 未注册。 |
| 4002 | `mcpServerUnavailable` | MCP Server 未连接或子进程已退出，需先 connect。 |
| 4003 | `mcpHandshakeFailed` | initialize / tools/list 阶段失败，见快照 last_error 与 stderr_tail。 |
| 5001 | `arenaDisabled` | Arena 不可用：没有启用路由或所选路由缺少凭据。 |
| 5003 | `arenaNoContestant` | 未提供任何参赛路由。 |

标准 JSON-RPC 错误码还包括 `-32700` Parse error、`-32600` Invalid Request、`-32601` Method not found、`-32603` Internal error。

## 方法索引

- **Auth**
  - [`auth.authenticate`](#authauthenticate) — 本地 Bearer Token 认证
  - [`auth.status`](#authstatus) — 查询当前会话认证状态
  - [`auth.logout`](#authlogout) — 注销当前 Core 会话
- **Runtime**
  - [`runtime.ping`](#runtimeping) — Core 存活探测
  - [`runtime.status`](#runtimestatus) — 查询 Core 运行时状态
  - [`runtime.shutdown`](#runtimeshutdown) — 优雅关闭 Core
  - [`runtime.logs.list`](#runtimelogslist) — 查询运行时日志
  - [`events.replay`](#eventsreplay) — 跨任务事件补发（断线重连）
- **Task**
  - [`task.create`](#taskcreate) — 创建任务/会话
  - [`task.start`](#taskstart) — 启动已排队任务
  - [`task.list`](#tasklist) — 分页查询任务列表
  - [`task.get`](#taskget) — 获取任务完整详情
  - [`task.rename`](#taskrename) — 重命名任务
  - [`task.cancel`](#taskcancel) — 取消任务
  - [`task.pause`](#taskpause) — 暂停任务
  - [`task.resume`](#taskresume) — 继续已暂停的任务
  - [`task.retry`](#taskretry) — 重跑任务
  - [`task.delete`](#taskdelete) — 删除任务
  - [`task.injectContext`](#taskinjectcontext) — 向当前 Step 注入上下文
  - [`task.events.replay`](#taskeventsreplay) — 回放拓扑事件
- **Workspace**
  - [`workspace.info`](#workspaceinfo) — 工作区信息
  - [`workspace.tree`](#workspacetree) — 读取文件树
  - [`workspace.readFile`](#workspacereadfile) — 读取工作区文件
- **Step**
  - [`step.tree.get`](#steptreeget) — 获取 Step 树
  - [`step.state.get`](#stepstateget) — 预览历史 Step 状态
  - [`step.fork`](#stepfork) — 从历史 Step 分叉
  - [`rpc.resume_node`](#rpcresumenode) — 恢复暂停节点
  - [`breakpoint.set`](#breakpointset) — 设置或取消断点
  - [`breakpoint.list`](#breakpointlist) — 列出任务断点
- **Permission**
  - [`permission.config.get`](#permissionconfigget) — 获取权限策略
  - [`permission.config.update`](#permissionconfigupdate) — 更新权限策略
  - [`permission.pending.list`](#permissionpendinglist) — 查询待审批与审批历史
  - [`approval.file.request`](#approvalfilerequest) — 发起文件级审批单
  - [`approval.file.list`](#approvalfilelist) — 查询文件级审批单
  - [`approval.file.decide`](#approvalfiledecide) — 批准或拒绝文件级审批单
- **Artifact**
  - [`artifact.list`](#artifactlist) — 列出 Artifacts
  - [`artifact.get`](#artifactget) — 获取 Artifact 与评论
  - [`artifact.comment.create`](#artifactcommentcreate) — 创建行级评论
  - [`artifact.comment.reply`](#artifactcommentreply) — 回复评论
  - [`artifact.comment.update`](#artifactcommentupdate) — 更新或解决评论
  - [`artifact.comment.delete`](#artifactcommentdelete) — 删除评论
  - [`artifact.review.submit`](#artifactreviewsubmit) — 打包评论并发起修订
  - [`artifact.review.decide`](#artifactreviewdecide) — 批准或拒绝 Artifact
- **Model**
  - [`model.config.get`](#modelconfigget) — 获取多模型路由配置
  - [`model.config.update`](#modelconfigupdate) — 更新多模型路由配置
  - [`model.invocations.list`](#modelinvocationslist) — 查询模型调用记录
  - [`model.usage.summary`](#modelusagesummary) — 聚合模型用量与费用
  - [`model.testConnection`](#modeltestconnection) — 测试模型连通性
  - [`model.apiKey.set`](#modelapikeyset) — 写入模型 API Key
  - [`model.apiKey.delete`](#modelapikeydelete) — 移除模型 API Key
  - [`model.apiKey.status`](#modelapikeystatus) — 查询模型 API Key 状态
- **Plugin**
  - [`plugin.list`](#pluginlist) — 列出已注册插件
  - [`plugin.inspect`](#plugininspect) — 检查单个插件
  - [`plugin.load`](#pluginload) — 加载插件模块或 dsh 组合包
  - [`plugin.loadBundle`](#pluginloadbundle) — 加载 dsh 组合包
  - [`plugin.unload`](#pluginunload) — 卸载插件
  - [`plugin.reload`](#pluginreload) — 重新加载插件
  - [`plugin.enable`](#pluginenable) — 启用或停用插件
  - [`plugin.configure`](#pluginconfigure) — 更新插件配置
  - [`plugin.capabilities.list`](#plugincapabilitieslist) — 列出插件能力
  - [`plugin.invoke`](#plugininvoke) — 自然语言触发插件能力
  - [`plugin.orchestrate`](#pluginorchestrate) — 跨插件智能编排
  - [`plugin.codegen`](#plugincodegen) — 生成插件代码
  - [`plugin.completion`](#plugincompletion) — 插件能力补全
  - [`plugin.metrics`](#pluginmetrics) — 插件运行时指标
  - [`plugin.benchmark`](#pluginbenchmark) — 运行插件性能基准
- **Thread**
  - [`thread.list`](#threadlist) — 列出会话线程
  - [`thread.create`](#threadcreate) — 创建会话线程
  - [`thread.get`](#threadget) — 读取线程时间线
  - [`thread.send`](#threadsend) — 发送消息并启动新一轮
  - [`thread.interrupt`](#threadinterrupt) — 中断当前轮次
- **Provider**
  - [`provider.list`](#providerlist) — 读取 Provider 节点池状态
- **MCP**
  - [`mcp.server.list`](#mcpserverlist) — MCP Server 快照列表
  - [`mcp.server.upsert`](#mcpserverupsert) — 新增或覆盖 MCP Server 配置
  - [`mcp.server.remove`](#mcpserverremove) — 删除 MCP Server
  - [`mcp.server.connect`](#mcpserverconnect) — 建立 MCP stdio 连接
  - [`mcp.server.disconnect`](#mcpserverdisconnect) — 断开 MCP 连接
  - [`mcp.tool.list`](#mcptoollist) — 列出 MCP 工具
  - [`mcp.tool.call`](#mcptoolcall) — 调用 MCP 工具
  - [`mcp.calls.list`](#mcpcallslist) — MCP 调用审计
- **Arena**
  - [`arena.status`](#arenastatus) — Arena 就绪状态
  - [`arena.run`](#arenarun) — 并行运行 Arena 对比
  - [`arena.runs.list`](#arenarunslist) — Arena 历史运行

## Auth

### `auth.authenticate`

**本地 Bearer Token 认证**

- 认证：公开方法
- 结果类型：`AuthAuthenticateResult`

校验 Electron Main 注入的本地令牌，成功后当前 stdio 会话才可调用其余受保护方法。renderer 永远不会接触该令牌。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "token": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "token"
  ],
  "additionalProperties": false
}
```

#### 响应

认证成功。session_id 用于审计，expires_at 为 null 表示进程生命周期内有效。

```json
{
  "authenticated": true,
  "session_id": "a1b2c3d4e5f6",
  "expires_at": null
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |

### `auth.status`

**查询当前会话认证状态**

- 认证：公开方法
- 结果类型：`AuthSessionInfo`

公开方法，用于诊断当前 stdio 会话是否已认证。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {}
}
```

#### 响应

当前认证状态与会话过期时间。

```json
{
  "authenticated": true,
  "session_id": "a1b2c3d4e5f6",
  "expires_at": null
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |

### `auth.logout`

**注销当前 Core 会话**

- 认证：公开方法
- 结果类型：`AuthSessionInfo`

立即清除当前 stdio 会话的认证状态，之后受保护方法返回 1013。重复调用幂等，不会终止 Core 进程。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {}
}
```

#### 响应

注销后的会话状态，authenticated 恒为 false。

```json
{
  "authenticated": false,
  "session_id": null,
  "expires_at": null
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |

## Runtime

### `runtime.ping`

**Core 存活探测**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`PingResult`

返回 Core 版本、协议版本与当前时间。需先完成认证。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {}
}
```

#### 响应

pong 固定为 true。

```json
{
  "pong": true,
  "now": "2026-01-01T00:00:00.000Z",
  "protocol_version": "0.2.0",
  "core_version": "0.1.0",
  "engine": "mock"
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |

### `runtime.status`

**查询 Core 运行时状态**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`RuntimeStatus`

返回 ready/busy、活跃任务、队列数量与最近错误。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {}
}
```

#### 响应

Core 运行时聚合状态。

```json
{
  "state": "ready",
  "engine": "mock",
  "protocol_version": "0.2.0",
  "core_version": "0.1.0",
  "uptime_ms": 1200,
  "active_task_ids": [],
  "queued_tasks": 0,
  "last_error": null
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |

### `runtime.shutdown`

**优雅关闭 Core**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`{ accepted: true }`

返回 accepted 后关闭 JSON-RPC 连接、持久化层与进程。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "force": {
      "type": "boolean"
    }
  },
  "required": [
    "force"
  ],
  "additionalProperties": false
}
```

#### 响应

Core 已接受关闭请求。

```json
{
  "accepted": true
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |

### `runtime.logs.list`

**查询运行时日志**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`{ logs: RuntimeLogEntry[] }`

返回本会话最近的内存日志（最多 500 条），支持按级别过滤；新日志通过 runtime.log 通知实时推送。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "limit": {
      "anyOf": [
        {
          "type": "integer",
          "exclusiveMinimum": 0,
          "maximum": 500
        },
        {
          "type": "null"
        }
      ]
    },
    "level": {
      "anyOf": [
        {
          "type": "string",
          "enum": [
            "debug",
            "info",
            "warn",
            "error"
          ]
        },
        {
          "type": "null"
        }
      ]
    }
  },
  "required": [
    "limit",
    "level"
  ],
  "additionalProperties": false
}
```

#### 响应

按时间升序返回的日志条目。

```json
{
  "logs": [
    {
      "log_id": "log_1",
      "level": "info",
      "scope": "task",
      "message": "Task created",
      "timestamp": "2026-01-01T00:00:00.000Z",
      "data": {
        "task_id": "task_abc"
      }
    }
  ]
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |

### `events.replay`

**跨任务事件补发（断线重连）**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`EventsReplayResult`

按上次收到的 event_id 增量拉取所有任务（或指定任务）的拓扑事件，用于前端刷新、Core 重启后的状态重建。anchor_found=false 表示锚点已被裁剪，客户端应整页刷新。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "after_event_id": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1
        },
        {
          "type": "null"
        }
      ]
    },
    "task_id": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1
        },
        {
          "type": "null"
        }
      ]
    },
    "limit": {
      "anyOf": [
        {
          "type": "integer",
          "exclusiveMinimum": 0,
          "maximum": 2000
        },
        {
          "type": "null"
        }
      ]
    }
  },
  "required": [
    "after_event_id",
    "task_id",
    "limit"
  ],
  "additionalProperties": false
}
```

#### 响应

按时间升序返回的事件批次与下一页游标。

```json
{
  "events": [],
  "latest_event_id": "evt_123",
  "has_more": false,
  "anchor_found": true
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |

## Task

### `task.create`

**创建任务/会话**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`TaskDetail`

创建 Task 聚合根并可选自动启动 Mock 执行流。执行流会依次产生 plan、sub_agent、tool、review 节点。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "title": {
      "type": [
        "string",
        "null"
      ]
    },
    "prompt": {
      "type": "string",
      "minLength": 1
    },
    "workspace_root": {
      "type": "string",
      "minLength": 1
    },
    "context": {
      "anyOf": [
        {
          "type": "array",
          "items": {
            "type": "object",
            "properties": {
              "context_id": {
                "type": "string",
                "minLength": 1
              },
              "source": {
                "type": "string",
                "enum": [
                  "clipboard",
                  "screenshot",
                  "selection",
                  "file",
                  "terminal",
                  "browser",
                  "global_input",
                  "manual"
                ]
              },
              "label": {
                "type": "string"
              },
              "mime_type": {
                "type": "string"
              },
              "created_at": {
                "type": "string",
                "minLength": 1
              },
              "content": {
                "oneOf": [
                  {
                    "type": "object",
                    "properties": {
                      "type": {
                        "type": "string",
                        "const": "text"
                      },
                      "text": {
                        "type": "string"
                      }
                    },
                    "required": [
                      "type",
                      "text"
                    ]
                  },
                  {
                    "type": "object",
                    "properties": {
                      "type": {
                        "type": "string",
                        "const": "image"
                      },
                      "mime_type": {
                        "type": "string"
                      },
                      "data_uri": {
                        "type": [
                          "string",
                          "null"
                        ]
                      },
                      "file_path": {
                        "type": [
                          "string",
                          "null"
                        ]
                      },
                      "width": {
                        "anyOf": [
                          {
                            "type": "integer",
                            "minimum": -9007199254740991,
                            "maximum": 9007199254740991
                          },
                          {
                            "type": "null"
                          }
                        ]
                      },
                      "height": {
                        "anyOf": [
                          {
                            "type": "integer",
                            "minimum": -9007199254740991,
                            "maximum": 9007199254740991
                          },
                          {
                            "type": "null"
                          }
                        ]
                      }
                    },
                    "required": [
                      "type",
                      "mime_type",
                      "data_uri",
                      "file_path",
                      "width",
                      "height"
                    ]
                  },
                  {
                    "type": "object",
                    "properties": {
                      "type": {
                        "type": "string",
                        "const": "file_ref"
                      },
                      "file_path": {
                        "type": "string"
                      },
                      "start_line": {
                        "anyOf": [
                          {
                            "type": "integer",
                            "minimum": -9007199254740991,
                            "maximum": 9007199254740991
                          },
                          {
                            "type": "null"
                          }
                        ]
                      },
                      "end_line": {
                        "anyOf": [
                          {
                            "type": "integer",
                            "minimum": -9007199254740991,
                            "maximum": 9007199254740991
                          },
                          {
                            "type": "null"
                          }
                        ]
                      },
                      "content_hash": {
                        "type": [
                          "string",
                          "null"
                        ]
                      }
                    },
                    "required": [
                      "type",
                      "file_path",
                      "start_line",
                      "end_line",
                      "content_hash"
                    ]
                  },
                  {
                    "type": "object",
                    "properties": {
                      "type": {
                        "type": "string",
                        "const": "selection"
                      },
                      "file_path": {
                        "type": "string"
                      },
                      "start_line": {
                        "type": "integer",
                        "minimum": -9007199254740991,
                        "maximum": 9007199254740991
                      },
                      "end_line": {
                        "type": "integer",
                        "minimum": -9007199254740991,
                        "maximum": 9007199254740991
                      },
                      "text": {
                        "type": "string"
                      },
                      "language": {
                        "type": [
                          "string",
                          "null"
                        ]
                      }
                    },
                    "required": [
                      "type",
                      "file_path",
                      "start_line",
                      "end_line",
                      "text",
                      "language"
                    ]
                  },
                  {
                    "type": "object",
                    "properties": {
                      "type": {
                        "type": "string",
                        "const": "terminal"
                      },
                      "command": {
                        "type": [
                          "string",
                          "null"
                        ]
                      },
                      "output": {
                        "type": "string"
                      },
                      "exit_code": {
                        "anyOf": [
                          {
                            "type": "integer",
                            "minimum": -9007199254740991,
                            "maximum": 9007199254740991
                          },
                          {
                            "type": "null"
                          }
                        ]
                      }
                    },
                    "required": [
                      "type",
                      "command",
                      "output",
                      "exit_code"
                    ]
                  }
                ]
              },
              "metadata": {
                "type": "object",
                "properties": {
                  "size_bytes": {
                    "anyOf": [
                      {
                        "type": "integer",
                        "minimum": -9007199254740991,
                        "maximum": 9007199254740991
                      },
                      {
                        "type": "null"
                      }
                    ]
                  },
                  "truncated": {
                    "type": "boolean"
                  },
                  "origin_app": {
                    "type": [
                      "string",
                      "null"
                    ]
                  },
                  "cursor": {
                    "anyOf": [
                      {
                        "type": "object",
                        "properties": {
                          "file_path": {
                            "type": "string"
                          },
                          "line": {
                            "type": "integer",
                            "minimum": -9007199254740991,
                            "maximum": 9007199254740991
                          },
                          "column": {
                            "type": "integer",
                            "minimum": -9007199254740991,
                            "maximum": 9007199254740991
                          }
                        },
                        "required": [
                          "file_path",
                          "line",
                          "column"
                        ]
                      },
                      {
                        "type": "null"
                      }
                    ]
                  },
                  "extra": {
                    "anyOf": [
                      {
                        "type": "object",
                        "propertyNames": {
                          "type": "string"
                        },
                        "additionalProperties": {
                          "$ref": "#/$defs/__schema0"
                        }
                      },
                      {
                        "type": "null"
                      }
                    ]
                  }
                },
                "required": [
                  "size_bytes",
                  "truncated",
                  "origin_app",
                  "cursor",
                  "extra"
                ]
              }
            },
            "required": [
              "context_id",
              "source",
              "label",
              "mime_type",
              "created_at",
              "content",
              "metadata"
            ]
          }
        },
        {
          "type": "null"
        }
      ]
    },
    "permission_policy": {
      "anyOf": [
        {
          "type": "string",
          "enum": [
            "readonly",
            "ask",
            "auto_safe"
          ]
        },
        {
          "type": "null"
        }
      ]
    },
    "mock": {
      "anyOf": [
        {
          "type": "object",
          "properties": {
            "seed": {
              "anyOf": [
                {
                  "type": "integer",
                  "minimum": -9007199254740991,
                  "maximum": 9007199254740991
                },
                {
                  "type": "null"
                }
              ]
            },
            "step_delay_ms": {
              "type": "integer",
              "minimum": 0,
              "maximum": 60000
            },
            "approval_mode": {
              "type": "string",
              "enum": [
                "ask_all_writes",
                "ask_first_write",
                "never_ask"
              ]
            },
            "failure_rate": {
              "type": "number",
              "minimum": 0,
              "maximum": 1
            },
            "parallel_branch_count": {
              "type": "integer",
              "minimum": 2,
              "maximum": 8
            }
          }
        },
        {
          "type": "null"
        }
      ]
    },
    "auto_start": {
      "type": "boolean"
    }
  },
  "required": [
    "title",
    "prompt",
    "workspace_root",
    "context",
    "permission_policy",
    "mock",
    "auto_start"
  ],
  "additionalProperties": false,
  "$defs": {
    "__schema0": {
      "anyOf": [
        {
          "type": "string"
        },
        {
          "type": "number"
        },
        {
          "type": "boolean"
        },
        {
          "type": "null"
        },
        {
          "type": "array",
          "items": {
            "$ref": "#/$defs/__schema0"
          }
        },
        {
          "type": "object",
          "propertyNames": {
            "type": "string"
          },
          "additionalProperties": {
            "$ref": "#/$defs/__schema0"
          }
        }
      ]
    }
  }
}
```

#### 响应

新任务的完整聚合快照。

```json
{
  "task": {
    "task_id": "task_abc",
    "title": "修改 greet 函数",
    "status": "running",
    "workspace_root": "G:\\work\\demo",
    "permission_policy": "ask",
    "created_at": "2026-01-01T00:00:00.000Z",
    "updated_at": "2026-01-01T00:00:01.000Z",
    "active_branch_id": "branch_main",
    "active_step_id": "step_plan",
    "branch_count": 1,
    "active_model": {
      "provider_id": "mock",
      "provider_name": "Mock Provider",
      "model_id": "mock-reasoner",
      "model_name": "Mock Reasoner",
      "role": "code"
    },
    "engine": "mock",
    "badges": {
      "pending_approvals": 0,
      "open_review_comments": 0,
      "running_nodes": 1,
      "failed_nodes": 0,
      "artifact_count": 0
    }
  },
  "step_tree": {
    "task_id": "task_abc",
    "root_step_id": "step_root",
    "steps": {},
    "branches": {},
    "active_branch_id": "branch_main",
    "active_step_id": "step_plan",
    "active_step_ids_by_branch": {
      "branch_main": "step_plan"
    },
    "updated_at": "2026-01-01T00:00:01.000Z"
  },
  "topology": {
    "task_id": "task_abc",
    "branch_id": "branch_main",
    "nodes": [],
    "edges": [],
    "latest_sequence": 12,
    "captured_at": "2026-01-01T00:00:01.000Z"
  },
  "artifacts": [],
  "pending_permissions": [],
  "breakpoints": [],
  "model_router_revision": 1
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |

### `task.start`

**启动已排队任务**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`TaskSummary`

仅允许 queued 状态的任务启动；从根 Step 的用户消息恢复 prompt，进入 planning 并异步执行 Mock 流程。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "task_id": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "task_id"
  ],
  "additionalProperties": false
}
```

#### 响应

启动后的任务摘要，状态为 planning。

```json
{
  "task_id": "task_abc",
  "title": "修改 greet 函数",
  "status": "planning",
  "workspace_root": "G:\\work\\demo",
  "permission_policy": "ask",
  "created_at": "2026-01-01T00:00:00.000Z",
  "updated_at": "2026-01-01T00:00:01.000Z",
  "active_branch_id": "branch_main",
  "active_step_id": "step_plan",
  "branch_count": 1,
  "active_model": {
    "provider_id": "mock",
    "provider_name": "Mock Provider",
    "model_id": "mock-reasoner",
    "model_name": "Mock Reasoner",
    "role": "code"
  },
  "engine": "mock",
  "badges": {
    "pending_approvals": 0,
    "open_review_comments": 0,
    "running_nodes": 1,
    "failed_nodes": 0,
    "artifact_count": 0
  }
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 1001 | `taskNotFound` | 指定 task_id 不存在。 |
| 1009 | `invalidState` | 当前任务或节点状态不允许该操作。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `task.list`

**分页查询任务列表**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`ListTasksResult`

按 workspace、状态过滤，按 updated_at 倒序返回。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "workspace_root": {
      "type": [
        "string",
        "null"
      ]
    },
    "status": {
      "anyOf": [
        {
          "type": "array",
          "items": {
            "type": "string",
            "enum": [
              "queued",
              "planning",
              "running",
              "paused",
              "waiting_approval",
              "completed",
              "failed",
              "cancelled"
            ]
          }
        },
        {
          "type": "null"
        }
      ]
    },
    "limit": {
      "anyOf": [
        {
          "type": "integer",
          "exclusiveMinimum": 0,
          "maximum": 200
        },
        {
          "type": "null"
        }
      ]
    },
    "cursor": {
      "type": [
        "string",
        "null"
      ]
    }
  },
  "required": [
    "workspace_root",
    "status",
    "limit",
    "cursor"
  ],
  "additionalProperties": false
}
```

#### 响应

任务摘要列表与下一页游标。

```json
{
  "tasks": [
    {
      "task_id": "task_abc",
      "title": "修改 greet 函数",
      "status": "running",
      "workspace_root": "G:\\work\\demo",
      "permission_policy": "ask",
      "created_at": "2026-01-01T00:00:00.000Z",
      "updated_at": "2026-01-01T00:00:01.000Z",
      "active_branch_id": "branch_main",
      "active_step_id": "step_plan",
      "branch_count": 1,
      "active_model": {
        "provider_id": "mock",
        "provider_name": "Mock Provider",
        "model_id": "mock-reasoner",
        "model_name": "Mock Reasoner",
        "role": "code"
      },
      "engine": "mock",
      "badges": {
        "pending_approvals": 0,
        "open_review_comments": 0,
        "running_nodes": 1,
        "failed_nodes": 0,
        "artifact_count": 0
      }
    }
  ],
  "next_cursor": null
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |

### `task.get`

**获取任务完整详情**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`TaskDetail`

返回 TaskSummary、StepTree、TopologySnapshot、Artifacts、待审批与断点。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "task_id": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "task_id"
  ],
  "additionalProperties": false
}
```

#### 响应

任务完整聚合快照。

```json
{
  "task": {
    "task_id": "task_abc",
    "title": "修改 greet 函数",
    "status": "running",
    "workspace_root": "G:\\work\\demo",
    "permission_policy": "ask",
    "created_at": "2026-01-01T00:00:00.000Z",
    "updated_at": "2026-01-01T00:00:01.000Z",
    "active_branch_id": "branch_main",
    "active_step_id": "step_plan",
    "branch_count": 1,
    "active_model": {
      "provider_id": "mock",
      "provider_name": "Mock Provider",
      "model_id": "mock-reasoner",
      "model_name": "Mock Reasoner",
      "role": "code"
    },
    "engine": "mock",
    "badges": {
      "pending_approvals": 0,
      "open_review_comments": 0,
      "running_nodes": 1,
      "failed_nodes": 0,
      "artifact_count": 0
    }
  },
  "step_tree": {
    "task_id": "task_abc",
    "root_step_id": "step_root",
    "steps": {},
    "branches": {},
    "active_branch_id": "branch_main",
    "active_step_id": "step_plan",
    "active_step_ids_by_branch": {
      "branch_main": "step_plan"
    },
    "updated_at": "2026-01-01T00:00:01.000Z"
  },
  "topology": {
    "task_id": "task_abc",
    "branch_id": "branch_main",
    "nodes": [],
    "edges": [],
    "latest_sequence": 12,
    "captured_at": "2026-01-01T00:00:01.000Z"
  },
  "artifacts": [],
  "pending_permissions": [],
  "breakpoints": [],
  "model_router_revision": 1
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 1001 | `taskNotFound` | 指定 task_id 不存在。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `task.rename`

**重命名任务**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`TaskSummary`

更新任务标题并持久化。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "task_id": {
      "type": "string",
      "minLength": 1
    },
    "title": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "task_id",
    "title"
  ],
  "additionalProperties": false
}
```

#### 响应

更新后的任务摘要。

```json
{
  "task_id": "task_abc",
  "title": "修改 greet 函数",
  "status": "running",
  "workspace_root": "G:\\work\\demo",
  "permission_policy": "ask",
  "created_at": "2026-01-01T00:00:00.000Z",
  "updated_at": "2026-01-01T00:00:01.000Z",
  "active_branch_id": "branch_main",
  "active_step_id": "step_plan",
  "branch_count": 1,
  "active_model": {
    "provider_id": "mock",
    "provider_name": "Mock Provider",
    "model_id": "mock-reasoner",
    "model_name": "Mock Reasoner",
    "role": "code"
  },
  "engine": "mock",
  "badges": {
    "pending_approvals": 0,
    "open_review_comments": 0,
    "running_nodes": 1,
    "failed_nodes": 0,
    "artifact_count": 0
  }
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 1001 | `taskNotFound` | 指定 task_id 不存在。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `task.cancel`

**取消任务**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`TaskSummary`

取消所有定时器、挂起节点与待审批权限，任务状态置为 cancelled。已完成、失败或已取消的任务不允许再次取消。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "task_id": {
      "type": "string",
      "minLength": 1
    },
    "reason": {
      "type": [
        "string",
        "null"
      ]
    }
  },
  "required": [
    "task_id",
    "reason"
  ],
  "additionalProperties": false
}
```

#### 响应

取消后的任务摘要。

```json
{
  "task_id": "task_abc",
  "title": "修改 greet 函数",
  "status": "cancelled",
  "workspace_root": "G:\\work\\demo",
  "permission_policy": "ask",
  "created_at": "2026-01-01T00:00:00.000Z",
  "updated_at": "2026-01-01T00:00:01.000Z",
  "active_branch_id": "branch_main",
  "active_step_id": "step_plan",
  "branch_count": 1,
  "active_model": {
    "provider_id": "mock",
    "provider_name": "Mock Provider",
    "model_id": "mock-reasoner",
    "model_name": "Mock Reasoner",
    "role": "code"
  },
  "engine": "mock",
  "badges": {
    "pending_approvals": 0,
    "open_review_comments": 0,
    "running_nodes": 1,
    "failed_nodes": 0,
    "artifact_count": 0
  }
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 1001 | `taskNotFound` | 指定 task_id 不存在。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `task.pause`

**暂停任务**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`TaskSummary`

当前节点执行到下一个检查点后挂起，状态置为 paused；挂起期间不产生新事件，需调用 task.resume 继续。对已结束任务返回 invalidState。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "task_id": {
      "type": "string",
      "minLength": 1
    },
    "reason": {
      "type": [
        "string",
        "null"
      ]
    }
  },
  "required": [
    "task_id",
    "reason"
  ],
  "additionalProperties": false
}
```

#### 响应

暂停后的任务摘要，status 为 paused。

```json
{
  "task_id": "task_abc",
  "title": "修改 greet 函数",
  "status": "paused",
  "workspace_root": "G:\\work\\demo",
  "permission_policy": "ask",
  "created_at": "2026-01-01T00:00:00.000Z",
  "updated_at": "2026-01-01T00:00:01.000Z",
  "active_branch_id": "branch_main",
  "active_step_id": "step_plan",
  "branch_count": 1,
  "active_model": {
    "provider_id": "mock",
    "provider_name": "Mock Provider",
    "model_id": "mock-reasoner",
    "model_name": "Mock Reasoner",
    "role": "code"
  },
  "engine": "mock",
  "badges": {
    "pending_approvals": 0,
    "open_review_comments": 0,
    "running_nodes": 1,
    "failed_nodes": 0,
    "artifact_count": 0
  }
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 1001 | `taskNotFound` | 指定 task_id 不存在。 |
| 1009 | `invalidState` | 当前任务或节点状态不允许该操作。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `task.resume`

**继续已暂停的任务**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`TaskSummary`

清除暂停标记并恢复到暂停前的状态（planning / running / waiting_approval），流程从挂起点继续。对未暂停任务返回 invalidState。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "task_id": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "task_id"
  ],
  "additionalProperties": false
}
```

#### 响应

继续后的任务摘要。

```json
{
  "task_id": "task_abc",
  "title": "修改 greet 函数",
  "status": "running",
  "workspace_root": "G:\\work\\demo",
  "permission_policy": "ask",
  "created_at": "2026-01-01T00:00:00.000Z",
  "updated_at": "2026-01-01T00:00:01.000Z",
  "active_branch_id": "branch_main",
  "active_step_id": "step_plan",
  "branch_count": 1,
  "active_model": {
    "provider_id": "mock",
    "provider_name": "Mock Provider",
    "model_id": "mock-reasoner",
    "model_name": "Mock Reasoner",
    "role": "code"
  },
  "engine": "mock",
  "badges": {
    "pending_approvals": 0,
    "open_review_comments": 0,
    "running_nodes": 1,
    "failed_nodes": 0,
    "artifact_count": 0
  }
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 1001 | `taskNotFound` | 指定 task_id 不存在。 |
| 1009 | `invalidState` | 当前任务或节点状态不允许该操作。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `task.retry`

**重跑任务**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`TaskSummary`

仅允许 completed / failed / cancelled 的任务重跑。不传 from_step_id 时在当前分支追加新一轮执行；传 from_step_id 时等价于从该 Step 分叉重跑（新建 branch）。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "task_id": {
      "type": "string",
      "minLength": 1
    },
    "from_step_id": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1
        },
        {
          "type": "null"
        }
      ]
    },
    "prompt": {
      "type": [
        "string",
        "null"
      ]
    }
  },
  "required": [
    "task_id",
    "from_step_id",
    "prompt"
  ],
  "additionalProperties": false
}
```

#### 响应

重跑启动后的任务摘要。

```json
{
  "task_id": "task_abc",
  "title": "修改 greet 函数",
  "status": "planning",
  "workspace_root": "G:\\work\\demo",
  "permission_policy": "ask",
  "created_at": "2026-01-01T00:00:00.000Z",
  "updated_at": "2026-01-01T00:00:01.000Z",
  "active_branch_id": "branch_main",
  "active_step_id": "step_plan",
  "branch_count": 1,
  "active_model": {
    "provider_id": "mock",
    "provider_name": "Mock Provider",
    "model_id": "mock-reasoner",
    "model_name": "Mock Reasoner",
    "role": "code"
  },
  "engine": "mock",
  "badges": {
    "pending_approvals": 0,
    "open_review_comments": 0,
    "running_nodes": 1,
    "failed_nodes": 0,
    "artifact_count": 0
  }
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 1001 | `taskNotFound` | 指定 task_id 不存在。 |
| 1002 | `stepNotFound` | 指定 step_id 不存在。 |
| 1009 | `invalidState` | 当前任务或节点状态不允许该操作。 |
| 1010 | `forkNotAllowed` | 当前 Step 不允许分叉。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `task.delete`

**删除任务**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`{ deleted: true }`

取消任务并从 SQLite 中级联删除所有子实体。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "task_id": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "task_id"
  ],
  "additionalProperties": false
}
```

#### 响应

删除完成。

```json
{
  "deleted": true
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 1001 | `taskNotFound` | 指定 task_id 不存在。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `task.injectContext`

**向当前 Step 注入上下文**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`InjectContextResult`

把剪贴板、截图、选区等统一 ContextPayload 注入指定或当前活跃 Step。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "task_id": {
      "type": "string",
      "minLength": 1
    },
    "step_id": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1
        },
        {
          "type": "null"
        }
      ]
    },
    "contexts": {
      "minItems": 1,
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "context_id": {
            "type": "string",
            "minLength": 1
          },
          "source": {
            "type": "string",
            "enum": [
              "clipboard",
              "screenshot",
              "selection",
              "file",
              "terminal",
              "browser",
              "global_input",
              "manual"
            ]
          },
          "label": {
            "type": "string"
          },
          "mime_type": {
            "type": "string"
          },
          "created_at": {
            "type": "string",
            "minLength": 1
          },
          "content": {
            "oneOf": [
              {
                "type": "object",
                "properties": {
                  "type": {
                    "type": "string",
                    "const": "text"
                  },
                  "text": {
                    "type": "string"
                  }
                },
                "required": [
                  "type",
                  "text"
                ]
              },
              {
                "type": "object",
                "properties": {
                  "type": {
                    "type": "string",
                    "const": "image"
                  },
                  "mime_type": {
                    "type": "string"
                  },
                  "data_uri": {
                    "type": [
                      "string",
                      "null"
                    ]
                  },
                  "file_path": {
                    "type": [
                      "string",
                      "null"
                    ]
                  },
                  "width": {
                    "anyOf": [
                      {
                        "type": "integer",
                        "minimum": -9007199254740991,
                        "maximum": 9007199254740991
                      },
                      {
                        "type": "null"
                      }
                    ]
                  },
                  "height": {
                    "anyOf": [
                      {
                        "type": "integer",
                        "minimum": -9007199254740991,
                        "maximum": 9007199254740991
                      },
                      {
                        "type": "null"
                      }
                    ]
                  }
                },
                "required": [
                  "type",
                  "mime_type",
                  "data_uri",
                  "file_path",
                  "width",
                  "height"
                ]
              },
              {
                "type": "object",
                "properties": {
                  "type": {
                    "type": "string",
                    "const": "file_ref"
                  },
                  "file_path": {
                    "type": "string"
                  },
                  "start_line": {
                    "anyOf": [
                      {
                        "type": "integer",
                        "minimum": -9007199254740991,
                        "maximum": 9007199254740991
                      },
                      {
                        "type": "null"
                      }
                    ]
                  },
                  "end_line": {
                    "anyOf": [
                      {
                        "type": "integer",
                        "minimum": -9007199254740991,
                        "maximum": 9007199254740991
                      },
                      {
                        "type": "null"
                      }
                    ]
                  },
                  "content_hash": {
                    "type": [
                      "string",
                      "null"
                    ]
                  }
                },
                "required": [
                  "type",
                  "file_path",
                  "start_line",
                  "end_line",
                  "content_hash"
                ]
              },
              {
                "type": "object",
                "properties": {
                  "type": {
                    "type": "string",
                    "const": "selection"
                  },
                  "file_path": {
                    "type": "string"
                  },
                  "start_line": {
                    "type": "integer",
                    "minimum": -9007199254740991,
                    "maximum": 9007199254740991
                  },
                  "end_line": {
                    "type": "integer",
                    "minimum": -9007199254740991,
                    "maximum": 9007199254740991
                  },
                  "text": {
                    "type": "string"
                  },
                  "language": {
                    "type": [
                      "string",
                      "null"
                    ]
                  }
                },
                "required": [
                  "type",
                  "file_path",
                  "start_line",
                  "end_line",
                  "text",
                  "language"
                ]
              },
              {
                "type": "object",
                "properties": {
                  "type": {
                    "type": "string",
                    "const": "terminal"
                  },
                  "command": {
                    "type": [
                      "string",
                      "null"
                    ]
                  },
                  "output": {
                    "type": "string"
                  },
                  "exit_code": {
                    "anyOf": [
                      {
                        "type": "integer",
                        "minimum": -9007199254740991,
                        "maximum": 9007199254740991
                      },
                      {
                        "type": "null"
                      }
                    ]
                  }
                },
                "required": [
                  "type",
                  "command",
                  "output",
                  "exit_code"
                ]
              }
            ]
          },
          "metadata": {
            "type": "object",
            "properties": {
              "size_bytes": {
                "anyOf": [
                  {
                    "type": "integer",
                    "minimum": -9007199254740991,
                    "maximum": 9007199254740991
                  },
                  {
                    "type": "null"
                  }
                ]
              },
              "truncated": {
                "type": "boolean"
              },
              "origin_app": {
                "type": [
                  "string",
                  "null"
                ]
              },
              "cursor": {
                "anyOf": [
                  {
                    "type": "object",
                    "properties": {
                      "file_path": {
                        "type": "string"
                      },
                      "line": {
                        "type": "integer",
                        "minimum": -9007199254740991,
                        "maximum": 9007199254740991
                      },
                      "column": {
                        "type": "integer",
                        "minimum": -9007199254740991,
                        "maximum": 9007199254740991
                      }
                    },
                    "required": [
                      "file_path",
                      "line",
                      "column"
                    ]
                  },
                  {
                    "type": "null"
                  }
                ]
              },
              "extra": {
                "anyOf": [
                  {
                    "type": "object",
                    "propertyNames": {
                      "type": "string"
                    },
                    "additionalProperties": {
                      "$ref": "#/$defs/__schema0"
                    }
                  },
                  {
                    "type": "null"
                  }
                ]
              }
            },
            "required": [
              "size_bytes",
              "truncated",
              "origin_app",
              "cursor",
              "extra"
            ]
          }
        },
        "required": [
          "context_id",
          "source",
          "label",
          "mime_type",
          "created_at",
          "content",
          "metadata"
        ]
      }
    }
  },
  "required": [
    "task_id",
    "step_id",
    "contexts"
  ],
  "additionalProperties": false,
  "$defs": {
    "__schema0": {
      "anyOf": [
        {
          "type": "string"
        },
        {
          "type": "number"
        },
        {
          "type": "boolean"
        },
        {
          "type": "null"
        },
        {
          "type": "array",
          "items": {
            "$ref": "#/$defs/__schema0"
          }
        },
        {
          "type": "object",
          "propertyNames": {
            "type": "string"
          },
          "additionalProperties": {
            "$ref": "#/$defs/__schema0"
          }
        }
      ]
    }
  }
}
```

#### 响应

注入目标 Step 与成功注入的 context_id 列表。

```json
{
  "task_id": "task_abc",
  "step_id": "step_plan",
  "created_step": false,
  "injected_context_ids": [
    "ctx_1"
  ]
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 1001 | `taskNotFound` | 指定 task_id 不存在。 |
| 1002 | `stepNotFound` | 指定 step_id 不存在。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `task.events.replay`

**回放拓扑事件**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`TaskEventsReplayResult`

返回 sequence 大于 since_sequence 的事件，用于 Core 重启或 renderer 重连后的状态重建。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "task_id": {
      "type": "string",
      "minLength": 1
    },
    "since_sequence": {
      "type": "integer",
      "minimum": 0,
      "maximum": 9007199254740991
    },
    "limit": {
      "anyOf": [
        {
          "type": "integer",
          "exclusiveMinimum": 0,
          "maximum": 5000
        },
        {
          "type": "null"
        }
      ]
    }
  },
  "required": [
    "task_id",
    "since_sequence",
    "limit"
  ],
  "additionalProperties": false
}
```

#### 响应

事件批次、最新 sequence 与是否被 limit 截断。

```json
{
  "events": [],
  "latest_sequence": 12,
  "truncated": false
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 1001 | `taskNotFound` | 指定 task_id 不存在。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

## Workspace

### `workspace.info`

**工作区信息**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`WorkspaceInfo`

返回当前 Core 绑定的工作区根目录、是否存在、是否 git 仓库与当前分支，供前端展示项目上下文。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {}
}
```

#### 响应

工作区根目录元信息。

```json
{
  "root": "G:\\work\\demo",
  "name": "demo",
  "exists": true,
  "is_git_repo": true,
  "git_branch": "main",
  "captured_at": "2026-01-01T00:00:00.000Z"
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |

### `workspace.tree`

**读取文件树**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`WorkspaceTreeResult`

按深度与数量上限返回工作区文件树。路径被限制在工作区根目录内；node_modules、.git、dist 等默认标记为 ignored 且不展开。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "path": {
      "type": [
        "string",
        "null"
      ]
    },
    "depth": {
      "anyOf": [
        {
          "type": "integer",
          "minimum": 1,
          "maximum": 6
        },
        {
          "type": "null"
        }
      ]
    },
    "limit": {
      "anyOf": [
        {
          "type": "integer",
          "exclusiveMinimum": 0,
          "maximum": 5000
        },
        {
          "type": "null"
        }
      ]
    },
    "include_files": {
      "type": "boolean"
    }
  },
  "required": [
    "path",
    "depth",
    "limit",
    "include_files"
  ],
  "additionalProperties": false
}
```

#### 响应

文件树条目、是否被截断与实际扫描数量。

```json
{
  "root": "G:\\work\\demo",
  "entries": [
    {
      "path": "src",
      "name": "src",
      "kind": "directory",
      "depth": 1,
      "size": null,
      "child_count": 3,
      "ignored": false
    },
    {
      "path": "src/app.ts",
      "name": "app.ts",
      "kind": "file",
      "depth": 2,
      "size": 1024,
      "child_count": null,
      "ignored": false
    }
  ],
  "truncated": false,
  "scanned": 4
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |
| 2001 | `engineError` | 内核执行失败，详见 data.detail。 |

### `workspace.readFile`

**读取工作区文件**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`WorkspaceFileResult`

读取工作区内单个文件内容，默认上限 512KB，超过则 truncated=true。二进制文件返回 encoding=binary 且 content=null。路径越界返回 invalidParams。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "path": {
      "type": "string",
      "minLength": 1
    },
    "max_bytes": {
      "anyOf": [
        {
          "type": "integer",
          "exclusiveMinimum": 0,
          "maximum": 4000000
        },
        {
          "type": "null"
        }
      ]
    }
  },
  "required": [
    "path",
    "max_bytes"
  ],
  "additionalProperties": false
}
```

#### 响应

文件内容、编码判定与语言提示。

```json
{
  "root": "G:\\work\\demo",
  "path": "src/app.ts",
  "size": 128,
  "encoding": "utf8",
  "language": "typescript",
  "content": "export function greet(name: string) {\\n  return `hi ${name}`\\n}\\n",
  "truncated": false,
  "modified_at": "2026-01-01T00:00:00.000Z"
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |
| 2001 | `engineError` | 内核执行失败，详见 data.detail。 |

## Step

### `step.tree.get`

**获取 Step 树**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`StepTree`

返回任务的全部 Step、Branch 与各分支活跃 Step。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "task_id": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "task_id"
  ],
  "additionalProperties": false
}
```

#### 响应

不可变 Step 树。

```json
{
  "task_id": "task_abc",
  "root_step_id": "step_root",
  "steps": {},
  "branches": {},
  "active_branch_id": "branch_main",
  "active_step_id": "step_plan",
  "active_step_ids_by_branch": {
    "branch_main": "step_plan"
  },
  "updated_at": "2026-01-01T00:00:01.000Z"
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 1001 | `taskNotFound` | 指定 task_id 不存在。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `step.state.get`

**预览历史 Step 状态**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`StepStatePreview`

返回指定 Step 的消息、快照、当时的拓扑与 Artifacts，用于时间机器回溯。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "task_id": {
      "type": "string",
      "minLength": 1
    },
    "step_id": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "task_id",
    "step_id"
  ],
  "additionalProperties": false
}
```

#### 响应

历史 Step 的只读状态。

```json
{
  "task_id": "task_abc",
  "step_id": "step_tool",
  "branch_id": "branch_main",
  "step": {},
  "snapshot": null,
  "topology": {
    "nodes": [],
    "edges": [],
    "latest_sequence": 8
  },
  "artifacts": [],
  "pending_approval": null,
  "is_historical": true,
  "can_fork": true
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 1001 | `taskNotFound` | 指定 task_id 不存在。 |
| 1002 | `stepNotFound` | 指定 step_id 不存在。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `step.fork`

**从历史 Step 分叉**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`ForkStepResult`

从指定 Step 创建新分支并重新执行；parallel 模式会创建 2-8 个并行分支。历史 Step 不被改写。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "task_id": {
      "type": "string",
      "minLength": 1
    },
    "from_step_id": {
      "type": "string",
      "minLength": 1
    },
    "mode": {
      "type": "string",
      "enum": [
        "retry",
        "branch",
        "parallel"
      ]
    },
    "branch_name": {
      "type": [
        "string",
        "null"
      ]
    },
    "parallel_branch_count": {
      "anyOf": [
        {
          "type": "integer",
          "minimum": 2,
          "maximum": 8
        },
        {
          "type": "null"
        }
      ]
    },
    "override_prompt": {
      "type": [
        "string",
        "null"
      ]
    },
    "override_context": {
      "anyOf": [
        {
          "type": "array",
          "items": {
            "type": "object",
            "properties": {
              "context_id": {
                "type": "string",
                "minLength": 1
              },
              "source": {
                "type": "string",
                "enum": [
                  "clipboard",
                  "screenshot",
                  "selection",
                  "file",
                  "terminal",
                  "browser",
                  "global_input",
                  "manual"
                ]
              },
              "label": {
                "type": "string"
              },
              "mime_type": {
                "type": "string"
              },
              "created_at": {
                "type": "string",
                "minLength": 1
              },
              "content": {
                "oneOf": [
                  {
                    "type": "object",
                    "properties": {
                      "type": {
                        "type": "string",
                        "const": "text"
                      },
                      "text": {
                        "type": "string"
                      }
                    },
                    "required": [
                      "type",
                      "text"
                    ]
                  },
                  {
                    "type": "object",
                    "properties": {
                      "type": {
                        "type": "string",
                        "const": "image"
                      },
                      "mime_type": {
                        "type": "string"
                      },
                      "data_uri": {
                        "type": [
                          "string",
                          "null"
                        ]
                      },
                      "file_path": {
                        "type": [
                          "string",
                          "null"
                        ]
                      },
                      "width": {
                        "anyOf": [
                          {
                            "type": "integer",
                            "minimum": -9007199254740991,
                            "maximum": 9007199254740991
                          },
                          {
                            "type": "null"
                          }
                        ]
                      },
                      "height": {
                        "anyOf": [
                          {
                            "type": "integer",
                            "minimum": -9007199254740991,
                            "maximum": 9007199254740991
                          },
                          {
                            "type": "null"
                          }
                        ]
                      }
                    },
                    "required": [
                      "type",
                      "mime_type",
                      "data_uri",
                      "file_path",
                      "width",
                      "height"
                    ]
                  },
                  {
                    "type": "object",
                    "properties": {
                      "type": {
                        "type": "string",
                        "const": "file_ref"
                      },
                      "file_path": {
                        "type": "string"
                      },
                      "start_line": {
                        "anyOf": [
                          {
                            "type": "integer",
                            "minimum": -9007199254740991,
                            "maximum": 9007199254740991
                          },
                          {
                            "type": "null"
                          }
                        ]
                      },
                      "end_line": {
                        "anyOf": [
                          {
                            "type": "integer",
                            "minimum": -9007199254740991,
                            "maximum": 9007199254740991
                          },
                          {
                            "type": "null"
                          }
                        ]
                      },
                      "content_hash": {
                        "type": [
                          "string",
                          "null"
                        ]
                      }
                    },
                    "required": [
                      "type",
                      "file_path",
                      "start_line",
                      "end_line",
                      "content_hash"
                    ]
                  },
                  {
                    "type": "object",
                    "properties": {
                      "type": {
                        "type": "string",
                        "const": "selection"
                      },
                      "file_path": {
                        "type": "string"
                      },
                      "start_line": {
                        "type": "integer",
                        "minimum": -9007199254740991,
                        "maximum": 9007199254740991
                      },
                      "end_line": {
                        "type": "integer",
                        "minimum": -9007199254740991,
                        "maximum": 9007199254740991
                      },
                      "text": {
                        "type": "string"
                      },
                      "language": {
                        "type": [
                          "string",
                          "null"
                        ]
                      }
                    },
                    "required": [
                      "type",
                      "file_path",
                      "start_line",
                      "end_line",
                      "text",
                      "language"
                    ]
                  },
                  {
                    "type": "object",
                    "properties": {
                      "type": {
                        "type": "string",
                        "const": "terminal"
                      },
                      "command": {
                        "type": [
                          "string",
                          "null"
                        ]
                      },
                      "output": {
                        "type": "string"
                      },
                      "exit_code": {
                        "anyOf": [
                          {
                            "type": "integer",
                            "minimum": -9007199254740991,
                            "maximum": 9007199254740991
                          },
                          {
                            "type": "null"
                          }
                        ]
                      }
                    },
                    "required": [
                      "type",
                      "command",
                      "output",
                      "exit_code"
                    ]
                  }
                ]
              },
              "metadata": {
                "type": "object",
                "properties": {
                  "size_bytes": {
                    "anyOf": [
                      {
                        "type": "integer",
                        "minimum": -9007199254740991,
                        "maximum": 9007199254740991
                      },
                      {
                        "type": "null"
                      }
                    ]
                  },
                  "truncated": {
                    "type": "boolean"
                  },
                  "origin_app": {
                    "type": [
                      "string",
                      "null"
                    ]
                  },
                  "cursor": {
                    "anyOf": [
                      {
                        "type": "object",
                        "properties": {
                          "file_path": {
                            "type": "string"
                          },
                          "line": {
                            "type": "integer",
                            "minimum": -9007199254740991,
                            "maximum": 9007199254740991
                          },
                          "column": {
                            "type": "integer",
                            "minimum": -9007199254740991,
                            "maximum": 9007199254740991
                          }
                        },
                        "required": [
                          "file_path",
                          "line",
                          "column"
                        ]
                      },
                      {
                        "type": "null"
                      }
                    ]
                  },
                  "extra": {
                    "anyOf": [
                      {
                        "type": "object",
                        "propertyNames": {
                          "type": "string"
                        },
                        "additionalProperties": {
                          "$ref": "#/$defs/__schema0"
                        }
                      },
                      {
                        "type": "null"
                      }
                    ]
                  }
                },
                "required": [
                  "size_bytes",
                  "truncated",
                  "origin_app",
                  "cursor",
                  "extra"
                ]
              }
            },
            "required": [
              "context_id",
              "source",
              "label",
              "mime_type",
              "created_at",
              "content",
              "metadata"
            ]
          }
        },
        {
          "type": "null"
        }
      ]
    },
    "override_model_route_id": {
      "type": [
        "string",
        "null"
      ]
    },
    "note": {
      "type": [
        "string",
        "null"
      ]
    }
  },
  "required": [
    "task_id",
    "from_step_id",
    "mode",
    "branch_name",
    "parallel_branch_count",
    "override_prompt",
    "override_context",
    "override_model_route_id",
    "note"
  ],
  "additionalProperties": false,
  "$defs": {
    "__schema0": {
      "anyOf": [
        {
          "type": "string"
        },
        {
          "type": "number"
        },
        {
          "type": "boolean"
        },
        {
          "type": "null"
        },
        {
          "type": "array",
          "items": {
            "$ref": "#/$defs/__schema0"
          }
        },
        {
          "type": "object",
          "propertyNames": {
            "type": "string"
          },
          "additionalProperties": {
            "$ref": "#/$defs/__schema0"
          }
        }
      ]
    }
  }
}
```

#### 响应

新分支、新 Step 与当前活跃分支。

```json
{
  "task_id": "task_abc",
  "source_step_id": "step_tool",
  "branches": [],
  "new_step_ids": [
    "step_fork"
  ],
  "active_branch_id": "branch_fork",
  "active_step_id": "step_fork"
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 1001 | `taskNotFound` | 指定 task_id 不存在。 |
| 1002 | `stepNotFound` | 指定 step_id 不存在。 |
| 1010 | `forkNotAllowed` | 当前 Step 不允许分叉。 |
| 1009 | `invalidState` | 当前任务或节点状态不允许该操作。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `rpc.resume_node`

**恢复暂停节点**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`ResumeNodeResult`

批准、拒绝、修改参数后继续，或对断点直接 continue。批准文件写入后 MockEngine 会继续执行并生成 Diff Artifact。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "task_id": {
      "type": "string",
      "minLength": 1
    },
    "node_id": {
      "type": "string",
      "minLength": 1
    },
    "pause_id": {
      "type": "string",
      "minLength": 1
    },
    "action": {
      "oneOf": [
        {
          "type": "object",
          "properties": {
            "type": {
              "type": "string",
              "const": "approve"
            },
            "remember": {
              "anyOf": [
                {
                  "type": "string",
                  "enum": [
                    "once",
                    "session",
                    "always"
                  ]
                },
                {
                  "type": "null"
                }
              ]
            }
          },
          "required": [
            "type",
            "remember"
          ]
        },
        {
          "type": "object",
          "properties": {
            "type": {
              "type": "string",
              "const": "reject"
            },
            "reason": {
              "type": [
                "string",
                "null"
              ]
            }
          },
          "required": [
            "type",
            "reason"
          ]
        },
        {
          "type": "object",
          "properties": {
            "type": {
              "type": "string",
              "const": "modify"
            },
            "modified_params": {
              "anyOf": [
                {
                  "type": "object",
                  "propertyNames": {
                    "type": "string"
                  },
                  "additionalProperties": {
                    "$ref": "#/$defs/__schema0"
                  }
                },
                {
                  "type": "null"
                }
              ]
            },
            "modified_prompt": {
              "type": [
                "string",
                "null"
              ]
            },
            "reason": {
              "type": [
                "string",
                "null"
              ]
            }
          },
          "required": [
            "type",
            "modified_params",
            "modified_prompt",
            "reason"
          ]
        },
        {
          "type": "object",
          "properties": {
            "type": {
              "type": "string",
              "const": "continue"
            }
          },
          "required": [
            "type"
          ]
        }
      ]
    }
  },
  "required": [
    "task_id",
    "node_id",
    "pause_id",
    "action"
  ],
  "additionalProperties": false,
  "$defs": {
    "__schema0": {
      "anyOf": [
        {
          "type": "string"
        },
        {
          "type": "number"
        },
        {
          "type": "boolean"
        },
        {
          "type": "null"
        },
        {
          "type": "array",
          "items": {
            "$ref": "#/$defs/__schema0"
          }
        },
        {
          "type": "object",
          "propertyNames": {
            "type": "string"
          },
          "additionalProperties": {
            "$ref": "#/$defs/__schema0"
          }
        }
      ]
    }
  }
}
```

#### 响应

恢复是否被接受，以及恢复后的节点状态。

```json
{
  "accepted": true,
  "node": {
    "node_id": "node_tool",
    "status": "running"
  },
  "queued_step_id": null
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 1001 | `taskNotFound` | 指定 task_id 不存在。 |
| 1003 | `nodeNotFound` | 指定 node_id 不存在。 |
| 1008 | `pauseNotFound` | 指定 pause_id 不存在或已恢复。 |
| 1009 | `invalidState` | 当前任务或节点状态不允许该操作。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `breakpoint.set`

**设置或取消断点**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`{ breakpoint: BreakpointConfig | null }`

按 node、node_type 或 step 维度设置断点；enabled=false 时移除匹配断点。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "task_id": {
      "type": "string",
      "minLength": 1
    },
    "target": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "enum": [
            "node",
            "node_type",
            "step"
          ]
        },
        "node_id": {
          "anyOf": [
            {
              "type": "string",
              "minLength": 1
            },
            {
              "type": "null"
            }
          ]
        },
        "node_type": {
          "anyOf": [
            {
              "type": "string",
              "enum": [
                "plan",
                "agent",
                "sub_agent",
                "tool",
                "hook",
                "review"
              ]
            },
            {
              "type": "null"
            }
          ]
        },
        "step_id": {
          "anyOf": [
            {
              "type": "string",
              "minLength": 1
            },
            {
              "type": "null"
            }
          ]
        }
      },
      "required": [
        "type",
        "node_id",
        "node_type",
        "step_id"
      ]
    },
    "enabled": {
      "type": "boolean"
    },
    "note": {
      "type": [
        "string",
        "null"
      ]
    }
  },
  "required": [
    "task_id",
    "target",
    "enabled",
    "note"
  ],
  "additionalProperties": false
}
```

#### 响应

新建/已存在的断点；取消时为 null。

```json
{
  "breakpoint": {
    "breakpoint_id": "breakpoint_1",
    "task_id": "task_abc",
    "enabled": true,
    "target": {
      "type": "node_type",
      "node_id": null,
      "node_type": "tool",
      "step_id": null
    },
    "note": null,
    "created_at": "2026-01-01T00:00:00.000Z"
  }
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 1001 | `taskNotFound` | 指定 task_id 不存在。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `breakpoint.list`

**列出任务断点**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`{ breakpoints: BreakpointConfig[] }`

返回任务当前启用的全部断点配置。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "task_id": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "task_id"
  ],
  "additionalProperties": false
}
```

#### 响应

断点列表。

```json
{
  "breakpoints": []
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 1001 | `taskNotFound` | 指定 task_id 不存在。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

## Permission

### `permission.config.get`

**获取权限策略**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`PermissionConfig`

返回全局 PermissionConfig；task_id 仅用于存在性校验。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "task_id": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1
        },
        {
          "type": "null"
        }
      ]
    }
  },
  "required": [
    "task_id"
  ],
  "additionalProperties": false
}
```

#### 响应

权限策略、规则与 allowlist。

```json
{
  "default_policy": "ask",
  "rules": [],
  "allowlist": {
    "commands": [
      "git status"
    ],
    "paths": [],
    "hosts": []
  },
  "workspace_root": "G:\\work\\demo"
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 1001 | `taskNotFound` | 指定 task_id 不存在。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `permission.config.update`

**更新权限策略**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`PermissionConfig`

替换全局 PermissionConfig 并持久化到 SQLite。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "task_id": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1
        },
        {
          "type": "null"
        }
      ]
    },
    "config": {
      "type": "object",
      "properties": {
        "default_policy": {
          "type": "string",
          "enum": [
            "readonly",
            "ask",
            "auto_safe"
          ]
        },
        "rules": {
          "type": "array",
          "items": {
            "type": "object",
            "properties": {
              "rule_id": {
                "type": "string",
                "minLength": 1
              },
              "description": {
                "type": [
                  "string",
                  "null"
                ]
              },
              "action_type": {
                "anyOf": [
                  {
                    "type": "string",
                    "enum": [
                      "file_read",
                      "file_write",
                      "file_delete",
                      "shell_exec",
                      "network_request",
                      "model_call",
                      "mcp_tool"
                    ]
                  },
                  {
                    "type": "string",
                    "const": "*"
                  }
                ]
              },
              "pattern": {
                "type": [
                  "string",
                  "null"
                ]
              },
              "decision": {
                "type": "string",
                "enum": [
                  "allow",
                  "ask",
                  "deny"
                ]
              },
              "risk_max": {
                "anyOf": [
                  {
                    "type": "string",
                    "enum": [
                      "safe",
                      "moderate",
                      "dangerous"
                    ]
                  },
                  {
                    "type": "null"
                  }
                ]
              },
              "enabled": {
                "type": "boolean"
              }
            },
            "required": [
              "rule_id",
              "description",
              "action_type",
              "pattern",
              "decision",
              "risk_max",
              "enabled"
            ]
          }
        },
        "allowlist": {
          "type": "object",
          "properties": {
            "commands": {
              "type": "array",
              "items": {
                "type": "string"
              }
            },
            "paths": {
              "type": "array",
              "items": {
                "type": "string"
              }
            },
            "hosts": {
              "type": "array",
              "items": {
                "type": "string"
              }
            }
          },
          "required": [
            "commands",
            "paths",
            "hosts"
          ]
        },
        "workspace_root": {
          "type": "string"
        },
        "auto_approve_rules": {
          "default": [],
          "type": "array",
          "items": {
            "type": "object",
            "properties": {
              "rule_id": {
                "type": "string",
                "minLength": 1
              },
              "description": {
                "type": [
                  "string",
                  "null"
                ]
              },
              "action_type": {
                "anyOf": [
                  {
                    "type": "string",
                    "enum": [
                      "file_read",
                      "file_write",
                      "file_delete",
                      "shell_exec",
                      "network_request",
                      "model_call",
                      "mcp_tool"
                    ]
                  },
                  {
                    "type": "string",
                    "const": "*"
                  }
                ]
              },
              "pattern": {
                "type": [
                  "string",
                  "null"
                ]
              },
              "risk_max": {
                "anyOf": [
                  {
                    "type": "string",
                    "enum": [
                      "safe",
                      "moderate",
                      "dangerous"
                    ]
                  },
                  {
                    "type": "null"
                  }
                ]
              },
              "enabled": {
                "type": "boolean"
              }
            },
            "required": [
              "rule_id",
              "description",
              "action_type",
              "pattern",
              "risk_max",
              "enabled"
            ]
          }
        },
        "exemptions": {
          "default": [],
          "type": "array",
          "items": {
            "type": "object",
            "properties": {
              "exemption_id": {
                "type": "string",
                "minLength": 1
              },
              "description": {
                "type": [
                  "string",
                  "null"
                ]
              },
              "actor": {
                "type": "string",
                "enum": [
                  "agent",
                  "user",
                  "system",
                  "*"
                ]
              },
              "action_type": {
                "anyOf": [
                  {
                    "type": "string",
                    "enum": [
                      "file_read",
                      "file_write",
                      "file_delete",
                      "shell_exec",
                      "network_request",
                      "model_call",
                      "mcp_tool"
                    ]
                  },
                  {
                    "type": "string",
                    "const": "*"
                  }
                ]
              },
              "path_patterns": {
                "type": "array",
                "items": {
                  "type": "string",
                  "minLength": 1
                }
              },
              "enabled": {
                "type": "boolean"
              }
            },
            "required": [
              "exemption_id",
              "description",
              "actor",
              "action_type",
              "path_patterns",
              "enabled"
            ]
          }
        }
      },
      "required": [
        "default_policy",
        "rules",
        "allowlist",
        "workspace_root"
      ]
    }
  },
  "required": [
    "task_id",
    "config"
  ],
  "additionalProperties": false
}
```

#### 响应

更新后的权限配置。

```json
{
  "default_policy": "auto_safe",
  "rules": [],
  "allowlist": {
    "commands": [],
    "paths": [],
    "hosts": []
  },
  "workspace_root": "G:\\work\\demo"
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 1001 | `taskNotFound` | 指定 task_id 不存在。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `permission.pending.list`

**查询待审批与审批历史**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`{ pending: PendingPermission[]; history: ApprovalRecord[] }`

task_id 为 null 时返回所有任务的待审批与历史记录。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "task_id": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1
        },
        {
          "type": "null"
        }
      ]
    }
  },
  "required": [
    "task_id"
  ],
  "additionalProperties": false
}
```

#### 响应

待审批请求与已决策历史。

```json
{
  "pending": [],
  "history": []
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 1001 | `taskNotFound` | 指定 task_id 不存在。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `approval.file.request`

**发起文件级审批单**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`FileApprovalRecord`

在文件详情页直接发起审批，可关联 Artifact/Revision，并自动带上该次 Diff 的增删统计。审批单不阻塞执行链，属于变更记录的审批管理。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "task_id": {
      "type": "string",
      "minLength": 1
    },
    "file_path": {
      "type": "string",
      "minLength": 1
    },
    "artifact_id": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1
        },
        {
          "type": "null"
        }
      ]
    },
    "revision_id": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1
        },
        {
          "type": "null"
        }
      ]
    },
    "action_type": {
      "anyOf": [
        {
          "type": "string",
          "enum": [
            "file_read",
            "file_write",
            "file_delete",
            "shell_exec",
            "network_request",
            "model_call",
            "mcp_tool"
          ]
        },
        {
          "type": "null"
        }
      ]
    },
    "risk": {
      "anyOf": [
        {
          "type": "string",
          "enum": [
            "safe",
            "moderate",
            "dangerous"
          ]
        },
        {
          "type": "null"
        }
      ]
    },
    "reason": {
      "type": "string",
      "minLength": 1,
      "maxLength": 2000
    }
  },
  "required": [
    "task_id",
    "file_path",
    "artifact_id",
    "revision_id",
    "action_type",
    "risk",
    "reason"
  ],
  "additionalProperties": false
}
```

#### 响应

创建后的审批单，status=pending。

```json
{
  "approval_id": "approval_1",
  "task_id": "task_abc",
  "file_path": "src/auth/session.ts",
  "artifact_id": "artifact_1",
  "revision_id": "revision_1",
  "diff_stats": {
    "additions": 2,
    "deletions": 1,
    "files_changed": 1
  },
  "action_type": "file_write",
  "risk": "moderate",
  "reason": "确认 TTL 改动的发布范围",
  "status": "pending",
  "requested_by": "user",
  "requested_at": "2026-01-01T00:00:00.000Z",
  "decided_at": null,
  "decided_by": null,
  "decision_note": null
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 1001 | `taskNotFound` | 指定 task_id 不存在。 |
| 1004 | `artifactNotFound` | 指定 artifact_id 不存在。 |
| 1005 | `revisionNotFound` | 指定 revision_id 不存在。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `approval.file.list`

**查询文件级审批单**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`{ approvals: FileApprovalRecord[] }`

按任务、文件路径与状态过滤，按发起时间倒序返回。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "task_id": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1
        },
        {
          "type": "null"
        }
      ]
    },
    "file_path": {
      "type": [
        "string",
        "null"
      ]
    },
    "status": {
      "anyOf": [
        {
          "type": "string",
          "enum": [
            "pending",
            "approved",
            "rejected",
            "cancelled"
          ]
        },
        {
          "type": "null"
        }
      ]
    },
    "limit": {
      "anyOf": [
        {
          "type": "integer",
          "exclusiveMinimum": 0,
          "maximum": 500
        },
        {
          "type": "null"
        }
      ]
    }
  },
  "required": [
    "task_id",
    "file_path",
    "status",
    "limit"
  ],
  "additionalProperties": false
}
```

#### 响应

审批单列表。

```json
{
  "approvals": []
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 1001 | `taskNotFound` | 指定 task_id 不存在。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `approval.file.decide`

**批准或拒绝文件级审批单**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`FileApprovalRecord`

仅 pending 状态可决策；重复决策返回 1009 invalidState。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "approval_id": {
      "type": "string",
      "minLength": 1
    },
    "decision": {
      "type": "string",
      "enum": [
        "approve",
        "reject"
      ]
    },
    "note": {
      "type": [
        "string",
        "null"
      ]
    }
  },
  "required": [
    "approval_id",
    "decision",
    "note"
  ],
  "additionalProperties": false
}
```

#### 响应

决策后的审批单。

```json
{
  "approval_id": "approval_1",
  "task_id": "task_abc",
  "file_path": "src/auth/session.ts",
  "artifact_id": "artifact_1",
  "revision_id": "revision_1",
  "diff_stats": {
    "additions": 2,
    "deletions": 1,
    "files_changed": 1
  },
  "action_type": "file_write",
  "risk": "moderate",
  "reason": "确认 TTL 改动的发布范围",
  "status": "approved",
  "requested_by": "user",
  "requested_at": "2026-01-01T00:00:00.000Z",
  "decided_at": "2026-01-01T00:01:00.000Z",
  "decided_by": "user",
  "decision_note": null
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 1009 | `invalidState` | 当前任务或节点状态不允许该操作。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

## Artifact

### `artifact.list`

**列出 Artifacts**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`{ artifacts: Artifact[] }`

按 task、branch、step 过滤 Artifact；step_id 存在时返回该 Step 当时可见的快照。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "task_id": {
      "type": "string",
      "minLength": 1
    },
    "branch_id": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1
        },
        {
          "type": "null"
        }
      ]
    },
    "step_id": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1
        },
        {
          "type": "null"
        }
      ]
    }
  },
  "required": [
    "task_id",
    "branch_id",
    "step_id"
  ],
  "additionalProperties": false
}
```

#### 响应

Artifact 摘要列表。

```json
{
  "artifacts": [
    {
      "artifact_id": "artifact_abc",
      "task_id": "task_abc",
      "branch_id": "branch_main",
      "step_id": "step_tool",
      "node_id": "node_tool",
      "kind": "code_diff",
      "title": "修改 src/app.ts",
      "file_path": "src/app.ts",
      "language": "typescript",
      "origin": "agent",
      "review_status": "in_review",
      "current_revision_id": "revision_1",
      "revision_ids": [
        "revision_1"
      ],
      "created_at": "2026-01-01T00:00:02.000Z",
      "updated_at": "2026-01-01T00:00:02.000Z",
      "tags": [
        "mock",
        "diff"
      ]
    }
  ]
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 1001 | `taskNotFound` | 指定 task_id 不存在。 |
| 1002 | `stepNotFound` | 指定 step_id 不存在。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `artifact.get`

**获取 Artifact 与评论**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`{ artifact: Artifact; revision: ArtifactRevision; comments: ReviewComment[] }`

返回指定 Artifact、revision 以及该 revision 下的全部行级评论。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "artifact_id": {
      "type": "string",
      "minLength": 1
    },
    "revision_id": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1
        },
        {
          "type": "null"
        }
      ]
    }
  },
  "required": [
    "artifact_id",
    "revision_id"
  ],
  "additionalProperties": false
}
```

#### 响应

Artifact、revision 与评论线程。

```json
{
  "artifact": {
    "artifact_id": "artifact_abc",
    "task_id": "task_abc",
    "branch_id": "branch_main",
    "step_id": "step_tool",
    "node_id": "node_tool",
    "kind": "code_diff",
    "title": "修改 src/app.ts",
    "file_path": "src/app.ts",
    "language": "typescript",
    "origin": "agent",
    "review_status": "in_review",
    "current_revision_id": "revision_1",
    "revision_ids": [
      "revision_1"
    ],
    "created_at": "2026-01-01T00:00:02.000Z",
    "updated_at": "2026-01-01T00:00:02.000Z",
    "tags": [
      "mock",
      "diff"
    ]
  },
  "revision": {
    "revision_id": "revision_1",
    "artifact_id": "artifact_abc",
    "revision_number": 1,
    "parent_revision_id": null,
    "created_at": "2026-01-01T00:00:02.000Z",
    "created_by_step_id": "step_tool",
    "title": "修改 greet 函数",
    "summary": "提取中间变量并转为大写。",
    "body": {
      "representation": "diff",
      "diff": {
        "file_path": "src/app.ts",
        "stats": {
          "additions": 2,
          "deletions": 1,
          "files_changed": 1
        },
        "hunks": []
      }
    },
    "review": {
      "status": "in_review",
      "open_comment_ids": [],
      "resolved_comment_ids": [],
      "reviewed_at": null,
      "reviewed_by": null,
      "decision_note": null
    },
    "model": null
  },
  "comments": [
    {
      "comment_id": "comment_abc",
      "artifact_id": "artifact_abc",
      "revision_id": "revision_1",
      "anchor": {
        "target": "diff",
        "file_path": "src/app.ts",
        "hunk_id": "hunk-1",
        "side": "new",
        "start_line": 2,
        "end_line": 3,
        "selected_text": "const message = ...",
        "line_ids": [
          "new:2",
          "new:3"
        ]
      },
      "body": "建议补充空值保护。",
      "author": {
        "kind": "user",
        "display_name": "You",
        "avatar_uri": null
      },
      "status": "open",
      "severity": "issue",
      "created_at": "2026-01-01T00:00:03.000Z",
      "updated_at": "2026-01-01T00:00:03.000Z",
      "replies": []
    }
  ]
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 1004 | `artifactNotFound` | 指定 artifact_id 不存在。 |
| 1005 | `revisionNotFound` | 指定 revision_id 不存在。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `artifact.comment.create`

**创建行级评论**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`ReviewComment`

按 Unified Diff 行区间或文档行区间创建评论。UI 选中多行后提交 anchor 与 line_ids。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "artifact_id": {
      "type": "string",
      "minLength": 1
    },
    "revision_id": {
      "type": "string",
      "minLength": 1
    },
    "anchor": {
      "oneOf": [
        {
          "type": "object",
          "properties": {
            "target": {
              "type": "string",
              "const": "diff"
            },
            "file_path": {
              "type": "string"
            },
            "hunk_id": {
              "type": [
                "string",
                "null"
              ]
            },
            "side": {
              "type": "string",
              "enum": [
                "old",
                "new"
              ]
            },
            "start_line": {
              "type": "integer",
              "minimum": -9007199254740991,
              "maximum": 9007199254740991
            },
            "end_line": {
              "type": "integer",
              "minimum": -9007199254740991,
              "maximum": 9007199254740991
            },
            "selected_text": {
              "type": [
                "string",
                "null"
              ]
            },
            "line_ids": {
              "type": "array",
              "items": {
                "type": "string"
              }
            }
          },
          "required": [
            "target",
            "file_path",
            "hunk_id",
            "side",
            "start_line",
            "end_line",
            "selected_text",
            "line_ids"
          ]
        },
        {
          "type": "object",
          "properties": {
            "target": {
              "type": "string",
              "const": "document"
            },
            "file_path": {
              "type": [
                "string",
                "null"
              ]
            },
            "start_line": {
              "type": "integer",
              "minimum": -9007199254740991,
              "maximum": 9007199254740991
            },
            "end_line": {
              "type": "integer",
              "minimum": -9007199254740991,
              "maximum": 9007199254740991
            },
            "selected_text": {
              "type": [
                "string",
                "null"
              ]
            }
          },
          "required": [
            "target",
            "file_path",
            "start_line",
            "end_line",
            "selected_text"
          ]
        },
        {
          "type": "object",
          "properties": {
            "target": {
              "type": "string",
              "const": "file"
            },
            "file_path": {
              "type": [
                "string",
                "null"
              ]
            }
          },
          "required": [
            "target",
            "file_path"
          ]
        }
      ]
    },
    "body": {
      "type": "string",
      "minLength": 1
    },
    "severity": {
      "type": "string",
      "enum": [
        "note",
        "issue",
        "blocker"
      ]
    }
  },
  "required": [
    "artifact_id",
    "revision_id",
    "anchor",
    "body",
    "severity"
  ],
  "additionalProperties": false
}
```

#### 响应

新建评论。

```json
{
  "comment_id": "comment_abc",
  "artifact_id": "artifact_abc",
  "revision_id": "revision_1",
  "anchor": {
    "target": "diff",
    "file_path": "src/app.ts",
    "hunk_id": "hunk-1",
    "side": "new",
    "start_line": 2,
    "end_line": 3,
    "selected_text": "const message = ...",
    "line_ids": [
      "new:2",
      "new:3"
    ]
  },
  "body": "建议补充空值保护。",
  "author": {
    "kind": "user",
    "display_name": "You",
    "avatar_uri": null
  },
  "status": "open",
  "severity": "issue",
  "created_at": "2026-01-01T00:00:03.000Z",
  "updated_at": "2026-01-01T00:00:03.000Z",
  "replies": []
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 1004 | `artifactNotFound` | 指定 artifact_id 不存在。 |
| 1005 | `revisionNotFound` | 指定 revision_id 不存在。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `artifact.comment.reply`

**回复评论**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`ReviewComment`

在指定评论下追加回复。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "comment_id": {
      "type": "string",
      "minLength": 1
    },
    "body": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "comment_id",
    "body"
  ],
  "additionalProperties": false
}
```

#### 响应

包含新回复的评论线程。

```json
{
  "comment_id": "comment_abc",
  "artifact_id": "artifact_abc",
  "revision_id": "revision_1",
  "anchor": {
    "target": "diff",
    "file_path": "src/app.ts",
    "hunk_id": "hunk-1",
    "side": "new",
    "start_line": 2,
    "end_line": 3,
    "selected_text": "const message = ...",
    "line_ids": [
      "new:2",
      "new:3"
    ]
  },
  "body": "建议补充空值保护。",
  "author": {
    "kind": "user",
    "display_name": "You",
    "avatar_uri": null
  },
  "status": "open",
  "severity": "issue",
  "created_at": "2026-01-01T00:00:03.000Z",
  "updated_at": "2026-01-01T00:00:03.000Z",
  "replies": []
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 1006 | `commentNotFound` | 指定 comment_id 不存在。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `artifact.comment.update`

**更新或解决评论**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`ReviewComment`

修改评论正文、严重级别或状态（open/resolved/dismissed）。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "comment_id": {
      "type": "string",
      "minLength": 1
    },
    "body": {
      "type": "string",
      "minLength": 1
    },
    "status": {
      "type": "string",
      "enum": [
        "open",
        "resolved",
        "dismissed"
      ]
    },
    "severity": {
      "type": "string",
      "enum": [
        "note",
        "issue",
        "blocker"
      ]
    }
  },
  "required": [
    "comment_id"
  ],
  "additionalProperties": false
}
```

#### 响应

更新后的评论。

```json
{
  "comment_id": "comment_abc",
  "artifact_id": "artifact_abc",
  "revision_id": "revision_1",
  "anchor": {
    "target": "diff",
    "file_path": "src/app.ts",
    "hunk_id": "hunk-1",
    "side": "new",
    "start_line": 2,
    "end_line": 3,
    "selected_text": "const message = ...",
    "line_ids": [
      "new:2",
      "new:3"
    ]
  },
  "body": "建议补充空值保护。",
  "author": {
    "kind": "user",
    "display_name": "You",
    "avatar_uri": null
  },
  "status": "resolved",
  "severity": "issue",
  "created_at": "2026-01-01T00:00:03.000Z",
  "updated_at": "2026-01-01T00:00:03.000Z",
  "replies": []
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 1006 | `commentNotFound` | 指定 comment_id 不存在。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `artifact.comment.delete`

**删除评论**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`{ deleted: true }`

删除评论并同步 revision 的 open/resolved 评论索引。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "comment_id": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "comment_id"
  ],
  "additionalProperties": false
}
```

#### 响应

删除完成。

```json
{
  "deleted": true
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 1006 | `commentNotFound` | 指定 comment_id 不存在。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `artifact.review.submit`

**打包评论并发起修订**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`{ submission: ArtifactReviewSubmission; queued_step_id: StepId; queued_node_id: NodeId }`

把选中的行级评论打包成 ArtifactReviewSubmission，派生 Revision Agent，并生成新的 Artifact revision。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "task_id": {
      "type": "string",
      "minLength": 1
    },
    "artifact_id": {
      "type": "string",
      "minLength": 1
    },
    "revision_id": {
      "type": "string",
      "minLength": 1
    },
    "comment_ids": {
      "anyOf": [
        {
          "type": "array",
          "items": {
            "type": "string",
            "minLength": 1
          }
        },
        {
          "type": "null"
        }
      ]
    },
    "instruction": {
      "type": [
        "string",
        "null"
      ]
    },
    "intent": {
      "type": "string",
      "enum": [
        "revise",
        "regenerate",
        "explain"
      ]
    }
  },
  "required": [
    "task_id",
    "artifact_id",
    "revision_id",
    "comment_ids",
    "instruction",
    "intent"
  ],
  "additionalProperties": false
}
```

#### 响应

提交快照与已排队的修订 Step/Node。

```json
{
  "submission": {
    "submission_id": "submission_1",
    "task_id": "task_abc",
    "artifact_id": "artifact_abc",
    "revision_id": "revision_1",
    "intent": "revise",
    "comment_ids": [
      "comment_abc"
    ],
    "comments": [
      {
        "comment_id": "comment_abc",
        "artifact_id": "artifact_abc",
        "revision_id": "revision_1",
        "anchor": {
          "target": "diff",
          "file_path": "src/app.ts",
          "hunk_id": "hunk-1",
          "side": "new",
          "start_line": 2,
          "end_line": 3,
          "selected_text": "const message = ...",
          "line_ids": [
            "new:2",
            "new:3"
          ]
        },
        "body": "建议补充空值保护。",
        "author": {
          "kind": "user",
          "display_name": "You",
          "avatar_uri": null
        },
        "status": "open",
        "severity": "issue",
        "created_at": "2026-01-01T00:00:03.000Z",
        "updated_at": "2026-01-01T00:00:03.000Z",
        "replies": []
      }
    ],
    "instruction": "请根据评论修订",
    "status": "queued",
    "created_at": "2026-01-01T00:00:04.000Z",
    "resulting_step_id": "step_revision"
  },
  "queued_step_id": "step_revision",
  "queued_node_id": "node_revision"
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 1001 | `taskNotFound` | 指定 task_id 不存在。 |
| 1004 | `artifactNotFound` | 指定 artifact_id 不存在。 |
| 1005 | `revisionNotFound` | 指定 revision_id 不存在。 |
| 1009 | `invalidState` | 当前任务或节点状态不允许该操作。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `artifact.review.decide`

**批准或拒绝 Artifact**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`{ artifact: Artifact; revision: ArtifactRevision }`

记录用户审查决策并更新 Artifact/Revision 的 review_status。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "artifact_id": {
      "type": "string",
      "minLength": 1
    },
    "revision_id": {
      "type": "string",
      "minLength": 1
    },
    "decision": {
      "type": "string",
      "enum": [
        "approve",
        "reject"
      ]
    },
    "note": {
      "type": [
        "string",
        "null"
      ]
    }
  },
  "required": [
    "artifact_id",
    "revision_id",
    "decision",
    "note"
  ],
  "additionalProperties": false
}
```

#### 响应

更新后的 Artifact 与 Revision。

```json
{
  "artifact": {
    "artifact_id": "artifact_abc",
    "task_id": "task_abc",
    "branch_id": "branch_main",
    "step_id": "step_tool",
    "node_id": "node_tool",
    "kind": "code_diff",
    "title": "修改 src/app.ts",
    "file_path": "src/app.ts",
    "language": "typescript",
    "origin": "agent",
    "review_status": "approved",
    "current_revision_id": "revision_1",
    "revision_ids": [
      "revision_1"
    ],
    "created_at": "2026-01-01T00:00:02.000Z",
    "updated_at": "2026-01-01T00:00:02.000Z",
    "tags": [
      "mock",
      "diff"
    ]
  },
  "revision": {
    "revision_id": "revision_1",
    "artifact_id": "artifact_abc",
    "revision_number": 1,
    "parent_revision_id": null,
    "created_at": "2026-01-01T00:00:02.000Z",
    "created_by_step_id": "step_tool",
    "title": "修改 greet 函数",
    "summary": "提取中间变量并转为大写。",
    "body": {
      "representation": "diff",
      "diff": {
        "file_path": "src/app.ts",
        "stats": {
          "additions": 2,
          "deletions": 1,
          "files_changed": 1
        },
        "hunks": []
      }
    },
    "review": {
      "status": "in_review",
      "open_comment_ids": [],
      "resolved_comment_ids": [],
      "reviewed_at": null,
      "reviewed_by": null,
      "decision_note": null
    },
    "model": null
  }
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 1004 | `artifactNotFound` | 指定 artifact_id 不存在。 |
| 1005 | `revisionNotFound` | 指定 revision_id 不存在。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

## Model

### `model.config.get`

**获取多模型路由配置**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`ModelRouterConfig`

返回 providers、routes、role 映射、node_type overrides 与 Arena 配置。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {}
}
```

#### 响应

完整模型路由配置。

```json
{
  "revision": 1,
  "providers": [
    {
      "kind": "mock",
      "provider_id": "mock",
      "display_name": "Mock Provider",
      "enabled": true,
      "latency_ms": 120,
      "simulate_failures": false,
      "models": []
    }
  ],
  "routes": [],
  "default_route_id": "route-chat",
  "role_route_ids": {
    "chat": "route-chat"
  },
  "node_type_overrides": {},
  "arena": {
    "enabled": false,
    "mode": "parallel",
    "contestants": [],
    "judge_route_id": null
  }
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |

### `model.config.update`

**更新多模型路由配置**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`ModelRouterConfig`

带乐观锁 revision 校验；成功后 revision 自增并持久化。配置若引用不存在的 provider/route/model 会被拒绝。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "config": {
      "type": "object",
      "properties": {
        "revision": {
          "type": "integer",
          "minimum": 0,
          "maximum": 9007199254740991
        },
        "providers": {
          "type": "array",
          "items": {
            "oneOf": [
              {
                "type": "object",
                "properties": {
                  "kind": {
                    "type": "string",
                    "const": "mock"
                  },
                  "provider_id": {
                    "type": "string",
                    "minLength": 1
                  },
                  "display_name": {
                    "type": "string"
                  },
                  "enabled": {
                    "type": "boolean"
                  },
                  "models": {
                    "type": "array",
                    "items": {
                      "type": "object",
                      "properties": {
                        "model_id": {
                          "type": "string",
                          "minLength": 1
                        },
                        "display_name": {
                          "type": "string"
                        },
                        "context_window_tokens": {
                          "type": "integer",
                          "exclusiveMinimum": 0,
                          "maximum": 9007199254740991
                        },
                        "max_output_tokens": {
                          "type": "integer",
                          "exclusiveMinimum": 0,
                          "maximum": 9007199254740991
                        },
                        "capabilities": {
                          "type": "object",
                          "properties": {
                            "streaming": {
                              "type": "boolean"
                            },
                            "tool_calling": {
                              "type": "boolean"
                            },
                            "vision": {
                              "type": "boolean"
                            },
                            "reasoning": {
                              "type": "boolean"
                            },
                            "prompt_caching": {
                              "type": "boolean"
                            }
                          },
                          "required": [
                            "streaming",
                            "tool_calling",
                            "vision",
                            "reasoning",
                            "prompt_caching"
                          ]
                        },
                        "tags": {
                          "type": "array",
                          "items": {
                            "type": "string",
                            "enum": [
                              "reasoning",
                              "fast",
                              "code",
                              "vision",
                              "long_context",
                              "cheap"
                            ]
                          }
                        },
                        "pricing": {
                          "anyOf": [
                            {
                              "type": "object",
                              "properties": {
                                "input_per_million_usd": {
                                  "type": "number"
                                },
                                "output_per_million_usd": {
                                  "type": "number"
                                },
                                "cached_input_per_million_usd": {
                                  "type": [
                                    "number",
                                    "null"
                                  ]
                                }
                              },
                              "required": [
                                "input_per_million_usd",
                                "output_per_million_usd",
                                "cached_input_per_million_usd"
                              ]
                            },
                            {
                              "type": "null"
                            }
                          ]
                        }
                      },
                      "required": [
                        "model_id",
                        "display_name",
                        "context_window_tokens",
                        "max_output_tokens",
                        "capabilities",
                        "tags",
                        "pricing"
                      ]
                    }
                  },
                  "latency_ms": {
                    "type": "integer",
                    "minimum": 0,
                    "maximum": 9007199254740991
                  },
                  "simulate_failures": {
                    "type": "boolean"
                  }
                },
                "required": [
                  "kind",
                  "provider_id",
                  "display_name",
                  "enabled",
                  "models",
                  "latency_ms",
                  "simulate_failures"
                ]
              },
              {
                "type": "object",
                "properties": {
                  "kind": {
                    "type": "string",
                    "const": "openai_compatible"
                  },
                  "provider_id": {
                    "type": "string",
                    "minLength": 1
                  },
                  "display_name": {
                    "type": "string"
                  },
                  "enabled": {
                    "type": "boolean"
                  },
                  "models": {
                    "type": "array",
                    "items": {
                      "type": "object",
                      "properties": {
                        "model_id": {
                          "type": "string",
                          "minLength": 1
                        },
                        "display_name": {
                          "type": "string"
                        },
                        "context_window_tokens": {
                          "type": "integer",
                          "exclusiveMinimum": 0,
                          "maximum": 9007199254740991
                        },
                        "max_output_tokens": {
                          "type": "integer",
                          "exclusiveMinimum": 0,
                          "maximum": 9007199254740991
                        },
                        "capabilities": {
                          "type": "object",
                          "properties": {
                            "streaming": {
                              "type": "boolean"
                            },
                            "tool_calling": {
                              "type": "boolean"
                            },
                            "vision": {
                              "type": "boolean"
                            },
                            "reasoning": {
                              "type": "boolean"
                            },
                            "prompt_caching": {
                              "type": "boolean"
                            }
                          },
                          "required": [
                            "streaming",
                            "tool_calling",
                            "vision",
                            "reasoning",
                            "prompt_caching"
                          ]
                        },
                        "tags": {
                          "type": "array",
                          "items": {
                            "type": "string",
                            "enum": [
                              "reasoning",
                              "fast",
                              "code",
                              "vision",
                              "long_context",
                              "cheap"
                            ]
                          }
                        },
                        "pricing": {
                          "anyOf": [
                            {
                              "type": "object",
                              "properties": {
                                "input_per_million_usd": {
                                  "type": "number"
                                },
                                "output_per_million_usd": {
                                  "type": "number"
                                },
                                "cached_input_per_million_usd": {
                                  "type": [
                                    "number",
                                    "null"
                                  ]
                                }
                              },
                              "required": [
                                "input_per_million_usd",
                                "output_per_million_usd",
                                "cached_input_per_million_usd"
                              ]
                            },
                            {
                              "type": "null"
                            }
                          ]
                        }
                      },
                      "required": [
                        "model_id",
                        "display_name",
                        "context_window_tokens",
                        "max_output_tokens",
                        "capabilities",
                        "tags",
                        "pricing"
                      ]
                    }
                  },
                  "base_url": {
                    "type": "string",
                    "minLength": 1
                  },
                  "api_key_ref": {
                    "type": "string",
                    "minLength": 1
                  },
                  "organization": {
                    "type": [
                      "string",
                      "null"
                    ]
                  },
                  "headers": {
                    "type": "object",
                    "propertyNames": {
                      "type": "string"
                    },
                    "additionalProperties": {
                      "type": "string"
                    }
                  }
                },
                "required": [
                  "kind",
                  "provider_id",
                  "display_name",
                  "enabled",
                  "models",
                  "base_url",
                  "api_key_ref",
                  "organization",
                  "headers"
                ]
              },
              {
                "type": "object",
                "properties": {
                  "kind": {
                    "type": "string",
                    "const": "anthropic"
                  },
                  "provider_id": {
                    "type": "string",
                    "minLength": 1
                  },
                  "display_name": {
                    "type": "string"
                  },
                  "enabled": {
                    "type": "boolean"
                  },
                  "models": {
                    "type": "array",
                    "items": {
                      "type": "object",
                      "properties": {
                        "model_id": {
                          "type": "string",
                          "minLength": 1
                        },
                        "display_name": {
                          "type": "string"
                        },
                        "context_window_tokens": {
                          "type": "integer",
                          "exclusiveMinimum": 0,
                          "maximum": 9007199254740991
                        },
                        "max_output_tokens": {
                          "type": "integer",
                          "exclusiveMinimum": 0,
                          "maximum": 9007199254740991
                        },
                        "capabilities": {
                          "type": "object",
                          "properties": {
                            "streaming": {
                              "type": "boolean"
                            },
                            "tool_calling": {
                              "type": "boolean"
                            },
                            "vision": {
                              "type": "boolean"
                            },
                            "reasoning": {
                              "type": "boolean"
                            },
                            "prompt_caching": {
                              "type": "boolean"
                            }
                          },
                          "required": [
                            "streaming",
                            "tool_calling",
                            "vision",
                            "reasoning",
                            "prompt_caching"
                          ]
                        },
                        "tags": {
                          "type": "array",
                          "items": {
                            "type": "string",
                            "enum": [
                              "reasoning",
                              "fast",
                              "code",
                              "vision",
                              "long_context",
                              "cheap"
                            ]
                          }
                        },
                        "pricing": {
                          "anyOf": [
                            {
                              "type": "object",
                              "properties": {
                                "input_per_million_usd": {
                                  "type": "number"
                                },
                                "output_per_million_usd": {
                                  "type": "number"
                                },
                                "cached_input_per_million_usd": {
                                  "type": [
                                    "number",
                                    "null"
                                  ]
                                }
                              },
                              "required": [
                                "input_per_million_usd",
                                "output_per_million_usd",
                                "cached_input_per_million_usd"
                              ]
                            },
                            {
                              "type": "null"
                            }
                          ]
                        }
                      },
                      "required": [
                        "model_id",
                        "display_name",
                        "context_window_tokens",
                        "max_output_tokens",
                        "capabilities",
                        "tags",
                        "pricing"
                      ]
                    }
                  },
                  "base_url": {
                    "type": "string",
                    "minLength": 1
                  },
                  "api_key_ref": {
                    "type": "string",
                    "minLength": 1
                  },
                  "anthropic_version": {
                    "type": "string",
                    "minLength": 1
                  },
                  "headers": {
                    "type": "object",
                    "propertyNames": {
                      "type": "string"
                    },
                    "additionalProperties": {
                      "type": "string"
                    }
                  }
                },
                "required": [
                  "kind",
                  "provider_id",
                  "display_name",
                  "enabled",
                  "models",
                  "base_url",
                  "api_key_ref",
                  "anthropic_version",
                  "headers"
                ]
              }
            ]
          }
        },
        "routes": {
          "type": "array",
          "items": {
            "type": "object",
            "properties": {
              "route_id": {
                "type": "string",
                "minLength": 1
              },
              "role": {
                "type": "string",
                "enum": [
                  "plan",
                  "code",
                  "review",
                  "sub_agent",
                  "chat",
                  "summarize",
                  "title"
                ]
              },
              "display_name": {
                "type": "string"
              },
              "provider_id": {
                "type": "string",
                "minLength": 1
              },
              "model_id": {
                "type": "string",
                "minLength": 1
              },
              "parameters": {
                "type": "object",
                "properties": {
                  "temperature": {
                    "anyOf": [
                      {
                        "type": "number",
                        "minimum": 0,
                        "maximum": 2
                      },
                      {
                        "type": "null"
                      }
                    ]
                  },
                  "top_p": {
                    "anyOf": [
                      {
                        "type": "number",
                        "minimum": 0,
                        "maximum": 1
                      },
                      {
                        "type": "null"
                      }
                    ]
                  },
                  "max_output_tokens": {
                    "anyOf": [
                      {
                        "type": "integer",
                        "exclusiveMinimum": 0,
                        "maximum": 9007199254740991
                      },
                      {
                        "type": "null"
                      }
                    ]
                  },
                  "stop": {
                    "anyOf": [
                      {
                        "type": "array",
                        "items": {
                          "type": "string"
                        }
                      },
                      {
                        "type": "null"
                      }
                    ]
                  },
                  "seed": {
                    "anyOf": [
                      {
                        "type": "integer",
                        "minimum": -9007199254740991,
                        "maximum": 9007199254740991
                      },
                      {
                        "type": "null"
                      }
                    ]
                  }
                },
                "required": [
                  "temperature",
                  "top_p",
                  "max_output_tokens",
                  "stop",
                  "seed"
                ]
              },
              "fallback": {
                "type": "array",
                "items": {
                  "type": "object",
                  "properties": {
                    "provider_id": {
                      "type": "string",
                      "minLength": 1
                    },
                    "model_id": {
                      "type": "string",
                      "minLength": 1
                    },
                    "parameters": {
                      "anyOf": [
                        {
                          "type": "object",
                          "properties": {
                            "temperature": {
                              "anyOf": [
                                {
                                  "type": "number",
                                  "minimum": 0,
                                  "maximum": 2
                                },
                                {
                                  "type": "null"
                                }
                              ]
                            },
                            "top_p": {
                              "anyOf": [
                                {
                                  "type": "number",
                                  "minimum": 0,
                                  "maximum": 1
                                },
                                {
                                  "type": "null"
                                }
                              ]
                            },
                            "max_output_tokens": {
                              "anyOf": [
                                {
                                  "type": "integer",
                                  "exclusiveMinimum": 0,
                                  "maximum": 9007199254740991
                                },
                                {
                                  "type": "null"
                                }
                              ]
                            },
                            "stop": {
                              "anyOf": [
                                {
                                  "type": "array",
                                  "items": {
                                    "type": "string"
                                  }
                                },
                                {
                                  "type": "null"
                                }
                              ]
                            },
                            "seed": {
                              "anyOf": [
                                {
                                  "type": "integer",
                                  "minimum": -9007199254740991,
                                  "maximum": 9007199254740991
                                },
                                {
                                  "type": "null"
                                }
                              ]
                            }
                          },
                          "required": [
                            "temperature",
                            "top_p",
                            "max_output_tokens",
                            "stop",
                            "seed"
                          ]
                        },
                        {
                          "type": "null"
                        }
                      ]
                    },
                    "on": {
                      "type": "array",
                      "items": {
                        "type": "string",
                        "enum": [
                          "rate_limit",
                          "timeout",
                          "server_error",
                          "context_overflow",
                          "auth_error"
                        ]
                      }
                    }
                  },
                  "required": [
                    "provider_id",
                    "model_id",
                    "parameters",
                    "on"
                  ]
                }
              },
              "enabled": {
                "type": "boolean"
              }
            },
            "required": [
              "route_id",
              "role",
              "display_name",
              "provider_id",
              "model_id",
              "parameters",
              "fallback",
              "enabled"
            ]
          }
        },
        "default_route_id": {
          "type": "string",
          "minLength": 1
        },
        "role_route_ids": {
          "type": "object",
          "propertyNames": {
            "type": "string"
          },
          "additionalProperties": {
            "type": "string"
          }
        },
        "node_type_overrides": {
          "type": "object",
          "propertyNames": {
            "type": "string"
          },
          "additionalProperties": {
            "type": "string"
          }
        },
        "arena": {
          "type": "object",
          "properties": {
            "enabled": {
              "type": "boolean"
            },
            "mode": {
              "type": "string",
              "enum": [
                "parallel",
                "sequential"
              ]
            },
            "contestants": {
              "type": "array",
              "items": {
                "type": "object",
                "properties": {
                  "contestant_id": {
                    "type": "string",
                    "minLength": 1
                  },
                  "label": {
                    "type": "string"
                  },
                  "route_id": {
                    "type": "string",
                    "minLength": 1
                  }
                },
                "required": [
                  "contestant_id",
                  "label",
                  "route_id"
                ]
              }
            },
            "judge_route_id": {
              "type": [
                "string",
                "null"
              ]
            }
          },
          "required": [
            "enabled",
            "mode",
            "contestants",
            "judge_route_id"
          ]
        }
      },
      "required": [
        "revision",
        "providers",
        "routes",
        "default_route_id",
        "role_route_ids",
        "node_type_overrides",
        "arena"
      ]
    },
    "expected_revision": {
      "anyOf": [
        {
          "type": "integer",
          "minimum": 0,
          "maximum": 9007199254740991
        },
        {
          "type": "null"
        }
      ]
    }
  },
  "required": [
    "config",
    "expected_revision"
  ],
  "additionalProperties": false
}
```

#### 响应

更新后的模型路由配置。

```json
{
  "revision": 2,
  "providers": [
    {
      "kind": "mock",
      "provider_id": "mock",
      "display_name": "Mock Provider",
      "enabled": true,
      "latency_ms": 120,
      "simulate_failures": false,
      "models": []
    }
  ],
  "routes": [],
  "default_route_id": "route-chat",
  "role_route_ids": {
    "chat": "route-chat"
  },
  "node_type_overrides": {},
  "arena": {
    "enabled": false,
    "mode": "parallel",
    "contestants": [],
    "judge_route_id": null
  }
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 1011 | `revisionConflict` | 模型路由配置 revision 冲突，需要重新获取最新配置。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `model.invocations.list`

**查询模型调用记录**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`{ invocations: ModelInvocationRecord[] }`

返回 Mock 引擎产生的模型调用记录（命中的 route/provider/model 与 token 用量），可按 task_id 过滤。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "task_id": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1
        },
        {
          "type": "null"
        }
      ]
    },
    "limit": {
      "anyOf": [
        {
          "type": "integer",
          "exclusiveMinimum": 0,
          "maximum": 1000
        },
        {
          "type": "null"
        }
      ]
    }
  },
  "required": [
    "task_id",
    "limit"
  ],
  "additionalProperties": false
}
```

#### 响应

按 started_at 倒序返回的调用记录。

```json
{
  "invocations": [
    {
      "invocation_id": "invocation_1",
      "task_id": "task_abc",
      "step_id": "step_plan",
      "node_id": "node_plan",
      "route_id": "route-plan",
      "provider_id": "mock",
      "model_id": "mock-reasoner",
      "status": "completed",
      "started_at": "2026-01-01T00:00:00.000Z",
      "completed_at": "2026-01-01T00:00:01.000Z",
      "usage": {
        "input_tokens": 208,
        "output_tokens": 96,
        "cached_input_tokens": 0,
        "total_tokens": 304,
        "cost_usd": null
      },
      "error": null
    }
  ]
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 1001 | `taskNotFound` | 指定 task_id 不存在。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `model.usage.summary`

**聚合模型用量与费用**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`ModelUsageSummary`

按任务、模型、供应商、路由或日期（UTC）聚合 token 与费用。无定价的调用不混入 cost_usd，单独计入 unpriced_invocation_count。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "task_id": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1
        },
        {
          "type": "null"
        }
      ]
    },
    "group_by": {
      "type": "string",
      "enum": [
        "task",
        "model",
        "provider",
        "route",
        "day"
      ]
    },
    "from": {
      "type": [
        "string",
        "null"
      ]
    },
    "to": {
      "type": [
        "string",
        "null"
      ]
    },
    "limit": {
      "anyOf": [
        {
          "type": "integer",
          "exclusiveMinimum": 0,
          "maximum": 500
        },
        {
          "type": "null"
        }
      ]
    }
  },
  "required": [
    "task_id",
    "group_by",
    "from",
    "to",
    "limit"
  ],
  "additionalProperties": false
}
```

#### 响应

合计值 + 按 group_by 分组的行（按费用、token 倒序，受 limit 截断）。

```json
{
  "group_by": "model",
  "totals": {
    "invocation_count": 2,
    "failed_invocation_count": 0,
    "input_tokens": 480,
    "output_tokens": 192,
    "cached_input_tokens": 0,
    "total_tokens": 672,
    "cost_usd": 0,
    "priced_invocation_count": 0,
    "unpriced_invocation_count": 2
  },
  "rows": [
    {
      "key": "mock-reasoner",
      "label": "Mock Reasoner",
      "invocation_count": 2,
      "failed_invocation_count": 0,
      "input_tokens": 480,
      "output_tokens": 192,
      "cached_input_tokens": 0,
      "total_tokens": 672,
      "cost_usd": 0,
      "priced_invocation_count": 0,
      "unpriced_invocation_count": 2,
      "first_invoked_at": "2026-01-01T00:00:00.000Z",
      "last_invoked_at": "2026-01-01T00:00:05.000Z"
    }
  ],
  "generated_at": "2026-01-01T00:00:06.000Z"
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 1001 | `taskNotFound` | 指定 task_id 不存在。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `model.testConnection`

**测试模型连通性**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`ModelConnectionTestResult`

对 Provider 发起一次最小请求（OpenAI 兼容 /chat/completions、Anthropic /messages），返回延迟与结构化错误。api_key 传 null 时使用 Core 内存中已保存的密钥；密钥不会出现在返回值与日志里。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "provider_id": {
      "type": "string",
      "minLength": 1
    },
    "model_id": {
      "type": [
        "string",
        "null"
      ]
    },
    "api_key": {
      "type": [
        "string",
        "null"
      ]
    },
    "timeout_ms": {
      "anyOf": [
        {
          "type": "integer",
          "minimum": 500,
          "maximum": 60000
        },
        {
          "type": "null"
        }
      ]
    }
  },
  "required": [
    "provider_id",
    "model_id",
    "api_key",
    "timeout_ms"
  ],
  "additionalProperties": false
}
```

#### 响应

测试结果；失败时 error.code 区分 missing_api_key / unauthorized / rate_limited / timeout / network_error。

```json
{
  "ok": true,
  "provider_id": "mock",
  "provider_kind": "mock",
  "model_id": "mock-reasoner",
  "endpoint": "mock://local",
  "latency_ms": 0,
  "http_status": null,
  "error": null,
  "checked_at": "2026-01-01T00:00:00.000Z"
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `model.apiKey.set`

**写入模型 API Key**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`ModelApiKeyStatus`

把密钥交给 Core 内存持有，按 provider 配置里的 api_key_ref 归档。Core 不落盘；持久化由 Electron 主进程的 safeStorage 钥匙串负责。返回值只含掩码。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "provider_id": {
      "type": "string",
      "minLength": 1
    },
    "api_key": {
      "type": "string",
      "minLength": 8,
      "maxLength": 4096
    }
  },
  "required": [
    "provider_id",
    "api_key"
  ],
  "additionalProperties": false
}
```

#### 响应

写入后的密钥状态（仅掩码）。

```json
{
  "provider_id": "openai",
  "api_key_ref": "keychain:openai",
  "configured": true,
  "masked_key": "sk-1...cdef",
  "updated_at": "2026-01-01T00:00:00.000Z"
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `model.apiKey.delete`

**移除模型 API Key**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`{ deleted: boolean }`

从 Core 内存移除该 Provider 的密钥；已持久化的副本需由 Electron 侧一并删除。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "provider_id": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "provider_id"
  ],
  "additionalProperties": false
}
```

#### 响应

是否确有密钥被移除。

```json
{
  "deleted": true
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `model.apiKey.status`

**查询模型 API Key 状态**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`{ keys: ModelApiKeyStatus[]; configured_provider_ids: string[] }`

返回各 Provider 是否已配置密钥及掩码；不传 provider_id 时返回全部 Provider。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "provider_id": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1
        },
        {
          "type": "null"
        }
      ]
    }
  },
  "required": [
    "provider_id"
  ],
  "additionalProperties": false
}
```

#### 响应

密钥状态列表与已配置的 Provider 列表。

```json
{
  "keys": [
    {
      "provider_id": "openai",
      "api_key_ref": "keychain:openai",
      "configured": true,
      "masked_key": "sk-1...cdef",
      "updated_at": "2026-01-01T00:00:00.000Z"
    }
  ],
  "configured_provider_ids": [
    "openai"
  ]
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

## Plugin

### `plugin.list`

**列出已注册插件**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`{ plugins: PluginDescriptor[] }`

返回当前 Core 已注册的插件描述（dsh 生命周期状态、依赖、能力、诊断与指标）。可按状态过滤，默认包含被禁用的插件。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "state": {
      "anyOf": [
        {
          "type": "array",
          "items": {
            "type": "string",
            "enum": [
              "registered",
              "loading",
              "active",
              "waiting_dependencies",
              "failed",
              "disabled",
              "unloading"
            ]
          }
        },
        {
          "type": "null"
        }
      ]
    },
    "include_disabled": {
      "type": "boolean"
    }
  },
  "required": [
    "state",
    "include_disabled"
  ],
  "additionalProperties": false
}
```

#### 响应

按 plugin_id 排序的插件描述列表。

```json
{
  "plugins": [
    {
      "plugin_id": "my-decoration",
      "module_id": "@local/my-decoration",
      "display_name": "@local/my-decoration",
      "version": "1.0.0",
      "state": "active",
      "enabled": true,
      "origin": "dsh_patch_row",
      "isolation": "in_process",
      "config": {},
      "dependencies": [],
      "provides": [],
      "capabilities": [],
      "manifest": null,
      "diagnostics": [],
      "metrics": {
        "load_ms": 12.4,
        "last_reload_ms": null,
        "reload_count": 0,
        "invocations": 0,
        "failures": 0,
        "effect_count": 1,
        "avg_invocation_ms": null
      },
      "loaded_at": "2026-01-01T00:00:00.000Z"
    }
  ]
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `plugin.inspect`

**检查单个插件**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`{ plugin: PluginDescriptor; config_fields: PluginConfigField[]; layers: PluginLayerInfo[] }`

返回插件描述、由 Config schema 推导的配置字段（含默认值）以及贡献该插件的 dsh 组合层。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "plugin_id": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "plugin_id"
  ],
  "additionalProperties": false
}
```

#### 响应

插件详情、配置字段与组合层来源。

```json
{
  "plugin": {
    "plugin_id": "hello",
    "module_id": "./hello-schemastery.js",
    "display_name": "hello-schemastery",
    "version": null,
    "state": "active",
    "enabled": true,
    "origin": "local_module",
    "isolation": "in_process",
    "config": {},
    "dependencies": [],
    "provides": [],
    "capabilities": [],
    "manifest": null,
    "diagnostics": [],
    "metrics": {
      "load_ms": 8.2,
      "last_reload_ms": null,
      "reload_count": 0,
      "invocations": 0,
      "failures": 0,
      "effect_count": 1,
      "avg_invocation_ms": null
    },
    "loaded_at": "2026-01-01T00:00:00.000Z"
  },
  "config_fields": [
    {
      "key": "greeting",
      "type": "string",
      "required": false,
      "default": "Hello",
      "description": null,
      "enum_values": null
    }
  ],
  "layers": []
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 3001 | `pluginNotFound` | 指定 plugin_id 或能力不存在。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `plugin.load`

**加载插件模块或 dsh 组合包**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`PluginDescriptor`

按 dsh 契约加载模块：支持包名、绝对/相对路径、`data:` 内联模块与 package.json 的 dsh 清单（bundle patch 会展开为组合行）。`inject` 依赖缺失时插件停在 waiting_dependencies，不会导致 Core 失败。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "module_id": {
      "type": "string",
      "minLength": 1
    },
    "plugin_id": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1
        },
        {
          "type": "null"
        }
      ]
    },
    "config": {
      "anyOf": [
        {
          "type": "object",
          "propertyNames": {
            "type": "string"
          },
          "additionalProperties": {
            "$ref": "#/$defs/__schema0"
          }
        },
        {
          "type": "null"
        }
      ]
    },
    "isolation": {
      "type": "string",
      "enum": [
        "in_process",
        "guarded"
      ]
    }
  },
  "required": [
    "module_id",
    "plugin_id",
    "config",
    "isolation"
  ],
  "additionalProperties": false,
  "$defs": {
    "__schema0": {
      "anyOf": [
        {
          "type": "string"
        },
        {
          "type": "number"
        },
        {
          "type": "boolean"
        },
        {
          "type": "null"
        },
        {
          "type": "array",
          "items": {
            "$ref": "#/$defs/__schema0"
          }
        },
        {
          "type": "object",
          "propertyNames": {
            "type": "string"
          },
          "additionalProperties": {
            "$ref": "#/$defs/__schema0"
          }
        }
      ]
    }
  }
}
```

#### 响应

加载后的插件描述；失败时 state 为 failed 并携带诊断。

```json
{
  "plugin_id": "greeter",
  "module_id": "G:\\work\\demo\\plugins\\greeter.js",
  "display_name": "greeter",
  "version": null,
  "state": "active",
  "enabled": true,
  "origin": "local_module",
  "isolation": "in_process",
  "config": {},
  "dependencies": [],
  "provides": [],
  "capabilities": [
    {
      "capability_id": "greeter:greet",
      "plugin_id": "greeter",
      "name": "greet",
      "summary": "按名字生成问候语",
      "triggers": [
        "问候",
        "打招呼",
        "greet"
      ],
      "parameters": [
        {
          "name": "name",
          "type": "string",
          "required": true,
          "description": "要问候的人",
          "enum_values": null,
          "default": null
        }
      ],
      "tags": [
        "demo",
        "text"
      ]
    }
  ],
  "manifest": null,
  "diagnostics": [],
  "metrics": {
    "load_ms": 11.3,
    "last_reload_ms": null,
    "reload_count": 0,
    "invocations": 0,
    "failures": 0,
    "effect_count": 1,
    "avg_invocation_ms": null
  },
  "loaded_at": "2026-01-01T00:00:00.000Z"
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 3002 | `pluginLoadFailed` | 插件模块解析、清单校验或 apply 执行失败。 |
| 3005 | `pluginConflict` | plugin_id 已被占用，需使用 plugin.reload。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `plugin.loadBundle`

**加载 dsh 组合包**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`{ plugins: PluginDescriptor[] }`

加载一个声明了 `dsh.bundle.patch` 的 dsh 组合包：读取其 patch 层并把 insert 行逐条挂载；单行失败只影响该行，诊断随结果返回。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "package_dir": {
      "type": "string",
      "minLength": 1
    },
    "layer_id": {
      "type": [
        "string",
        "null"
      ]
    }
  },
  "required": [
    "package_dir",
    "layer_id"
  ],
  "additionalProperties": false
}
```

#### 响应

组合包展开后的插件描述列表。

```json
{
  "plugins": [
    {
      "plugin_id": "my-decoration",
      "module_id": "@local/my-decoration",
      "display_name": "my-decoration",
      "version": null,
      "state": "active",
      "enabled": true,
      "origin": "dsh_patch_row",
      "isolation": "in_process",
      "config": {},
      "dependencies": [],
      "provides": [],
      "capabilities": [],
      "manifest": null,
      "diagnostics": [],
      "metrics": {
        "load_ms": 10.2,
        "last_reload_ms": null,
        "reload_count": 0,
        "invocations": 0,
        "failures": 0,
        "effect_count": 1,
        "avg_invocation_ms": null
      },
      "loaded_at": "2026-01-01T00:00:00.000Z"
    }
  ]
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 3002 | `pluginLoadFailed` | 插件模块解析、清单校验或 apply 执行失败。 |
| 3005 | `pluginConflict` | plugin_id 已被占用，需使用 plugin.reload。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `plugin.unload`

**卸载插件**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`{ unloaded: true }`

卸载插件并回收其全部 effect、服务与能力注册；重复卸载返回 pluginNotFound。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "plugin_id": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "plugin_id"
  ],
  "additionalProperties": false
}
```

#### 响应

插件已卸载。

```json
{
  "unloaded": true
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 3001 | `pluginNotFound` | 指定 plugin_id 或能力不存在。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `plugin.reload`

**重新加载插件**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`PluginDescriptor`

卸载后以新配置重新挂载同一 plugin_id，并记录 reload 次数与耗时；常用于配置热替换。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "plugin_id": {
      "type": "string",
      "minLength": 1
    },
    "config": {
      "anyOf": [
        {
          "type": "object",
          "propertyNames": {
            "type": "string"
          },
          "additionalProperties": {
            "$ref": "#/$defs/__schema0"
          }
        },
        {
          "type": "null"
        }
      ]
    }
  },
  "required": [
    "plugin_id",
    "config"
  ],
  "additionalProperties": false,
  "$defs": {
    "__schema0": {
      "anyOf": [
        {
          "type": "string"
        },
        {
          "type": "number"
        },
        {
          "type": "boolean"
        },
        {
          "type": "null"
        },
        {
          "type": "array",
          "items": {
            "$ref": "#/$defs/__schema0"
          }
        },
        {
          "type": "object",
          "propertyNames": {
            "type": "string"
          },
          "additionalProperties": {
            "$ref": "#/$defs/__schema0"
          }
        }
      ]
    }
  }
}
```

#### 响应

重新加载后的插件描述。

```json
{
  "plugin_id": "greeter",
  "module_id": "./greeter.js",
  "display_name": "greeter",
  "version": null,
  "state": "active",
  "enabled": true,
  "origin": "local_module",
  "isolation": "in_process",
  "config": {},
  "dependencies": [],
  "provides": [],
  "capabilities": [],
  "manifest": null,
  "diagnostics": [],
  "metrics": {
    "load_ms": 9.1,
    "last_reload_ms": 6.4,
    "reload_count": 1,
    "invocations": 0,
    "failures": 0,
    "effect_count": 1,
    "avg_invocation_ms": null
  },
  "loaded_at": "2026-01-01T00:00:01.000Z"
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 3001 | `pluginNotFound` | 指定 plugin_id 或能力不存在。 |
| 3002 | `pluginLoadFailed` | 插件模块解析、清单校验或 apply 执行失败。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `plugin.enable`

**启用或停用插件**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`PluginDescriptor`

停用会卸载 fiber 但保留插件记录；启用会按原配置重新挂载。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "plugin_id": {
      "type": "string",
      "minLength": 1
    },
    "enabled": {
      "type": "boolean"
    }
  },
  "required": [
    "plugin_id",
    "enabled"
  ],
  "additionalProperties": false
}
```

#### 响应

更新后的插件描述（state 为 disabled 或 active）。

```json
{
  "plugin_id": "greeter",
  "module_id": "./greeter.js",
  "display_name": "greeter",
  "version": null,
  "state": "disabled",
  "enabled": false,
  "origin": "local_module",
  "isolation": "in_process",
  "config": {},
  "dependencies": [],
  "provides": [],
  "capabilities": [],
  "manifest": null,
  "diagnostics": [],
  "metrics": {
    "load_ms": 9.1,
    "last_reload_ms": null,
    "reload_count": 0,
    "invocations": 0,
    "failures": 0,
    "effect_count": 0,
    "avg_invocation_ms": null
  },
  "loaded_at": null
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 3001 | `pluginNotFound` | 指定 plugin_id 或能力不存在。 |
| 3002 | `pluginLoadFailed` | 插件模块解析、清单校验或 apply 执行失败。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `plugin.configure`

**更新插件配置**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`PluginDescriptor`

按插件导出的 Config schema 校验新配置并热替换；配置被拒绝时返回 pluginLoadFailed。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "plugin_id": {
      "type": "string",
      "minLength": 1
    },
    "config": {
      "type": "object",
      "propertyNames": {
        "type": "string"
      },
      "additionalProperties": {
        "$ref": "#/$defs/__schema0"
      }
    }
  },
  "required": [
    "plugin_id",
    "config"
  ],
  "additionalProperties": false,
  "$defs": {
    "__schema0": {
      "anyOf": [
        {
          "type": "string"
        },
        {
          "type": "number"
        },
        {
          "type": "boolean"
        },
        {
          "type": "null"
        },
        {
          "type": "array",
          "items": {
            "$ref": "#/$defs/__schema0"
          }
        },
        {
          "type": "object",
          "propertyNames": {
            "type": "string"
          },
          "additionalProperties": {
            "$ref": "#/$defs/__schema0"
          }
        }
      ]
    }
  }
}
```

#### 响应

应用新配置后的插件描述。

```json
{
  "plugin_id": "hello",
  "module_id": "./hello-schemastery.js",
  "display_name": "hello-schemastery",
  "version": null,
  "state": "active",
  "enabled": true,
  "origin": "local_module",
  "isolation": "in_process",
  "config": {
    "greeting": "Hi"
  },
  "dependencies": [],
  "provides": [],
  "capabilities": [],
  "manifest": null,
  "diagnostics": [],
  "metrics": {
    "load_ms": 8.4,
    "last_reload_ms": 5.2,
    "reload_count": 1,
    "invocations": 0,
    "failures": 0,
    "effect_count": 1,
    "avg_invocation_ms": null
  },
  "loaded_at": "2026-01-01T00:00:02.000Z"
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 3001 | `pluginNotFound` | 指定 plugin_id 或能力不存在。 |
| 3002 | `pluginLoadFailed` | 插件模块解析、清单校验或 apply 执行失败。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `plugin.capabilities.list`

**列出插件能力**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`{ capabilities: PluginCapabilityDescriptor[] }`

返回插件声明或注册的可调用能力（名称、触发词、参数），是自然语言触发与跨插件编排的索引来源。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "plugin_id": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1
        },
        {
          "type": "null"
        }
      ]
    }
  },
  "required": [
    "plugin_id"
  ],
  "additionalProperties": false
}
```

#### 响应

能力描述列表；plugin_id 为 null 时返回全部能力。

```json
{
  "capabilities": [
    {
      "capability_id": "greeter:greet",
      "plugin_id": "greeter",
      "name": "greet",
      "summary": "按名字生成问候语",
      "triggers": [
        "问候",
        "打招呼",
        "greet"
      ],
      "parameters": [
        {
          "name": "name",
          "type": "string",
          "required": true,
          "description": "要问候的人",
          "enum_values": null,
          "default": null
        }
      ],
      "tags": [
        "demo",
        "text"
      ]
    }
  ]
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `plugin.invoke`

**自然语言触发插件能力**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`PluginInvocationResult`

把自然语言请求解析为「插件 + 能力 + 参数」：意图解析（规则或 Claude）→ 参数自动适配 → 可选执行。execute=false 时只返回计划。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "text": {
      "type": "string",
      "minLength": 1
    },
    "plugin_id": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1
        },
        {
          "type": "null"
        }
      ]
    },
    "parameters": {
      "anyOf": [
        {
          "type": "object",
          "propertyNames": {
            "type": "string"
          },
          "additionalProperties": {
            "$ref": "#/$defs/__schema0"
          }
        },
        {
          "type": "null"
        }
      ]
    },
    "execute": {
      "type": "boolean"
    }
  },
  "required": [
    "text",
    "plugin_id",
    "parameters",
    "execute"
  ],
  "additionalProperties": false,
  "$defs": {
    "__schema0": {
      "anyOf": [
        {
          "type": "string"
        },
        {
          "type": "number"
        },
        {
          "type": "boolean"
        },
        {
          "type": "null"
        },
        {
          "type": "array",
          "items": {
            "$ref": "#/$defs/__schema0"
          }
        },
        {
          "type": "object",
          "propertyNames": {
            "type": "string"
          },
          "additionalProperties": {
            "$ref": "#/$defs/__schema0"
          }
        }
      ]
    }
  }
}
```

#### 响应

匹配结果、适配后的参数、计划与（可选）执行结果。

```json
{
  "request_id": "pinv_m1x2_y3z4",
  "intent": "greeter.greeter:greet",
  "confidence": 0.72,
  "matched": [
    {
      "plugin_id": "greeter",
      "capability_id": "greeter:greet",
      "confidence": 0.72,
      "matched_terms": [
        "问候"
      ]
    }
  ],
  "adapted_arguments": [
    {
      "name": "name",
      "value": "张三",
      "adapted_from": "张三",
      "confidence": 0.85
    }
  ],
  "plan": [
    {
      "step_id": "step-1",
      "plugin_id": "greeter",
      "capability_id": "greeter:greet",
      "arguments": {
        "name": "张三"
      },
      "depends_on": [],
      "rationale": "匹配 greet（置信度 0.72）"
    }
  ],
  "executed_steps": [
    {
      "step_id": "step-1",
      "plugin_id": "greeter",
      "capability_id": "greeter:greet",
      "arguments": {
        "name": "张三"
      },
      "status": "completed",
      "output": {
        "greeting": "Hello, 张三."
      },
      "error": null,
      "duration_ms": 0.4
    }
  ],
  "error": null,
  "duration_ms": 3.1
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 3001 | `pluginNotFound` | 指定 plugin_id 或能力不存在。 |
| 3004 | `pluginInvocationFailed` | 插件能力执行失败，详见 data.detail。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `plugin.orchestrate`

**跨插件智能编排**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`PluginInvocationResult`

把多目标自然语言请求拆成依赖有序的计划并执行：无数据依赖的步骤并行，声明 input 参数的步骤串接上一步输出。max_steps 限制计划长度。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "text": {
      "type": "string",
      "minLength": 1
    },
    "max_steps": {
      "type": "integer",
      "minimum": 1,
      "maximum": 10
    },
    "execute": {
      "type": "boolean"
    }
  },
  "required": [
    "text",
    "max_steps",
    "execute"
  ],
  "additionalProperties": false
}
```

#### 响应

多步计划与逐步执行结果。

```json
{
  "request_id": "pinv_a1b2_c3d4",
  "intent": "问候 name=张三 然后 统计 input=\"hello world\"",
  "confidence": 0.66,
  "matched": [
    {
      "plugin_id": "greeter",
      "capability_id": "greeter:greet",
      "confidence": 0.7,
      "matched_terms": [
        "问候"
      ]
    },
    {
      "plugin_id": "greeter",
      "capability_id": "greeter:count",
      "confidence": 0.62,
      "matched_terms": [
        "统计"
      ]
    }
  ],
  "adapted_arguments": [
    {
      "name": "name",
      "value": "张三",
      "adapted_from": "张三",
      "confidence": 0.85
    }
  ],
  "plan": [
    {
      "step_id": "step-1",
      "plugin_id": "greeter",
      "capability_id": "greeter:greet",
      "arguments": {
        "name": "张三"
      },
      "depends_on": [],
      "rationale": "匹配 greet（置信度 0.7）"
    },
    {
      "step_id": "step-2",
      "plugin_id": "greeter",
      "capability_id": "greeter:count",
      "arguments": {
        "input": "hello world"
      },
      "depends_on": [
        "step-1"
      ],
      "rationale": "匹配 count（置信度 0.62）"
    }
  ],
  "executed_steps": [
    {
      "step_id": "step-1",
      "plugin_id": "greeter",
      "capability_id": "greeter:greet",
      "arguments": {
        "name": "张三"
      },
      "status": "completed",
      "output": {
        "greeting": "Hello, 张三."
      },
      "error": null,
      "duration_ms": 0.3
    },
    {
      "step_id": "step-2",
      "plugin_id": "greeter",
      "capability_id": "greeter:count",
      "arguments": {
        "input": "hello world"
      },
      "status": "completed",
      "output": {
        "words": 2
      },
      "error": null,
      "duration_ms": 0.2
    }
  ],
  "error": null,
  "duration_ms": 4.6
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 3001 | `pluginNotFound` | 指定 plugin_id 或能力不存在。 |
| 3004 | `pluginInvocationFailed` | 插件能力执行失败，详见 data.detail。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `plugin.codegen`

**生成插件代码**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`PluginCodegenResult`

按自然语言与模板生成 dsh 插件模块源码。默认 Mock 生成器；设置 AGENT_PLUGINS_CODEGEN=codex 或提供 AGENT_PLUGINS_CODEX_CLI 时调用 Codex CLI，失败自动回退。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "prompt": {
      "type": "string",
      "minLength": 1
    },
    "kind": {
      "type": "string",
      "enum": [
        "plugin_skeleton",
        "capability",
        "hook"
      ]
    },
    "plugin_id": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1
        },
        {
          "type": "null"
        }
      ]
    },
    "inject": {
      "type": "array",
      "items": {
        "type": "string"
      }
    }
  },
  "required": [
    "prompt",
    "kind",
    "plugin_id",
    "inject"
  ],
  "additionalProperties": false
}
```

#### 响应

生成的源码、来源与静态校验结果。

```json
{
  "code": "export const name = 'orders-plugin'\nexport function apply(ctx) {}\n",
  "kind": "capability",
  "generated_by": "mock",
  "summary": "已按 capability 模板生成插件 orders-plugin",
  "validation": {
    "syntax_ok": true,
    "issues": []
  }
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 3002 | `pluginLoadFailed` | 插件模块解析、清单校验或 apply 执行失败。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `plugin.completion`

**插件能力补全**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`PluginCompletionResult`

按前缀返回插件、能力、参数与代码生成片段，供编辑器式交互使用。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "prefix": {
      "type": "string"
    },
    "plugin_id": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1
        },
        {
          "type": "null"
        }
      ]
    },
    "limit": {
      "type": "integer",
      "exclusiveMinimum": 0,
      "maximum": 100
    }
  },
  "required": [
    "prefix",
    "plugin_id",
    "limit"
  ],
  "additionalProperties": false
}
```

#### 响应

按插件注册表生成的补全项。

```json
{
  "items": [
    {
      "label": "greet",
      "kind": "capability",
      "detail": "按名字生成问候语（greeter）",
      "insert_text": "greet",
      "plugin_id": "greeter",
      "capability_id": "greeter:greet"
    }
  ],
  "source": "registry"
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `plugin.metrics`

**插件运行时指标**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`PluginRuntimeMetricsSnapshot`

返回调度器（队列、并发、p95 运行时长）与插件状态分布，用于观察多插件并行运行的健康度。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {}
}
```

#### 响应

调度器与插件聚合指标。

```json
{
  "scheduler": {
    "queued": 0,
    "running": 0,
    "completed": 12,
    "failed": 0,
    "avg_wait_ms": 1.2,
    "avg_run_ms": 8.4,
    "p95_run_ms": 14.6
  },
  "plugins": {
    "total": 3,
    "active": 2,
    "waiting": 1,
    "failed": 0,
    "disabled": 0
  },
  "concurrency_limit": 8,
  "generated_modules": 1
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `plugin.benchmark`

**运行插件性能基准**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`PluginBenchmarkReport`

在本进程实测：顺序加载 vs 调度并发加载、单能力调用延迟、串行 vs 并行编排；返回 p50/p95、吞吐与提升百分比。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "iterations": {
      "type": "integer",
      "minimum": 1,
      "maximum": 50
    },
    "plugin_count": {
      "type": "integer",
      "minimum": 2,
      "maximum": 64
    }
  },
  "required": [
    "iterations",
    "plugin_count"
  ],
  "additionalProperties": false
}
```

#### 响应

基准用例、基线与提升指标。

```json
{
  "generated_at": "2026-01-01T00:00:10.000Z",
  "suite": "agent-demo/dsh-plugin-system",
  "iterations": 5,
  "cases": [
    {
      "case_id": "plugin_load_sequential",
      "label": "顺序加载（基线）",
      "iterations": 5,
      "total_ms": 182.4,
      "p50_ms": 35.1,
      "p95_ms": 41.2,
      "throughput_per_sec": 27.4
    },
    {
      "case_id": "plugin_load_parallel",
      "label": "调度并发加载（优化）",
      "iterations": 5,
      "total_ms": 96.8,
      "p50_ms": 18.3,
      "p95_ms": 21.7,
      "throughput_per_sec": 51.6
    }
  ],
  "baseline": [
    {
      "case_id": "plugin_load_sequential",
      "p50_ms": 35.1
    }
  ],
  "improvements": [
    {
      "metric": "plugin_load_p50_ms",
      "baseline_value": 35.1,
      "optimized_value": 18.3,
      "improvement_pct": 47.9
    }
  ],
  "notes": [
    "插件数量：12；每轮用例迭代 5 次。"
  ]
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

## Thread

### `thread.list`

**列出会话线程**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`ListThreadsResult`

线程与任务一对一（thread_id === task_id）。返回左侧列表所需的标题、运行状态点、消息数与最后一条消息摘要，按 updated_at 倒序。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "workspace_root": {
      "type": [
        "string",
        "null"
      ]
    },
    "limit": {
      "anyOf": [
        {
          "type": "integer",
          "exclusiveMinimum": 0,
          "maximum": 200
        },
        {
          "type": "null"
        }
      ]
    }
  },
  "required": [
    "workspace_root",
    "limit"
  ],
  "additionalProperties": false
}
```

#### 响应

线程摘要列表；不包含消息明细，明细走 thread.get。

```json
{
  "threads": [
    {
      "thread_id": "task_abc",
      "task_id": "task_abc",
      "title": "修改 greet 函数",
      "workspace_root": "G:\\work\\demo",
      "status": "running",
      "run_state": "running",
      "message_count": 3,
      "last_message_at": "2026-01-01T00:00:02.000Z",
      "preview": "已读取 src/app.ts，准备修改 greet。",
      "engine": "real",
      "model": {
        "provider_id": "codex_cli",
        "provider_name": "Codex CLI",
        "model_id": "default",
        "model_name": "default",
        "role": "code"
      },
      "agent_session_id": "thread_9f2c",
      "created_at": "2026-01-01T00:00:00.000Z",
      "updated_at": "2026-01-01T00:00:02.000Z"
    }
  ]
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |

### `thread.create`

**创建会话线程**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`ThreadDetail`

创建一条会话线程（底层是一个 Task），可选 auto_start 立即执行第一轮。消息、工具卡与产物全部由真实执行事件产生。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "title": {
      "type": [
        "string",
        "null"
      ]
    },
    "prompt": {
      "type": "string",
      "minLength": 1
    },
    "workspace_root": {
      "type": "string",
      "minLength": 1
    },
    "permission_policy": {
      "anyOf": [
        {
          "type": "string",
          "enum": [
            "readonly",
            "ask",
            "auto_safe"
          ]
        },
        {
          "type": "null"
        }
      ]
    },
    "context": {
      "anyOf": [
        {
          "type": "array",
          "items": {
            "type": "object",
            "properties": {
              "context_id": {
                "type": "string",
                "minLength": 1
              },
              "source": {
                "type": "string",
                "enum": [
                  "clipboard",
                  "screenshot",
                  "selection",
                  "file",
                  "terminal",
                  "browser",
                  "global_input",
                  "manual"
                ]
              },
              "label": {
                "type": "string"
              },
              "mime_type": {
                "type": "string"
              },
              "created_at": {
                "type": "string",
                "minLength": 1
              },
              "content": {
                "oneOf": [
                  {
                    "type": "object",
                    "properties": {
                      "type": {
                        "type": "string",
                        "const": "text"
                      },
                      "text": {
                        "type": "string"
                      }
                    },
                    "required": [
                      "type",
                      "text"
                    ]
                  },
                  {
                    "type": "object",
                    "properties": {
                      "type": {
                        "type": "string",
                        "const": "image"
                      },
                      "mime_type": {
                        "type": "string"
                      },
                      "data_uri": {
                        "type": [
                          "string",
                          "null"
                        ]
                      },
                      "file_path": {
                        "type": [
                          "string",
                          "null"
                        ]
                      },
                      "width": {
                        "anyOf": [
                          {
                            "type": "integer",
                            "minimum": -9007199254740991,
                            "maximum": 9007199254740991
                          },
                          {
                            "type": "null"
                          }
                        ]
                      },
                      "height": {
                        "anyOf": [
                          {
                            "type": "integer",
                            "minimum": -9007199254740991,
                            "maximum": 9007199254740991
                          },
                          {
                            "type": "null"
                          }
                        ]
                      }
                    },
                    "required": [
                      "type",
                      "mime_type",
                      "data_uri",
                      "file_path",
                      "width",
                      "height"
                    ]
                  },
                  {
                    "type": "object",
                    "properties": {
                      "type": {
                        "type": "string",
                        "const": "file_ref"
                      },
                      "file_path": {
                        "type": "string"
                      },
                      "start_line": {
                        "anyOf": [
                          {
                            "type": "integer",
                            "minimum": -9007199254740991,
                            "maximum": 9007199254740991
                          },
                          {
                            "type": "null"
                          }
                        ]
                      },
                      "end_line": {
                        "anyOf": [
                          {
                            "type": "integer",
                            "minimum": -9007199254740991,
                            "maximum": 9007199254740991
                          },
                          {
                            "type": "null"
                          }
                        ]
                      },
                      "content_hash": {
                        "type": [
                          "string",
                          "null"
                        ]
                      }
                    },
                    "required": [
                      "type",
                      "file_path",
                      "start_line",
                      "end_line",
                      "content_hash"
                    ]
                  },
                  {
                    "type": "object",
                    "properties": {
                      "type": {
                        "type": "string",
                        "const": "selection"
                      },
                      "file_path": {
                        "type": "string"
                      },
                      "start_line": {
                        "type": "integer",
                        "minimum": -9007199254740991,
                        "maximum": 9007199254740991
                      },
                      "end_line": {
                        "type": "integer",
                        "minimum": -9007199254740991,
                        "maximum": 9007199254740991
                      },
                      "text": {
                        "type": "string"
                      },
                      "language": {
                        "type": [
                          "string",
                          "null"
                        ]
                      }
                    },
                    "required": [
                      "type",
                      "file_path",
                      "start_line",
                      "end_line",
                      "text",
                      "language"
                    ]
                  },
                  {
                    "type": "object",
                    "properties": {
                      "type": {
                        "type": "string",
                        "const": "terminal"
                      },
                      "command": {
                        "type": [
                          "string",
                          "null"
                        ]
                      },
                      "output": {
                        "type": "string"
                      },
                      "exit_code": {
                        "anyOf": [
                          {
                            "type": "integer",
                            "minimum": -9007199254740991,
                            "maximum": 9007199254740991
                          },
                          {
                            "type": "null"
                          }
                        ]
                      }
                    },
                    "required": [
                      "type",
                      "command",
                      "output",
                      "exit_code"
                    ]
                  }
                ]
              },
              "metadata": {
                "type": "object",
                "properties": {
                  "size_bytes": {
                    "anyOf": [
                      {
                        "type": "integer",
                        "minimum": -9007199254740991,
                        "maximum": 9007199254740991
                      },
                      {
                        "type": "null"
                      }
                    ]
                  },
                  "truncated": {
                    "type": "boolean"
                  },
                  "origin_app": {
                    "type": [
                      "string",
                      "null"
                    ]
                  },
                  "cursor": {
                    "anyOf": [
                      {
                        "type": "object",
                        "properties": {
                          "file_path": {
                            "type": "string"
                          },
                          "line": {
                            "type": "integer",
                            "minimum": -9007199254740991,
                            "maximum": 9007199254740991
                          },
                          "column": {
                            "type": "integer",
                            "minimum": -9007199254740991,
                            "maximum": 9007199254740991
                          }
                        },
                        "required": [
                          "file_path",
                          "line",
                          "column"
                        ]
                      },
                      {
                        "type": "null"
                      }
                    ]
                  },
                  "extra": {
                    "anyOf": [
                      {
                        "type": "object",
                        "propertyNames": {
                          "type": "string"
                        },
                        "additionalProperties": {
                          "$ref": "#/$defs/__schema0"
                        }
                      },
                      {
                        "type": "null"
                      }
                    ]
                  }
                },
                "required": [
                  "size_bytes",
                  "truncated",
                  "origin_app",
                  "cursor",
                  "extra"
                ]
              }
            },
            "required": [
              "context_id",
              "source",
              "label",
              "mime_type",
              "created_at",
              "content",
              "metadata"
            ]
          }
        },
        {
          "type": "null"
        }
      ]
    },
    "auto_start": {
      "type": "boolean"
    }
  },
  "required": [
    "title",
    "prompt",
    "workspace_root",
    "permission_policy",
    "context",
    "auto_start"
  ],
  "additionalProperties": false,
  "$defs": {
    "__schema0": {
      "anyOf": [
        {
          "type": "string"
        },
        {
          "type": "number"
        },
        {
          "type": "boolean"
        },
        {
          "type": "null"
        },
        {
          "type": "array",
          "items": {
            "$ref": "#/$defs/__schema0"
          }
        },
        {
          "type": "object",
          "propertyNames": {
            "type": "string"
          },
          "additionalProperties": {
            "$ref": "#/$defs/__schema0"
          }
        }
      ]
    }
  }
}
```

#### 响应

新线程的摘要、时间线与关联产物。

```json
{
  "thread": {
    "thread_id": "task_abc",
    "task_id": "task_abc",
    "title": "修改 greet 函数",
    "workspace_root": "G:\\work\\demo",
    "status": "running",
    "run_state": "running",
    "message_count": 3,
    "last_message_at": "2026-01-01T00:00:02.000Z",
    "preview": "已读取 src/app.ts，准备修改 greet。",
    "engine": "real",
    "model": {
      "provider_id": "codex_cli",
      "provider_name": "Codex CLI",
      "model_id": "default",
      "model_name": "default",
      "role": "code"
    },
    "agent_session_id": "thread_9f2c",
    "created_at": "2026-01-01T00:00:00.000Z",
    "updated_at": "2026-01-01T00:00:02.000Z"
  },
  "items": [
    {
      "kind": "message",
      "item_id": "msg_1",
      "step_id": "step_root",
      "message_id": "msg_1",
      "role": "user",
      "text": "修改 greet 函数，使返回值大写",
      "model": null,
      "created_at": "2026-01-01T00:00:00.000Z"
    },
    {
      "kind": "tool_call",
      "item_id": "node_tool",
      "step_id": "step_tool",
      "node_id": "node_tool",
      "tool_call_id": "item_1",
      "tool_name": "shell",
      "tool_kind": "shell",
      "command": "rg greet src",
      "status": "completed",
      "exit_code": 0,
      "output": "src/app.ts:3:export function greet",
      "requires_approval": false,
      "diff_stats": null,
      "created_at": "2026-01-01T00:00:03.000Z"
    },
    {
      "kind": "artifact",
      "item_id": "artifact_abc",
      "step_id": "step_tool",
      "artifact_id": "artifact_abc",
      "title": "修改 src/app.ts",
      "artifact_kind": "code_diff",
      "review_status": "in_review",
      "diff_stats": {
        "additions": 2,
        "deletions": 1,
        "files_changed": 1
      },
      "created_at": "2026-01-01T00:00:04.000Z"
    }
  ],
  "artifacts": [
    {
      "artifact_id": "artifact_abc",
      "task_id": "task_abc",
      "branch_id": "branch_main",
      "step_id": "step_tool",
      "node_id": "node_tool",
      "kind": "code_diff",
      "title": "修改 src/app.ts",
      "file_path": "src/app.ts",
      "language": "typescript",
      "origin": "agent",
      "review_status": "in_review",
      "current_revision_id": "revision_1",
      "revision_ids": [
        "revision_1"
      ],
      "created_at": "2026-01-01T00:00:02.000Z",
      "updated_at": "2026-01-01T00:00:02.000Z",
      "tags": [
        "mock",
        "diff"
      ]
    }
  ],
  "pending_permissions": []
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |
| 2001 | `engineError` | 内核执行失败，详见 data.detail。 |

### `thread.get`

**读取线程时间线**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`ThreadDetail`

返回线程摘要 + 由 Step 消息、tool 节点、Artifact 与挂起审批合成的统一时间线。未知 item kind 应被客户端忽略以兼容后续扩展。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "thread_id": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "thread_id"
  ],
  "additionalProperties": false
}
```

#### 响应

线程摘要、时间线、产物与挂起审批。

```json
{
  "thread": {
    "thread_id": "task_abc",
    "task_id": "task_abc",
    "title": "修改 greet 函数",
    "workspace_root": "G:\\work\\demo",
    "status": "running",
    "run_state": "running",
    "message_count": 3,
    "last_message_at": "2026-01-01T00:00:02.000Z",
    "preview": "已读取 src/app.ts，准备修改 greet。",
    "engine": "real",
    "model": {
      "provider_id": "codex_cli",
      "provider_name": "Codex CLI",
      "model_id": "default",
      "model_name": "default",
      "role": "code"
    },
    "agent_session_id": "thread_9f2c",
    "created_at": "2026-01-01T00:00:00.000Z",
    "updated_at": "2026-01-01T00:00:02.000Z"
  },
  "items": [
    {
      "kind": "message",
      "item_id": "msg_1",
      "step_id": "step_root",
      "message_id": "msg_1",
      "role": "user",
      "text": "修改 greet 函数，使返回值大写",
      "model": null,
      "created_at": "2026-01-01T00:00:00.000Z"
    },
    {
      "kind": "tool_call",
      "item_id": "node_tool",
      "step_id": "step_tool",
      "node_id": "node_tool",
      "tool_call_id": "item_1",
      "tool_name": "shell",
      "tool_kind": "shell",
      "command": "rg greet src",
      "status": "completed",
      "exit_code": 0,
      "output": "src/app.ts:3:export function greet",
      "requires_approval": false,
      "diff_stats": null,
      "created_at": "2026-01-01T00:00:03.000Z"
    },
    {
      "kind": "artifact",
      "item_id": "artifact_abc",
      "step_id": "step_tool",
      "artifact_id": "artifact_abc",
      "title": "修改 src/app.ts",
      "artifact_kind": "code_diff",
      "review_status": "in_review",
      "diff_stats": {
        "additions": 2,
        "deletions": 1,
        "files_changed": 1
      },
      "created_at": "2026-01-01T00:00:04.000Z"
    }
  ],
  "artifacts": [
    {
      "artifact_id": "artifact_abc",
      "task_id": "task_abc",
      "branch_id": "branch_main",
      "step_id": "step_tool",
      "node_id": "node_tool",
      "kind": "code_diff",
      "title": "修改 src/app.ts",
      "file_path": "src/app.ts",
      "language": "typescript",
      "origin": "agent",
      "review_status": "in_review",
      "current_revision_id": "revision_1",
      "revision_ids": [
        "revision_1"
      ],
      "created_at": "2026-01-01T00:00:02.000Z",
      "updated_at": "2026-01-01T00:00:02.000Z",
      "tags": [
        "mock",
        "diff"
      ]
    }
  ],
  "pending_permissions": []
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 1001 | `taskNotFound` | 指定 task_id 不存在。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `thread.send`

**发送消息并启动新一轮**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`SendThreadResult`

追加一条用户消息并启动新一轮执行；真实 Reasoner 会用线程保存的 agent_session_id 续接同一 CLI 会话。上一轮未结束时返回 1009（invalidState），需先 thread.interrupt。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "thread_id": {
      "type": "string",
      "minLength": 1
    },
    "text": {
      "type": "string",
      "minLength": 1,
      "maxLength": 40000
    },
    "permission_policy": {
      "anyOf": [
        {
          "type": "string",
          "enum": [
            "readonly",
            "ask",
            "auto_safe"
          ]
        },
        {
          "type": "null"
        }
      ]
    }
  },
  "required": [
    "thread_id",
    "text",
    "permission_policy"
  ],
  "additionalProperties": false
}
```

#### 响应

更新后的线程摘要；queued=true 表示本轮已排队。

```json
{
  "thread": {
    "thread_id": "task_abc",
    "task_id": "task_abc",
    "title": "修改 greet 函数",
    "workspace_root": "G:\\work\\demo",
    "status": "running",
    "run_state": "running",
    "message_count": 3,
    "last_message_at": "2026-01-01T00:00:02.000Z",
    "preview": "已读取 src/app.ts，准备修改 greet。",
    "engine": "real",
    "model": {
      "provider_id": "codex_cli",
      "provider_name": "Codex CLI",
      "model_id": "default",
      "model_name": "default",
      "role": "code"
    },
    "agent_session_id": "thread_9f2c",
    "created_at": "2026-01-01T00:00:00.000Z",
    "updated_at": "2026-01-01T00:00:02.000Z"
  },
  "queued": true
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 1001 | `taskNotFound` | 指定 task_id 不存在。 |
| 1009 | `invalidState` | 当前任务或节点状态不允许该操作。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |
| 2001 | `engineError` | 内核执行失败，详见 data.detail。 |

### `thread.interrupt`

**中断当前轮次**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`InterruptThreadResult`

中断当前轮次：终止真实 Reasoner 子进程，取消未完成节点与挂起审批。线程已空闲时幂等返回 interrupted=false。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "thread_id": {
      "type": "string",
      "minLength": 1
    },
    "reason": {
      "type": [
        "string",
        "null"
      ]
    }
  },
  "required": [
    "thread_id",
    "reason"
  ],
  "additionalProperties": false
}
```

#### 响应

更新后的线程摘要与是否真的发生了中断。

```json
{
  "thread": {
    "thread_id": "task_abc",
    "task_id": "task_abc",
    "title": "修改 greet 函数",
    "workspace_root": "G:\\work\\demo",
    "status": "running",
    "run_state": "running",
    "message_count": 3,
    "last_message_at": "2026-01-01T00:00:02.000Z",
    "preview": "已读取 src/app.ts，准备修改 greet。",
    "engine": "real",
    "model": {
      "provider_id": "codex_cli",
      "provider_name": "Codex CLI",
      "model_id": "default",
      "model_name": "default",
      "role": "code"
    },
    "agent_session_id": "thread_9f2c",
    "created_at": "2026-01-01T00:00:00.000Z",
    "updated_at": "2026-01-01T00:00:02.000Z"
  },
  "interrupted": true
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 1001 | `taskNotFound` | 指定 task_id 不存在。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

## Provider

### `provider.list`

**读取 Provider 节点池状态**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`ProviderSchedulerSnapshot`

返回真实 Reasoner 节点池的健康状态、负载（inflight/max_concurrency）、排队与执行指标。注册表或健康状态变化时，Core 会通过 provider.changed 推送同一份快照。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {}
}
```

#### 响应

节点快照 + 调度器指标 + 健康检查配置。

```json
{
  "generated_at": "2026-01-01T00:00:05.000Z",
  "providers": [
    {
      "provider_id": "codex_cli",
      "display_name": "Codex CLI",
      "capabilities": [
        "code",
        "review",
        "sub_agent"
      ],
      "priority": 100,
      "weight": 1,
      "max_concurrency": 2,
      "inflight": 1,
      "health": "healthy",
      "reasoner_available": true,
      "reasoner_version": "0.177.0",
      "last_probe_at": "2026-01-01T00:00:04.000Z",
      "last_error": null,
      "consecutive_failures": 0,
      "attempts": 3,
      "successes": 3,
      "failures": 0,
      "failovers": 0,
      "cancelled": 0,
      "timeouts": 0,
      "last_latency_ms": 820,
      "avg_latency_ms": 910,
      "p95_latency_ms": 1200
    }
  ],
  "metrics": {
    "queued": 0,
    "running": 1,
    "completed": 3,
    "failed": 0,
    "retried": 0,
    "failed_over": 0,
    "cancelled": 0,
    "timed_out": 0,
    "avg_wait_ms": 3,
    "p95_wait_ms": 8,
    "avg_run_ms": 910,
    "p95_run_ms": 1200
  },
  "health_check": {
    "enabled": true,
    "interval_ms": 30000,
    "last_run_at": "2026-01-01T00:00:04.000Z"
  }
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |

## MCP

### `mcp.server.list`

**MCP Server 快照列表**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`McpServerListResult`

返回注册表中全部 Server 的配置、连接状态、协商协议版本、工具清单、stderr 尾部与调用统计。列表只读，不会触发连接。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {}
}
```

#### 响应

Server 快照数组与生成时间。

```json
{
  "servers": [
    {
      "config": {
        "server_id": "filesystem",
        "display_name": "filesystem",
        "transport": "stdio",
        "command": "npx",
        "args": [
          "-y",
          "@modelcontextprotocol/server-filesystem",
          "."
        ],
        "env": {},
        "cwd": null,
        "enabled": true,
        "auto_discover_tools": true,
        "request_timeout_ms": 20000
      },
      "status": "ready",
      "protocol_version": "2024-11-05",
      "server_info": {
        "name": "filesystem",
        "version": "0.6.2"
      },
      "tools": [
        {
          "name": "read_file",
          "description": "Read a file",
          "input_schema": null
        }
      ],
      "last_error": null,
      "connected_at": "2026-12-12T10:00:00.000Z",
      "stderr_tail": [],
      "stats": {
        "calls": 3,
        "failures": 0,
        "avg_latency_ms": 42,
        "last_call_at": null
      }
    }
  ],
  "generated_at": "2026-12-12T10:05:00.000Z"
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `mcp.server.upsert`

**新增或覆盖 MCP Server 配置**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`McpServerSnapshot`

按 server_id 写入配置并持久化到 SQLite。已连接的 Server 需先 disconnect，避免半新半旧的进程状态。写入后不会自动连接。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "config": {
      "type": "object",
      "properties": {
        "server_id": {
          "type": "string",
          "minLength": 1,
          "maxLength": 64
        },
        "display_name": {
          "type": "string",
          "minLength": 1,
          "maxLength": 120
        },
        "transport": {
          "type": "string",
          "const": "stdio"
        },
        "command": {
          "type": "string",
          "minLength": 1
        },
        "args": {
          "type": "array",
          "items": {
            "type": "string"
          }
        },
        "env": {
          "type": "object",
          "propertyNames": {
            "type": "string"
          },
          "additionalProperties": {
            "type": "string"
          }
        },
        "cwd": {
          "type": [
            "string",
            "null"
          ]
        },
        "enabled": {
          "type": "boolean"
        },
        "auto_discover_tools": {
          "type": "boolean"
        },
        "request_timeout_ms": {
          "type": "integer",
          "minimum": 1000,
          "maximum": 600000
        }
      },
      "required": [
        "server_id",
        "display_name",
        "transport",
        "command",
        "args",
        "env",
        "cwd",
        "enabled",
        "auto_discover_tools",
        "request_timeout_ms"
      ],
      "additionalProperties": false
    }
  },
  "required": [
    "config"
  ],
  "additionalProperties": false
}
```

#### 响应

写入后的快照（status 通常为 stopped）。

```json
{
  "status": "stopped",
  "protocol_version": null,
  "tools": []
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `mcp.server.remove`

**删除 MCP Server**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`{ removed: boolean }`

断开连接并删除配置与统计；历史调用审计保留，便于回溯。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "server_id": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64
    }
  },
  "required": [
    "server_id"
  ],
  "additionalProperties": false
}
```

#### 响应

removed 为 true 表示配置已删除。

```json
{
  "removed": true
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 4001 | `mcpServerNotFound` | 指定 server_id 未注册。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `mcp.server.connect`

**建立 MCP stdio 连接**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`McpServerSnapshot`

以子进程方式拉起 Server，完成 initialize → notifications/initialized → tools/list 握手。子进程仅继承白名单环境变量；Windows 下通过 shell 启动 .cmd。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "server_id": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64
    }
  },
  "required": [
    "server_id"
  ],
  "additionalProperties": false
}
```

#### 响应

连接后的快照，status 为 ready 或 error。

```json
{
  "status": "ready",
  "protocol_version": "2024-11-05",
  "server_info": {
    "name": "filesystem",
    "version": "0.6.2"
  },
  "tools": [
    {
      "name": "read_file",
      "description": "Read a file",
      "input_schema": null
    }
  ]
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 4001 | `mcpServerNotFound` | 指定 server_id 未注册。 |
| 4002 | `mcpServerUnavailable` | MCP Server 未连接或子进程已退出，需先 connect。 |
| 4003 | `mcpHandshakeFailed` | initialize / tools/list 阶段失败，见快照 last_error 与 stderr_tail。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `mcp.server.disconnect`

**断开 MCP 连接**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`McpServerSnapshot`

结束子进程并清空待处理请求；配置与审计记录保留。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "server_id": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64
    }
  },
  "required": [
    "server_id"
  ],
  "additionalProperties": false
}
```

#### 响应

断开后的快照，status 为 stopped。

```json
{
  "status": "stopped",
  "connected_at": null
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 4001 | `mcpServerNotFound` | 指定 server_id 未注册。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `mcp.tool.list`

**列出 MCP 工具**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`{ server_id, tools: McpToolDescriptor[] }`

对已连接的 Server 重新执行 tools/list，支持 nextCursor 分页，最多 10 页。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "server_id": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64
    }
  },
  "required": [
    "server_id"
  ],
  "additionalProperties": false
}
```

#### 响应

工具描述数组，input_schema 原样保留对端 JSON Schema。

```json
{
  "server_id": "filesystem",
  "tools": [
    {
      "name": "read_file"
    }
  ]
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 4001 | `mcpServerNotFound` | 指定 server_id 未注册。 |
| 4002 | `mcpServerUnavailable` | MCP Server 未连接或子进程已退出，需先 connect。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `mcp.tool.call`

**调用 MCP 工具**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`McpCallRecord`

真实发起 tools/call，并把结果（截断 800 字符）与状态写入 mcp_calls 审计表。失败不会抛 RPC 错误，而是落到 status=failed 的记录里，便于批量审计。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "server_id": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64
    },
    "tool_name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 200
    },
    "arguments": {
      "type": "object",
      "propertyNames": {
        "type": "string"
      },
      "additionalProperties": {
        "$ref": "#/$defs/__schema0"
      }
    },
    "task_id": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1
        },
        {
          "type": "null"
        }
      ]
    },
    "timeout_ms": {
      "anyOf": [
        {
          "type": "integer",
          "minimum": 1000,
          "maximum": 600000
        },
        {
          "type": "null"
        }
      ]
    }
  },
  "required": [
    "server_id",
    "tool_name",
    "arguments",
    "task_id",
    "timeout_ms"
  ],
  "additionalProperties": false,
  "$defs": {
    "__schema0": {
      "anyOf": [
        {
          "type": "string"
        },
        {
          "type": "number"
        },
        {
          "type": "boolean"
        },
        {
          "type": "null"
        },
        {
          "type": "array",
          "items": {
            "$ref": "#/$defs/__schema0"
          }
        },
        {
          "type": "object",
          "propertyNames": {
            "type": "string"
          },
          "additionalProperties": {
            "$ref": "#/$defs/__schema0"
          }
        }
      ]
    }
  }
}
```

#### 响应

单次调用审计记录。

```json
{
  "call_id": "mcpcall_01",
  "server_id": "filesystem",
  "tool_name": "read_file",
  "status": "completed",
  "latency_ms": 38,
  "result_preview": "{\"content\":[{\"type\":\"text\",\"text\":\"...\"}]}"
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 4001 | `mcpServerNotFound` | 指定 server_id 未注册。 |
| 4002 | `mcpServerUnavailable` | MCP Server 未连接或子进程已退出，需先 connect。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `mcp.calls.list`

**MCP 调用审计**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`{ calls: McpCallRecord[] }`

按时间倒序返回调用记录，可按 server_id 过滤。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "server_id": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1,
          "maxLength": 64
        },
        {
          "type": "null"
        }
      ]
    },
    "limit": {
      "type": "integer",
      "minimum": 1,
      "maximum": 200
    }
  },
  "required": [
    "server_id",
    "limit"
  ],
  "additionalProperties": false
}
```

#### 响应

审计记录数组。

```json
{
  "calls": []
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

## Arena

### `arena.status`

**Arena 就绪状态**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`ArenaStatus`

把模型配置里的启用路由映射成参赛可用性：mock 恒 ready，真实 Provider 需已配置 API Key。不含任何推断。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {}
}
```

#### 响应

可用性与逐路由说明。

```json
{
  "enabled": true,
  "ready": true,
  "routes": [
    {
      "route_id": "route-code",
      "display_name": "编码 · 主力模型",
      "provider_id": "anthropic",
      "provider_kind": "anthropic",
      "model_id": "claude-sonnet",
      "ready": false,
      "reason": "Provider anthropic 尚未配置 API Key"
    }
  ],
  "reason": null
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `arena.run`

**并行运行 Arena 对比**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`ArenaRunResult`

同一 prompt 并行请求多条路由，逐条记录延迟、usage 与费用；单条失败不影响其他选手。胜出判定为「最先成功的选手」，judge_route_id 暂保留字段不做 LLM 评审。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "prompt": {
      "type": "string",
      "minLength": 1,
      "maxLength": 20000
    },
    "route_ids": {
      "minItems": 1,
      "maxItems": 8,
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1
      }
    },
    "judge_route_id": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1
        },
        {
          "type": "null"
        }
      ]
    },
    "max_output_tokens": {
      "anyOf": [
        {
          "type": "integer",
          "minimum": 16,
          "maximum": 8192
        },
        {
          "type": "null"
        }
      ]
    },
    "temperature": {
      "anyOf": [
        {
          "type": "number",
          "minimum": 0,
          "maximum": 2
        },
        {
          "type": "null"
        }
      ]
    },
    "task_id": {
      "anyOf": [
        {
          "type": "string",
          "minLength": 1
        },
        {
          "type": "null"
        }
      ]
    }
  },
  "required": [
    "prompt",
    "route_ids",
    "judge_route_id",
    "max_output_tokens",
    "temperature",
    "task_id"
  ],
  "additionalProperties": false
}
```

#### 响应

运行结果，含每位选手的文本、延迟、用量、费用与错误。

```json
{
  "run_id": "arena_01",
  "mode": "parallel",
  "prompt": "用三句话说明写前快照的价值",
  "contestants": [
    {
      "route_id": "route-chat",
      "provider_id": "mock",
      "provider_kind": "mock",
      "model_id": "mock-reasoner",
      "status": "completed",
      "text": "[mock:mock-reasoner] ...",
      "latency_ms": 120,
      "usage": null,
      "cost_usd": null,
      "error": null
    }
  ],
  "winner_route_id": "route-chat",
  "judge_note": "fastest_success"
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| 5003 | `arenaNoContestant` | 未提供任何参赛路由。 |
| 5001 | `arenaDisabled` | Arena 不可用：没有启用路由或所选路由缺少凭据。 |
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

### `arena.runs.list`

**Arena 历史运行**

- 认证：需要 `auth.authenticate` 会话
- 结果类型：`{ runs: ArenaRunResult[] }`

按完成时间倒序返回最近若干次运行，重启后仍可读取。

#### 请求参数

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "limit": {
      "type": "integer",
      "minimum": 1,
      "maximum": 100
    }
  },
  "required": [
    "limit"
  ],
  "additionalProperties": false
}
```

#### 响应

历史运行数组。

```json
{
  "runs": []
}
```

#### 错误码

| Code | Name | Description |
|---:|---|---|
| -32602 | `invalidParams` | 参数未通过 Zod 校验，data.detail.issues 包含字段级错误。 |
| -32603 | `internalError` | Core 内部异常，详见 data.reason 与日志。 |
| 1013 | `unauthorized` | 未通过本地 Bearer Token 认证，需先调用 auth.authenticate。 |

