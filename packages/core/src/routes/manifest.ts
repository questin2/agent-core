import { RPC_ERROR_CODES } from '@agent-demo/protocol'
import type {
  RouteErrorDoc,
  RouteManifest
} from './types'
import {
  arenaRunParamsSchema,
  arenaRunsListParamsSchema,
  arenaStatusParamsSchema,
  artifactCommentCreateParamsSchema,
  artifactCommentDeleteParamsSchema,
  artifactCommentReplyParamsSchema,
  artifactCommentUpdateParamsSchema,
  artifactGetParamsSchema,
  artifactListParamsSchema,
  artifactReviewDecideParamsSchema,
  artifactReviewSubmitParamsSchema,
  authAuthenticateParamsSchema,
  breakpointListParamsSchema,
  breakpointSetParamsSchema,
  createTaskParamsSchema,
  createThreadParamsSchema,
  emptyParamsSchema,
  eventsReplayParamsSchema,
  fileApprovalDecideParamsSchema,
  fileApprovalListParamsSchema,
  fileApprovalRequestParamsSchema,
  forkStepParamsSchema,
  listTasksParamsSchema,
  listThreadsParamsSchema,
  modelApiKeyDeleteParamsSchema,
  modelApiKeySetParamsSchema,
  modelApiKeyStatusParamsSchema,
  modelConfigUpdateParamsSchema,
  modelInvocationListParamsSchema,
  modelTestConnectionParamsSchema,
  modelUsageSummaryParamsSchema,
  mcpCallsListParamsSchema,
  mcpServerIdParamsSchema,
  mcpServerListParamsSchema,
  mcpServerUpsertParamsSchema,
  mcpToolCallParamsSchema,
  permissionConfigGetParamsSchema,
  permissionConfigUpdateParamsSchema,
  permissionPendingListParamsSchema,
  pluginBenchmarkParamsSchema,
  pluginCapabilitiesListParamsSchema,
  pluginCodegenParamsSchema,
  pluginCompletionParamsSchema,
  pluginConfigureParamsSchema,
  pluginEnableParamsSchema,
  pluginInspectParamsSchema,
  pluginInvokeParamsSchema,
  pluginListParamsSchema,
  pluginLoadBundleParamsSchema,
  pluginLoadParamsSchema,
  pluginOrchestrateParamsSchema,
  pluginReloadParamsSchema,
  pluginUnloadParamsSchema,
  resumeNodeParamsSchema,
  runtimeLogsListParamsSchema,
  runtimeShutdownParamsSchema,
  stepStateGetParamsSchema,
  taskCancelParamsSchema,
  taskEventsReplayParamsSchema,
  taskIdParamsSchema,
  taskInjectContextParamsSchema,
  taskPauseParamsSchema,
  taskRenameParamsSchema,
  taskResumeParamsSchema,
  taskRetryParamsSchema,
  taskStartParamsSchema,
  threadGetParamsSchema,
  threadInterruptParamsSchema,
  threadSendParamsSchema,
  workspaceReadFileParamsSchema,
  workspaceTreeParamsSchema
} from '../validation/schemas'

const ERROR_LIBRARY = {
  parseError: {
    code: RPC_ERROR_CODES.parseError,
    description: 'JSON-RPC 报文不是合法 JSON。'
  },
  invalidRequest: {
    code: RPC_ERROR_CODES.invalidRequest,
    description: 'JSON-RPC 报文结构不合法。'
  },
  methodNotFound: {
    code: RPC_ERROR_CODES.methodNotFound,
    description: '请求的 RPC 方法不存在。'
  },
  invalidParams: {
    code: RPC_ERROR_CODES.invalidParams,
    description: '参数未通过 Zod 校验，data.detail.issues 包含字段级错误。'
  },
  internalError: {
    code: RPC_ERROR_CODES.internalError,
    description: 'Core 内部异常，详见 data.reason 与日志。'
  },
  taskNotFound: {
    code: RPC_ERROR_CODES.taskNotFound,
    description: '指定 task_id 不存在。'
  },
  stepNotFound: {
    code: RPC_ERROR_CODES.stepNotFound,
    description: '指定 step_id 不存在。'
  },
  nodeNotFound: {
    code: RPC_ERROR_CODES.nodeNotFound,
    description: '指定 node_id 不存在。'
  },
  artifactNotFound: {
    code: RPC_ERROR_CODES.artifactNotFound,
    description: '指定 artifact_id 不存在。'
  },
  revisionNotFound: {
    code: RPC_ERROR_CODES.revisionNotFound,
    description: '指定 revision_id 不存在。'
  },
  commentNotFound: {
    code: RPC_ERROR_CODES.commentNotFound,
    description: '指定 comment_id 不存在。'
  },
  approvalNotFound: {
    code: RPC_ERROR_CODES.approvalNotFound,
    description: '指定审批记录不存在。'
  },
  pauseNotFound: {
    code: RPC_ERROR_CODES.pauseNotFound,
    description: '指定 pause_id 不存在或已恢复。'
  },
  invalidState: {
    code: RPC_ERROR_CODES.invalidState,
    description: '当前任务或节点状态不允许该操作。'
  },
  forkNotAllowed: {
    code: RPC_ERROR_CODES.forkNotAllowed,
    description: '当前 Step 不允许分叉。'
  },
  revisionConflict: {
    code: RPC_ERROR_CODES.revisionConflict,
    description: '模型路由配置 revision 冲突，需要重新获取最新配置。'
  },
  coreNotReady: {
    code: RPC_ERROR_CODES.coreNotReady,
    description: 'Core 尚未完成初始化或认证。'
  },
  unauthorized: {
    code: RPC_ERROR_CODES.unauthorized,
    description: '未通过本地 Bearer Token 认证，需先调用 auth.authenticate。'
  },
  engineError: {
    code: RPC_ERROR_CODES.engineError,
    description: '内核执行失败，详见 data.detail。'
  },
  pluginNotFound: {
    code: RPC_ERROR_CODES.pluginNotFound,
    description: '指定 plugin_id 或能力不存在。'
  },
  pluginLoadFailed: {
    code: RPC_ERROR_CODES.pluginLoadFailed,
    description: '插件模块解析、清单校验或 apply 执行失败。'
  },
  pluginIncompatible: {
    code: RPC_ERROR_CODES.pluginIncompatible,
    description: '插件与当前宿主版本或隔离策略不兼容。'
  },
  pluginInvocationFailed: {
    code: RPC_ERROR_CODES.pluginInvocationFailed,
    description: '插件能力执行失败，详见 data.detail。'
  },
  pluginConflict: {
    code: RPC_ERROR_CODES.pluginConflict,
    description: 'plugin_id 已被占用，需使用 plugin.reload。'
  },
  mcpServerNotFound: {
    code: RPC_ERROR_CODES.mcpServerNotFound,
    description: '指定 server_id 未注册。'
  },
  mcpServerUnavailable: {
    code: RPC_ERROR_CODES.mcpServerUnavailable,
    description: 'MCP Server 未连接或子进程已退出，需先 connect。'
  },
  mcpHandshakeFailed: {
    code: RPC_ERROR_CODES.mcpHandshakeFailed,
    description: 'initialize / tools/list 阶段失败，见快照 last_error 与 stderr_tail。'
  },
  mcpToolCallFailed: {
    code: RPC_ERROR_CODES.mcpToolCallFailed,
    description: 'tools/call 执行失败，审计记录里带 AgentError。'
  },
  arenaDisabled: {
    code: RPC_ERROR_CODES.arenaDisabled,
    description: 'Arena 不可用：没有启用路由或所选路由缺少凭据。'
  },
  arenaRunFailed: {
    code: RPC_ERROR_CODES.arenaRunFailed,
    description: 'Arena 运行失败。'
  },
  arenaNoContestant: {
    code: RPC_ERROR_CODES.arenaNoContestant,
    description: '未提供任何参赛路由。'
  }
} as const

type ErrorName = keyof typeof ERROR_LIBRARY

function errorsFor(...names: ErrorName[]): RouteErrorDoc[] {
  return names.map((name) => ({
    code: ERROR_LIBRARY[name].code,
    name,
    description: ERROR_LIBRARY[name].description
  }))
}

const AUTH_ERRORS = errorsFor('unauthorized', 'invalidParams', 'internalError')
const VALIDATED_ERRORS = errorsFor('invalidParams', 'internalError')

const taskSummaryExample = {
  task_id: 'task_abc',
  title: '修改 greet 函数',
  status: 'running',
  workspace_root: 'G:\\work\\demo',
  permission_policy: 'ask',
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:01.000Z',
  active_branch_id: 'branch_main',
  active_step_id: 'step_plan',
  branch_count: 1,
  active_model: {
    provider_id: 'mock',
    provider_name: 'Mock Provider',
    model_id: 'mock-reasoner',
    model_name: 'Mock Reasoner',
    role: 'code'
  },
  engine: 'mock',
  badges: {
    pending_approvals: 0,
    open_review_comments: 0,
    running_nodes: 1,
    failed_nodes: 0,
    artifact_count: 0
  }
}

const taskDetailExample = {
  task: taskSummaryExample,
  step_tree: {
    task_id: 'task_abc',
    root_step_id: 'step_root',
    steps: {},
    branches: {},
    active_branch_id: 'branch_main',
    active_step_id: 'step_plan',
    active_step_ids_by_branch: { branch_main: 'step_plan' },
    updated_at: '2026-01-01T00:00:01.000Z'
  },
  topology: {
    task_id: 'task_abc',
    branch_id: 'branch_main',
    nodes: [],
    edges: [],
    latest_sequence: 12,
    captured_at: '2026-01-01T00:00:01.000Z'
  },
  artifacts: [],
  pending_permissions: [],
  breakpoints: [],
  model_router_revision: 1
}

const artifactExample = {
  artifact_id: 'artifact_abc',
  task_id: 'task_abc',
  branch_id: 'branch_main',
  step_id: 'step_tool',
  node_id: 'node_tool',
  kind: 'code_diff',
  title: '修改 src/app.ts',
  file_path: 'src/app.ts',
  language: 'typescript',
  origin: 'agent',
  review_status: 'in_review',
  current_revision_id: 'revision_1',
  revision_ids: ['revision_1'],
  created_at: '2026-01-01T00:00:02.000Z',
  updated_at: '2026-01-01T00:00:02.000Z',
  tags: ['mock', 'diff']
}

const revisionExample = {
  revision_id: 'revision_1',
  artifact_id: 'artifact_abc',
  revision_number: 1,
  parent_revision_id: null,
  created_at: '2026-01-01T00:00:02.000Z',
  created_by_step_id: 'step_tool',
  title: '修改 greet 函数',
  summary: '提取中间变量并转为大写。',
  body: {
    representation: 'diff',
    diff: {
      file_path: 'src/app.ts',
      stats: { additions: 2, deletions: 1, files_changed: 1 },
      hunks: []
    }
  },
  review: {
    status: 'in_review',
    open_comment_ids: [],
    resolved_comment_ids: [],
    reviewed_at: null,
    reviewed_by: null,
    decision_note: null
  },
  model: null
}

const commentExample = {
  comment_id: 'comment_abc',
  artifact_id: 'artifact_abc',
  revision_id: 'revision_1',
  anchor: {
    target: 'diff',
    file_path: 'src/app.ts',
    hunk_id: 'hunk-1',
    side: 'new',
    start_line: 2,
    end_line: 3,
    selected_text: 'const message = ...',
    line_ids: ['new:2', 'new:3']
  },
  body: '建议补充空值保护。',
  author: { kind: 'user', display_name: 'You', avatar_uri: null },
  status: 'open',
  severity: 'issue',
  created_at: '2026-01-01T00:00:03.000Z',
  updated_at: '2026-01-01T00:00:03.000Z',
  replies: []
}

const modelConfigExample = {
  revision: 1,
  providers: [
    {
      kind: 'mock',
      provider_id: 'mock',
      display_name: 'Mock Provider',
      enabled: true,
      latency_ms: 120,
      simulate_failures: false,
      models: []
    }
  ],
  routes: [],
  default_route_id: 'route-chat',
  role_route_ids: { chat: 'route-chat' },
  node_type_overrides: {},
  arena: {
    enabled: false,
    mode: 'parallel',
    contestants: [],
    judge_route_id: null
  }
}

const threadSummaryExample = {
  thread_id: 'task_abc',
  task_id: 'task_abc',
  title: '修改 greet 函数',
  workspace_root: 'G:\\work\\demo',
  status: 'running',
  run_state: 'running',
  message_count: 3,
  last_message_at: '2026-01-01T00:00:02.000Z',
  preview: '已读取 src/app.ts，准备修改 greet。',
  engine: 'real',
  model: {
    provider_id: 'codex_cli',
    provider_name: 'Codex CLI',
    model_id: 'default',
    model_name: 'default',
    role: 'code'
  },
  agent_session_id: 'thread_9f2c',
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:02.000Z'
}

const threadDetailExample = {
  thread: threadSummaryExample,
  items: [
    {
      kind: 'message',
      item_id: 'msg_1',
      step_id: 'step_root',
      message_id: 'msg_1',
      role: 'user',
      text: '修改 greet 函数，使返回值大写',
      model: null,
      created_at: '2026-01-01T00:00:00.000Z'
    },
    {
      kind: 'tool_call',
      item_id: 'node_tool',
      step_id: 'step_tool',
      node_id: 'node_tool',
      tool_call_id: 'item_1',
      tool_name: 'shell',
      tool_kind: 'shell',
      command: 'rg greet src',
      status: 'completed',
      exit_code: 0,
      output: 'src/app.ts:3:export function greet',
      requires_approval: false,
      diff_stats: null,
      created_at: '2026-01-01T00:00:03.000Z'
    },
    {
      kind: 'artifact',
      item_id: 'artifact_abc',
      step_id: 'step_tool',
      artifact_id: 'artifact_abc',
      title: '修改 src/app.ts',
      artifact_kind: 'code_diff',
      review_status: 'in_review',
      diff_stats: { additions: 2, deletions: 1, files_changed: 1 },
      created_at: '2026-01-01T00:00:04.000Z'
    }
  ],
  artifacts: [artifactExample],
  pending_permissions: []
}

export const ROUTE_MANIFEST: RouteManifest = {
  'auth.authenticate': {
    group: 'Auth',
    summary: '本地 Bearer Token 认证',
    description:
      '校验 Electron Main 注入的本地令牌，成功后当前 stdio 会话才可调用其余受保护方法。renderer 永远不会接触该令牌。',
    auth: false,
    params: authAuthenticateParamsSchema,
    result: {
      type: 'AuthAuthenticateResult',
      description: '认证成功。session_id 用于审计，expires_at 为 null 表示进程生命周期内有效。',
      example: {
        authenticated: true,
        session_id: 'a1b2c3d4e5f6',
        expires_at: null
      }
    },
    errors: errorsFor('unauthorized', 'invalidParams', 'internalError')
  },

  'auth.status': {
    group: 'Auth',
    summary: '查询当前会话认证状态',
    description: '公开方法，用于诊断当前 stdio 会话是否已认证。',
    auth: false,
    params: emptyParamsSchema,
    result: {
      type: 'AuthSessionInfo',
      description: '当前认证状态与会话过期时间。',
      example: { authenticated: true, session_id: 'a1b2c3d4e5f6', expires_at: null }
    },
    errors: VALIDATED_ERRORS
  },

  'auth.logout': {
    group: 'Auth',
    summary: '注销当前 Core 会话',
    description:
      '立即清除当前 stdio 会话的认证状态，之后受保护方法返回 1013。重复调用幂等，不会终止 Core 进程。',
    auth: false,
    params: emptyParamsSchema,
    result: {
      type: 'AuthSessionInfo',
      description: '注销后的会话状态，authenticated 恒为 false。',
      example: { authenticated: false, session_id: null, expires_at: null }
    },
    errors: VALIDATED_ERRORS
  },

  'runtime.ping': {
    group: 'Runtime',
    summary: 'Core 存活探测',
    description: '返回 Core 版本、协议版本与当前时间。需先完成认证。',
    auth: true,
    params: emptyParamsSchema,
    result: {
      type: 'PingResult',
      description: 'pong 固定为 true。',
      example: {
        pong: true,
        now: '2026-01-01T00:00:00.000Z',
        protocol_version: '0.2.0',
        core_version: '0.1.0',
        engine: 'mock'
      }
    },
    errors: AUTH_ERRORS
  },

  'runtime.status': {
    group: 'Runtime',
    summary: '查询 Core 运行时状态',
    description: '返回 ready/busy、活跃任务、队列数量与最近错误。',
    auth: true,
    params: emptyParamsSchema,
    result: {
      type: 'RuntimeStatus',
      description: 'Core 运行时聚合状态。',
      example: {
        state: 'ready',
        engine: 'mock',
        protocol_version: '0.2.0',
        core_version: '0.1.0',
        uptime_ms: 1200,
        active_task_ids: [],
        queued_tasks: 0,
        last_error: null
      }
    },
    errors: AUTH_ERRORS
  },

  'runtime.shutdown': {
    group: 'Runtime',
    summary: '优雅关闭 Core',
    description: '返回 accepted 后关闭 JSON-RPC 连接、持久化层与进程。',
    auth: true,
    params: runtimeShutdownParamsSchema,
    result: {
      type: '{ accepted: true }',
      description: 'Core 已接受关闭请求。',
      example: { accepted: true }
    },
    errors: AUTH_ERRORS
  },

  'runtime.logs.list': {
    group: 'Runtime',
    summary: '查询运行时日志',
    description:
      '返回本会话最近的内存日志（最多 500 条），支持按级别过滤；新日志通过 runtime.log 通知实时推送。',
    auth: true,
    params: runtimeLogsListParamsSchema,
    result: {
      type: '{ logs: RuntimeLogEntry[] }',
      description: '按时间升序返回的日志条目。',
      example: {
        logs: [
          {
            log_id: 'log_1',
            level: 'info',
            scope: 'task',
            message: 'Task created',
            timestamp: '2026-01-01T00:00:00.000Z',
            data: { task_id: 'task_abc' }
          }
        ]
      }
    },
    errors: AUTH_ERRORS
  },

  'events.replay': {
    group: 'Runtime',
    summary: '跨任务事件补发（断线重连）',
    description:
      '按上次收到的 event_id 增量拉取所有任务（或指定任务）的拓扑事件，用于前端刷新、Core 重启后的状态重建。anchor_found=false 表示锚点已被裁剪，客户端应整页刷新。',
    auth: true,
    params: eventsReplayParamsSchema,
    result: {
      type: 'EventsReplayResult',
      description: '按时间升序返回的事件批次与下一页游标。',
      example: {
        events: [],
        latest_event_id: 'evt_123',
        has_more: false,
        anchor_found: true
      }
    },
    errors: AUTH_ERRORS
  },

  /* ------------------------------------------------------------------ */
  /* Thread：对话式界面的读模型，thread_id 恒等于 task_id                 */
  /* ------------------------------------------------------------------ */

  'thread.list': {
    group: 'Thread',
    summary: '列出会话线程',
    description:
      '线程与任务一对一（thread_id === task_id）。返回左侧列表所需的标题、运行状态点、消息数与最后一条消息摘要，按 updated_at 倒序。',
    auth: true,
    params: listThreadsParamsSchema,
    result: {
      type: 'ListThreadsResult',
      description: '线程摘要列表；不包含消息明细，明细走 thread.get。',
      example: { threads: [threadSummaryExample] }
    },
    errors: AUTH_ERRORS
  },

  'thread.create': {
    group: 'Thread',
    summary: '创建会话线程',
    description:
      '创建一条会话线程（底层是一个 Task），可选 auto_start 立即执行第一轮。消息、工具卡与产物全部由真实执行事件产生。',
    auth: true,
    params: createThreadParamsSchema,
    result: {
      type: 'ThreadDetail',
      description: '新线程的摘要、时间线与关联产物。',
      example: threadDetailExample
    },
    errors: errorsFor('invalidParams', 'internalError', 'unauthorized', 'engineError')
  },

  'thread.get': {
    group: 'Thread',
    summary: '读取线程时间线',
    description:
      '返回线程摘要 + 由 Step 消息、tool 节点、Artifact 与挂起审批合成的统一时间线。未知 item kind 应被客户端忽略以兼容后续扩展。',
    auth: true,
    params: threadGetParamsSchema,
    result: {
      type: 'ThreadDetail',
      description: '线程摘要、时间线、产物与挂起审批。',
      example: threadDetailExample
    },
    errors: errorsFor('taskNotFound', 'invalidParams', 'internalError', 'unauthorized')
  },

  'thread.send': {
    group: 'Thread',
    summary: '发送消息并启动新一轮',
    description:
      '追加一条用户消息并启动新一轮执行；真实 Reasoner 会用线程保存的 agent_session_id 续接同一 CLI 会话。上一轮未结束时返回 1009（invalidState），需先 thread.interrupt。',
    auth: true,
    params: threadSendParamsSchema,
    result: {
      type: 'SendThreadResult',
      description: '更新后的线程摘要；queued=true 表示本轮已排队。',
      example: { thread: threadSummaryExample, queued: true }
    },
    errors: errorsFor(
      'taskNotFound',
      'invalidState',
      'invalidParams',
      'internalError',
      'unauthorized',
      'engineError'
    )
  },

  'thread.interrupt': {
    group: 'Thread',
    summary: '中断当前轮次',
    description:
      '中断当前轮次：终止真实 Reasoner 子进程，取消未完成节点与挂起审批。线程已空闲时幂等返回 interrupted=false。',
    auth: true,
    params: threadInterruptParamsSchema,
    result: {
      type: 'InterruptThreadResult',
      description: '更新后的线程摘要与是否真的发生了中断。',
      example: { thread: threadSummaryExample, interrupted: true }
    },
    errors: errorsFor('taskNotFound', 'invalidParams', 'internalError', 'unauthorized')
  },

  'provider.list': {
    group: 'Provider',
    summary: '读取 Provider 节点池状态',
    description:
      '返回真实 Reasoner 节点池的健康状态、负载（inflight/max_concurrency）、排队与执行指标。注册表或健康状态变化时，Core 会通过 provider.changed 推送同一份快照。',
    auth: true,
    params: emptyParamsSchema,
    result: {
      type: 'ProviderSchedulerSnapshot',
      description: '节点快照 + 调度器指标 + 健康检查配置。',
      example: {
        generated_at: '2026-01-01T00:00:05.000Z',
        providers: [
          {
            provider_id: 'codex_cli',
            display_name: 'Codex CLI',
            capabilities: ['code', 'review', 'sub_agent'],
            priority: 100,
            weight: 1,
            max_concurrency: 2,
            inflight: 1,
            health: 'healthy',
            reasoner_available: true,
            reasoner_version: '0.177.0',
            last_probe_at: '2026-01-01T00:00:04.000Z',
            last_error: null,
            consecutive_failures: 0,
            attempts: 3,
            successes: 3,
            failures: 0,
            failovers: 0,
            cancelled: 0,
            timeouts: 0,
            last_latency_ms: 820,
            avg_latency_ms: 910,
            p95_latency_ms: 1200
          }
        ],
        metrics: {
          queued: 0,
          running: 1,
          completed: 3,
          failed: 0,
          retried: 0,
          failed_over: 0,
          cancelled: 0,
          timed_out: 0,
          avg_wait_ms: 3,
          p95_wait_ms: 8,
          avg_run_ms: 910,
          p95_run_ms: 1200
        },
        health_check: {
          enabled: true,
          interval_ms: 30000,
          last_run_at: '2026-01-01T00:00:04.000Z'
        }
      }
    },
    errors: AUTH_ERRORS
  },

  'workspace.info': {
    group: 'Workspace',
    summary: '工作区信息',
    description:
      '返回当前 Core 绑定的工作区根目录、是否存在、是否 git 仓库与当前分支，供前端展示项目上下文。',
    auth: true,
    params: emptyParamsSchema,
    result: {
      type: 'WorkspaceInfo',
      description: '工作区根目录元信息。',
      example: {
        root: 'G:\\work\\demo',
        name: 'demo',
        exists: true,
        is_git_repo: true,
        git_branch: 'main',
        captured_at: '2026-01-01T00:00:00.000Z'
      }
    },
    errors: AUTH_ERRORS
  },

  'workspace.tree': {
    group: 'Workspace',
    summary: '读取文件树',
    description:
      '按深度与数量上限返回工作区文件树。路径被限制在工作区根目录内；node_modules、.git、dist 等默认标记为 ignored 且不展开。',
    auth: true,
    params: workspaceTreeParamsSchema,
    result: {
      type: 'WorkspaceTreeResult',
      description: '文件树条目、是否被截断与实际扫描数量。',
      example: {
        root: 'G:\\work\\demo',
        entries: [
          {
            path: 'src',
            name: 'src',
            kind: 'directory',
            depth: 1,
            size: null,
            child_count: 3,
            ignored: false
          },
          {
            path: 'src/app.ts',
            name: 'app.ts',
            kind: 'file',
            depth: 2,
            size: 1024,
            child_count: null,
            ignored: false
          }
        ],
        truncated: false,
        scanned: 4
      }
    },
    errors: errorsFor(
      'invalidParams',
      'internalError',
      'unauthorized',
      'engineError'
    )
  },

  'workspace.readFile': {
    group: 'Workspace',
    summary: '读取工作区文件',
    description:
      '读取工作区内单个文件内容，默认上限 512KB，超过则 truncated=true。二进制文件返回 encoding=binary 且 content=null。路径越界返回 invalidParams。',
    auth: true,
    params: workspaceReadFileParamsSchema,
    result: {
      type: 'WorkspaceFileResult',
      description: '文件内容、编码判定与语言提示。',
      example: {
        root: 'G:\\work\\demo',
        path: 'src/app.ts',
        size: 128,
        encoding: 'utf8',
        language: 'typescript',
        content: 'export function greet(name: string) {\\n  return `hi ${name}`\\n}\\n',
        truncated: false,
        modified_at: '2026-01-01T00:00:00.000Z'
      }
    },
    errors: errorsFor(
      'invalidParams',
      'internalError',
      'unauthorized',
      'engineError'
    )
  },

  'task.create': {
    group: 'Task',
    summary: '创建任务/会话',
    description:
      '创建 Task 聚合根并可选自动启动 Mock 执行流。执行流会依次产生 plan、sub_agent、tool、review 节点。',
    auth: true,
    params: createTaskParamsSchema,
    result: {
      type: 'TaskDetail',
      description: '新任务的完整聚合快照。',
      example: taskDetailExample
    },
    errors: AUTH_ERRORS
  },

  'task.start': {
    group: 'Task',
    summary: '启动已排队任务',
    description:
      '仅允许 queued 状态的任务启动；从根 Step 的用户消息恢复 prompt，进入 planning 并异步执行 Mock 流程。',
    auth: true,
    params: taskStartParamsSchema,
    result: {
      type: 'TaskSummary',
      description: '启动后的任务摘要，状态为 planning。',
      example: { ...taskSummaryExample, status: 'planning' }
    },
    errors: errorsFor(
      'taskNotFound',
      'invalidState',
      'invalidParams',
      'internalError',
      'unauthorized'
    )
  },

  'task.list': {
    group: 'Task',
    summary: '分页查询任务列表',
    description: '按 workspace、状态过滤，按 updated_at 倒序返回。',
    auth: true,
    params: listTasksParamsSchema,
    result: {
      type: 'ListTasksResult',
      description: '任务摘要列表与下一页游标。',
      example: { tasks: [taskSummaryExample], next_cursor: null }
    },
    errors: AUTH_ERRORS
  },

  'task.get': {
    group: 'Task',
    summary: '获取任务完整详情',
    description: '返回 TaskSummary、StepTree、TopologySnapshot、Artifacts、待审批与断点。',
    auth: true,
    params: taskIdParamsSchema,
    result: {
      type: 'TaskDetail',
      description: '任务完整聚合快照。',
      example: taskDetailExample
    },
    errors: errorsFor('taskNotFound', 'invalidParams', 'internalError', 'unauthorized')
  },

  'task.rename': {
    group: 'Task',
    summary: '重命名任务',
    description: '更新任务标题并持久化。',
    auth: true,
    params: taskRenameParamsSchema,
    result: {
      type: 'TaskSummary',
      description: '更新后的任务摘要。',
      example: taskSummaryExample
    },
    errors: errorsFor('taskNotFound', 'invalidParams', 'internalError', 'unauthorized')
  },

  'task.cancel': {
    group: 'Task',
    summary: '取消任务',
    description:
      '取消所有定时器、挂起节点与待审批权限，任务状态置为 cancelled。已完成、失败或已取消的任务不允许再次取消。',
    auth: true,
    params: taskCancelParamsSchema,
    result: {
      type: 'TaskSummary',
      description: '取消后的任务摘要。',
      example: { ...taskSummaryExample, status: 'cancelled' }
    },
    errors: errorsFor('taskNotFound', 'invalidParams', 'internalError', 'unauthorized')
  },

  'task.pause': {
    group: 'Task',
    summary: '暂停任务',
    description:
      '当前节点执行到下一个检查点后挂起，状态置为 paused；挂起期间不产生新事件，需调用 task.resume 继续。对已结束任务返回 invalidState。',
    auth: true,
    params: taskPauseParamsSchema,
    result: {
      type: 'TaskSummary',
      description: '暂停后的任务摘要，status 为 paused。',
      example: { ...taskSummaryExample, status: 'paused' }
    },
    errors: errorsFor(
      'taskNotFound',
      'invalidState',
      'invalidParams',
      'internalError',
      'unauthorized'
    )
  },

  'task.resume': {
    group: 'Task',
    summary: '继续已暂停的任务',
    description:
      '清除暂停标记并恢复到暂停前的状态（planning / running / waiting_approval），流程从挂起点继续。对未暂停任务返回 invalidState。',
    auth: true,
    params: taskResumeParamsSchema,
    result: {
      type: 'TaskSummary',
      description: '继续后的任务摘要。',
      example: { ...taskSummaryExample, status: 'running' }
    },
    errors: errorsFor(
      'taskNotFound',
      'invalidState',
      'invalidParams',
      'internalError',
      'unauthorized'
    )
  },

  'task.retry': {
    group: 'Task',
    summary: '重跑任务',
    description:
      '仅允许 completed / failed / cancelled 的任务重跑。不传 from_step_id 时在当前分支追加新一轮执行；传 from_step_id 时等价于从该 Step 分叉重跑（新建 branch）。',
    auth: true,
    params: taskRetryParamsSchema,
    result: {
      type: 'TaskSummary',
      description: '重跑启动后的任务摘要。',
      example: { ...taskSummaryExample, status: 'planning' }
    },
    errors: errorsFor(
      'taskNotFound',
      'stepNotFound',
      'invalidState',
      'forkNotAllowed',
      'invalidParams',
      'internalError',
      'unauthorized'
    )
  },

  'task.delete': {
    group: 'Task',
    summary: '删除任务',
    description: '取消任务并从 SQLite 中级联删除所有子实体。',
    auth: true,
    params: taskIdParamsSchema,
    result: {
      type: '{ deleted: true }',
      description: '删除完成。',
      example: { deleted: true }
    },
    errors: errorsFor('taskNotFound', 'invalidParams', 'internalError', 'unauthorized')
  },

  'task.injectContext': {
    group: 'Task',
    summary: '向当前 Step 注入上下文',
    description: '把剪贴板、截图、选区等统一 ContextPayload 注入指定或当前活跃 Step。',
    auth: true,
    params: taskInjectContextParamsSchema,
    result: {
      type: 'InjectContextResult',
      description: '注入目标 Step 与成功注入的 context_id 列表。',
      example: {
        task_id: 'task_abc',
        step_id: 'step_plan',
        created_step: false,
        injected_context_ids: ['ctx_1']
      }
    },
    errors: errorsFor('taskNotFound', 'stepNotFound', 'invalidParams', 'internalError', 'unauthorized')
  },

  'task.events.replay': {
    group: 'Task',
    summary: '回放拓扑事件',
    description:
      '返回 sequence 大于 since_sequence 的事件，用于 Core 重启或 renderer 重连后的状态重建。',
    auth: true,
    params: taskEventsReplayParamsSchema,
    result: {
      type: 'TaskEventsReplayResult',
      description: '事件批次、最新 sequence 与是否被 limit 截断。',
      example: { events: [], latest_sequence: 12, truncated: false }
    },
    errors: errorsFor('taskNotFound', 'invalidParams', 'internalError', 'unauthorized')
  },

  'step.tree.get': {
    group: 'Step',
    summary: '获取 Step 树',
    description: '返回任务的全部 Step、Branch 与各分支活跃 Step。',
    auth: true,
    params: taskIdParamsSchema,
    result: {
      type: 'StepTree',
      description: '不可变 Step 树。',
      example: taskDetailExample.step_tree
    },
    errors: errorsFor('taskNotFound', 'invalidParams', 'internalError', 'unauthorized')
  },

  'step.state.get': {
    group: 'Step',
    summary: '预览历史 Step 状态',
    description:
      '返回指定 Step 的消息、快照、当时的拓扑与 Artifacts，用于时间机器回溯。',
    auth: true,
    params: stepStateGetParamsSchema,
    result: {
      type: 'StepStatePreview',
      description: '历史 Step 的只读状态。',
      example: {
        task_id: 'task_abc',
        step_id: 'step_tool',
        branch_id: 'branch_main',
        step: {},
        snapshot: null,
        topology: { nodes: [], edges: [], latest_sequence: 8 },
        artifacts: [],
        pending_approval: null,
        is_historical: true,
        can_fork: true
      }
    },
    errors: errorsFor('taskNotFound', 'stepNotFound', 'invalidParams', 'internalError', 'unauthorized')
  },

  'step.fork': {
    group: 'Step',
    summary: '从历史 Step 分叉',
    description:
      '从指定 Step 创建新分支并重新执行；parallel 模式会创建 2-8 个并行分支。历史 Step 不被改写。',
    auth: true,
    params: forkStepParamsSchema,
    result: {
      type: 'ForkStepResult',
      description: '新分支、新 Step 与当前活跃分支。',
      example: {
        task_id: 'task_abc',
        source_step_id: 'step_tool',
        branches: [],
        new_step_ids: ['step_fork'],
        active_branch_id: 'branch_fork',
        active_step_id: 'step_fork'
      }
    },
    errors: errorsFor(
      'taskNotFound',
      'stepNotFound',
      'forkNotAllowed',
      'invalidState',
      'invalidParams',
      'internalError',
      'unauthorized'
    )
  },

  'rpc.resume_node': {
    group: 'Step',
    summary: '恢复暂停节点',
    description:
      '批准、拒绝、修改参数后继续，或对断点直接 continue。批准文件写入后 MockEngine 会继续执行并生成 Diff Artifact。',
    auth: true,
    params: resumeNodeParamsSchema,
    result: {
      type: 'ResumeNodeResult',
      description: '恢复是否被接受，以及恢复后的节点状态。',
      example: {
        accepted: true,
        node: { node_id: 'node_tool', status: 'running' },
        queued_step_id: null
      }
    },
    errors: errorsFor(
      'taskNotFound',
      'nodeNotFound',
      'pauseNotFound',
      'invalidState',
      'invalidParams',
      'internalError',
      'unauthorized'
    )
  },

  'breakpoint.set': {
    group: 'Step',
    summary: '设置或取消断点',
    description: '按 node、node_type 或 step 维度设置断点；enabled=false 时移除匹配断点。',
    auth: true,
    params: breakpointSetParamsSchema,
    result: {
      type: '{ breakpoint: BreakpointConfig | null }',
      description: '新建/已存在的断点；取消时为 null。',
      example: {
        breakpoint: {
          breakpoint_id: 'breakpoint_1',
          task_id: 'task_abc',
          enabled: true,
          target: { type: 'node_type', node_id: null, node_type: 'tool', step_id: null },
          note: null,
          created_at: '2026-01-01T00:00:00.000Z'
        }
      }
    },
    errors: errorsFor('taskNotFound', 'invalidParams', 'internalError', 'unauthorized')
  },

  'breakpoint.list': {
    group: 'Step',
    summary: '列出任务断点',
    description: '返回任务当前启用的全部断点配置。',
    auth: true,
    params: breakpointListParamsSchema,
    result: {
      type: '{ breakpoints: BreakpointConfig[] }',
      description: '断点列表。',
      example: { breakpoints: [] }
    },
    errors: errorsFor('taskNotFound', 'invalidParams', 'internalError', 'unauthorized')
  },

  'permission.config.get': {
    group: 'Permission',
    summary: '获取权限策略',
    description: '返回全局 PermissionConfig；task_id 仅用于存在性校验。',
    auth: true,
    params: permissionConfigGetParamsSchema,
    result: {
      type: 'PermissionConfig',
      description: '权限策略、规则与 allowlist。',
      example: {
        default_policy: 'ask',
        rules: [],
        allowlist: { commands: ['git status'], paths: [], hosts: [] },
        workspace_root: 'G:\\work\\demo'
      }
    },
    errors: errorsFor('taskNotFound', 'invalidParams', 'internalError', 'unauthorized')
  },

  'permission.config.update': {
    group: 'Permission',
    summary: '更新权限策略',
    description: '替换全局 PermissionConfig 并持久化到 SQLite。',
    auth: true,
    params: permissionConfigUpdateParamsSchema,
    result: {
      type: 'PermissionConfig',
      description: '更新后的权限配置。',
      example: {
        default_policy: 'auto_safe',
        rules: [],
        allowlist: { commands: [], paths: [], hosts: [] },
        workspace_root: 'G:\\work\\demo'
      }
    },
    errors: errorsFor('taskNotFound', 'invalidParams', 'internalError', 'unauthorized')
  },

  'permission.pending.list': {
    group: 'Permission',
    summary: '查询待审批与审批历史',
    description: 'task_id 为 null 时返回所有任务的待审批与历史记录。',
    auth: true,
    params: permissionPendingListParamsSchema,
    result: {
      type: '{ pending: PendingPermission[]; history: ApprovalRecord[] }',
      description: '待审批请求与已决策历史。',
      example: { pending: [], history: [] }
    },
    errors: errorsFor('taskNotFound', 'invalidParams', 'internalError', 'unauthorized')
  },

  'approval.file.request': {
    group: 'Permission',
    summary: '发起文件级审批单',
    description:
      '在文件详情页直接发起审批，可关联 Artifact/Revision，并自动带上该次 Diff 的增删统计。审批单不阻塞执行链，属于变更记录的审批管理。',
    auth: true,
    params: fileApprovalRequestParamsSchema,
    result: {
      type: 'FileApprovalRecord',
      description: '创建后的审批单，status=pending。',
      example: {
        approval_id: 'approval_1',
        task_id: 'task_abc',
        file_path: 'src/auth/session.ts',
        artifact_id: 'artifact_1',
        revision_id: 'revision_1',
        diff_stats: { additions: 2, deletions: 1, files_changed: 1 },
        action_type: 'file_write',
        risk: 'moderate',
        reason: '确认 TTL 改动的发布范围',
        status: 'pending',
        requested_by: 'user',
        requested_at: '2026-01-01T00:00:00.000Z',
        decided_at: null,
        decided_by: null,
        decision_note: null
      }
    },
    errors: errorsFor(
      'taskNotFound',
      'artifactNotFound',
      'revisionNotFound',
      'invalidParams',
      'internalError',
      'unauthorized'
    )
  },

  'approval.file.list': {
    group: 'Permission',
    summary: '查询文件级审批单',
    description: '按任务、文件路径与状态过滤，按发起时间倒序返回。',
    auth: true,
    params: fileApprovalListParamsSchema,
    result: {
      type: '{ approvals: FileApprovalRecord[] }',
      description: '审批单列表。',
      example: { approvals: [] }
    },
    errors: errorsFor('taskNotFound', 'invalidParams', 'internalError', 'unauthorized')
  },

  'approval.file.decide': {
    group: 'Permission',
    summary: '批准或拒绝文件级审批单',
    description: '仅 pending 状态可决策；重复决策返回 1009 invalidState。',
    auth: true,
    params: fileApprovalDecideParamsSchema,
    result: {
      type: 'FileApprovalRecord',
      description: '决策后的审批单。',
      example: {
        approval_id: 'approval_1',
        task_id: 'task_abc',
        file_path: 'src/auth/session.ts',
        artifact_id: 'artifact_1',
        revision_id: 'revision_1',
        diff_stats: { additions: 2, deletions: 1, files_changed: 1 },
        action_type: 'file_write',
        risk: 'moderate',
        reason: '确认 TTL 改动的发布范围',
        status: 'approved',
        requested_by: 'user',
        requested_at: '2026-01-01T00:00:00.000Z',
        decided_at: '2026-01-01T00:01:00.000Z',
        decided_by: 'user',
        decision_note: null
      }
    },
    errors: errorsFor('invalidState', 'invalidParams', 'internalError', 'unauthorized')
  },

  'artifact.list': {
    group: 'Artifact',
    summary: '列出 Artifacts',
    description: '按 task、branch、step 过滤 Artifact；step_id 存在时返回该 Step 当时可见的快照。',
    auth: true,
    params: artifactListParamsSchema,
    result: {
      type: '{ artifacts: Artifact[] }',
      description: 'Artifact 摘要列表。',
      example: { artifacts: [artifactExample] }
    },
    errors: errorsFor('taskNotFound', 'stepNotFound', 'invalidParams', 'internalError', 'unauthorized')
  },

  'artifact.get': {
    group: 'Artifact',
    summary: '获取 Artifact 与评论',
    description: '返回指定 Artifact、revision 以及该 revision 下的全部行级评论。',
    auth: true,
    params: artifactGetParamsSchema,
    result: {
      type: '{ artifact: Artifact; revision: ArtifactRevision; comments: ReviewComment[] }',
      description: 'Artifact、revision 与评论线程。',
      example: {
        artifact: artifactExample,
        revision: revisionExample,
        comments: [commentExample]
      }
    },
    errors: errorsFor(
      'artifactNotFound',
      'revisionNotFound',
      'invalidParams',
      'internalError',
      'unauthorized'
    )
  },

  'artifact.comment.create': {
    group: 'Artifact',
    summary: '创建行级评论',
    description:
      '按 Unified Diff 行区间或文档行区间创建评论。UI 选中多行后提交 anchor 与 line_ids。',
    auth: true,
    params: artifactCommentCreateParamsSchema,
    result: {
      type: 'ReviewComment',
      description: '新建评论。',
      example: commentExample
    },
    errors: errorsFor(
      'artifactNotFound',
      'revisionNotFound',
      'invalidParams',
      'internalError',
      'unauthorized'
    )
  },

  'artifact.comment.reply': {
    group: 'Artifact',
    summary: '回复评论',
    description: '在指定评论下追加回复。',
    auth: true,
    params: artifactCommentReplyParamsSchema,
    result: {
      type: 'ReviewComment',
      description: '包含新回复的评论线程。',
      example: commentExample
    },
    errors: errorsFor('commentNotFound', 'invalidParams', 'internalError', 'unauthorized')
  },

  'artifact.comment.update': {
    group: 'Artifact',
    summary: '更新或解决评论',
    description: '修改评论正文、严重级别或状态（open/resolved/dismissed）。',
    auth: true,
    params: artifactCommentUpdateParamsSchema,
    result: {
      type: 'ReviewComment',
      description: '更新后的评论。',
      example: { ...commentExample, status: 'resolved' }
    },
    errors: errorsFor('commentNotFound', 'invalidParams', 'internalError', 'unauthorized')
  },

  'artifact.comment.delete': {
    group: 'Artifact',
    summary: '删除评论',
    description: '删除评论并同步 revision 的 open/resolved 评论索引。',
    auth: true,
    params: artifactCommentDeleteParamsSchema,
    result: {
      type: '{ deleted: true }',
      description: '删除完成。',
      example: { deleted: true }
    },
    errors: errorsFor('commentNotFound', 'invalidParams', 'internalError', 'unauthorized')
  },

  'artifact.review.submit': {
    group: 'Artifact',
    summary: '打包评论并发起修订',
    description:
      '把选中的行级评论打包成 ArtifactReviewSubmission，派生 Revision Agent，并生成新的 Artifact revision。',
    auth: true,
    params: artifactReviewSubmitParamsSchema,
    result: {
      type: '{ submission: ArtifactReviewSubmission; queued_step_id: StepId; queued_node_id: NodeId }',
      description: '提交快照与已排队的修订 Step/Node。',
      example: {
        submission: {
          submission_id: 'submission_1',
          task_id: 'task_abc',
          artifact_id: 'artifact_abc',
          revision_id: 'revision_1',
          intent: 'revise',
          comment_ids: ['comment_abc'],
          comments: [commentExample],
          instruction: '请根据评论修订',
          status: 'queued',
          created_at: '2026-01-01T00:00:04.000Z',
          resulting_step_id: 'step_revision'
        },
        queued_step_id: 'step_revision',
        queued_node_id: 'node_revision'
      }
    },
    errors: errorsFor(
      'taskNotFound',
      'artifactNotFound',
      'revisionNotFound',
      'invalidState',
      'invalidParams',
      'internalError',
      'unauthorized'
    )
  },

  'artifact.review.decide': {
    group: 'Artifact',
    summary: '批准或拒绝 Artifact',
    description: '记录用户审查决策并更新 Artifact/Revision 的 review_status。',
    auth: true,
    params: artifactReviewDecideParamsSchema,
    result: {
      type: '{ artifact: Artifact; revision: ArtifactRevision }',
      description: '更新后的 Artifact 与 Revision。',
      example: {
        artifact: { ...artifactExample, review_status: 'approved' },
        revision: revisionExample
      }
    },
    errors: errorsFor(
      'artifactNotFound',
      'revisionNotFound',
      'invalidParams',
      'internalError',
      'unauthorized'
    )
  },

  'model.config.get': {
    group: 'Model',
    summary: '获取多模型路由配置',
    description: '返回 providers、routes、role 映射、node_type overrides 与 Arena 配置。',
    auth: true,
    params: emptyParamsSchema,
    result: {
      type: 'ModelRouterConfig',
      description: '完整模型路由配置。',
      example: modelConfigExample
    },
    errors: AUTH_ERRORS
  },

  'model.config.update': {
    group: 'Model',
    summary: '更新多模型路由配置',
    description:
      '带乐观锁 revision 校验；成功后 revision 自增并持久化。配置若引用不存在的 provider/route/model 会被拒绝。',
    auth: true,
    params: modelConfigUpdateParamsSchema,
    result: {
      type: 'ModelRouterConfig',
      description: '更新后的模型路由配置。',
      example: { ...modelConfigExample, revision: 2 }
    },
    errors: errorsFor('revisionConflict', 'invalidParams', 'internalError', 'unauthorized')
  },

  'model.invocations.list': {
    group: 'Model',
    summary: '查询模型调用记录',
    description:
      '返回 Mock 引擎产生的模型调用记录（命中的 route/provider/model 与 token 用量），可按 task_id 过滤。',
    auth: true,
    params: modelInvocationListParamsSchema,
    result: {
      type: '{ invocations: ModelInvocationRecord[] }',
      description: '按 started_at 倒序返回的调用记录。',
      example: {
        invocations: [
          {
            invocation_id: 'invocation_1',
            task_id: 'task_abc',
            step_id: 'step_plan',
            node_id: 'node_plan',
            route_id: 'route-plan',
            provider_id: 'mock',
            model_id: 'mock-reasoner',
            status: 'completed',
            started_at: '2026-01-01T00:00:00.000Z',
            completed_at: '2026-01-01T00:00:01.000Z',
            usage: {
              input_tokens: 208,
              output_tokens: 96,
              cached_input_tokens: 0,
              total_tokens: 304,
              cost_usd: null
            },
            error: null
          }
        ]
      }
    },
    errors: errorsFor('taskNotFound', 'invalidParams', 'internalError', 'unauthorized')
  },

  'model.usage.summary': {
    group: 'Model',
    summary: '聚合模型用量与费用',
    description:
      '按任务、模型、供应商、路由或日期（UTC）聚合 token 与费用。无定价的调用不混入 cost_usd，单独计入 unpriced_invocation_count。',
    auth: true,
    params: modelUsageSummaryParamsSchema,
    result: {
      type: 'ModelUsageSummary',
      description: '合计值 + 按 group_by 分组的行（按费用、token 倒序，受 limit 截断）。',
      example: {
        group_by: 'model',
        totals: {
          invocation_count: 2,
          failed_invocation_count: 0,
          input_tokens: 480,
          output_tokens: 192,
          cached_input_tokens: 0,
          total_tokens: 672,
          cost_usd: 0,
          priced_invocation_count: 0,
          unpriced_invocation_count: 2
        },
        rows: [
          {
            key: 'mock-reasoner',
            label: 'Mock Reasoner',
            invocation_count: 2,
            failed_invocation_count: 0,
            input_tokens: 480,
            output_tokens: 192,
            cached_input_tokens: 0,
            total_tokens: 672,
            cost_usd: 0,
            priced_invocation_count: 0,
            unpriced_invocation_count: 2,
            first_invoked_at: '2026-01-01T00:00:00.000Z',
            last_invoked_at: '2026-01-01T00:00:05.000Z'
          }
        ],
        generated_at: '2026-01-01T00:00:06.000Z'
      }
    },
    errors: errorsFor('taskNotFound', 'invalidParams', 'internalError', 'unauthorized')
  },

  'model.testConnection': {
    group: 'Model',
    summary: '测试模型连通性',
    description:
      '对 Provider 发起一次最小请求（OpenAI 兼容 /chat/completions、Anthropic /messages），返回延迟与结构化错误。api_key 传 null 时使用 Core 内存中已保存的密钥；密钥不会出现在返回值与日志里。',
    auth: true,
    params: modelTestConnectionParamsSchema,
    result: {
      type: 'ModelConnectionTestResult',
      description: '测试结果；失败时 error.code 区分 missing_api_key / unauthorized / rate_limited / timeout / network_error。',
      example: {
        ok: true,
        provider_id: 'mock',
        provider_kind: 'mock',
        model_id: 'mock-reasoner',
        endpoint: 'mock://local',
        latency_ms: 0,
        http_status: null,
        error: null,
        checked_at: '2026-01-01T00:00:00.000Z'
      }
    },
    errors: errorsFor('invalidParams', 'internalError', 'unauthorized')
  },

  'model.apiKey.set': {
    group: 'Model',
    summary: '写入模型 API Key',
    description:
      '把密钥交给 Core 内存持有，按 provider 配置里的 api_key_ref 归档。Core 不落盘；持久化由 Electron 主进程的 safeStorage 钥匙串负责。返回值只含掩码。',
    auth: true,
    params: modelApiKeySetParamsSchema,
    result: {
      type: 'ModelApiKeyStatus',
      description: '写入后的密钥状态（仅掩码）。',
      example: {
        provider_id: 'openai',
        api_key_ref: 'keychain:openai',
        configured: true,
        masked_key: 'sk-1...cdef',
        updated_at: '2026-01-01T00:00:00.000Z'
      }
    },
    errors: errorsFor('invalidParams', 'internalError', 'unauthorized')
  },

  'model.apiKey.delete': {
    group: 'Model',
    summary: '移除模型 API Key',
    description: '从 Core 内存移除该 Provider 的密钥；已持久化的副本需由 Electron 侧一并删除。',
    auth: true,
    params: modelApiKeyDeleteParamsSchema,
    result: {
      type: '{ deleted: boolean }',
      description: '是否确有密钥被移除。',
      example: { deleted: true }
    },
    errors: errorsFor('invalidParams', 'internalError', 'unauthorized')
  },

  'model.apiKey.status': {
    group: 'Model',
    summary: '查询模型 API Key 状态',
    description:
      '返回各 Provider 是否已配置密钥及掩码；不传 provider_id 时返回全部 Provider。',
    auth: true,
    params: modelApiKeyStatusParamsSchema,
    result: {
      type: '{ keys: ModelApiKeyStatus[]; configured_provider_ids: string[] }',
      description: '密钥状态列表与已配置的 Provider 列表。',
      example: {
        keys: [
          {
            provider_id: 'openai',
            api_key_ref: 'keychain:openai',
            configured: true,
            masked_key: 'sk-1...cdef',
            updated_at: '2026-01-01T00:00:00.000Z'
          }
        ],
        configured_provider_ids: ['openai']
      }
    },
    errors: errorsFor('invalidParams', 'internalError', 'unauthorized')
  },

  'plugin.list': {
    group: 'Plugin',
    summary: '列出已注册插件',
    description:
      '返回当前 Core 已注册的插件描述（dsh 生命周期状态、依赖、能力、诊断与指标）。可按状态过滤，默认包含被禁用的插件。',
    auth: true,
    params: pluginListParamsSchema,
    result: {
      type: '{ plugins: PluginDescriptor[] }',
      description: '按 plugin_id 排序的插件描述列表。',
      example: {
        plugins: [
          {
            plugin_id: 'my-decoration',
            module_id: '@local/my-decoration',
            display_name: '@local/my-decoration',
            version: '1.0.0',
            state: 'active',
            enabled: true,
            origin: 'dsh_patch_row',
            isolation: 'in_process',
            config: {},
            dependencies: [],
            provides: [],
            capabilities: [],
            manifest: null,
            diagnostics: [],
            metrics: {
              load_ms: 12.4,
              last_reload_ms: null,
              reload_count: 0,
              invocations: 0,
              failures: 0,
              effect_count: 1,
              avg_invocation_ms: null
            },
            loaded_at: '2026-01-01T00:00:00.000Z'
          }
        ]
      }
    },
    errors: errorsFor('invalidParams', 'internalError', 'unauthorized')
  },

  'plugin.inspect': {
    group: 'Plugin',
    summary: '检查单个插件',
    description:
      '返回插件描述、由 Config schema 推导的配置字段（含默认值）以及贡献该插件的 dsh 组合层。',
    auth: true,
    params: pluginInspectParamsSchema,
    result: {
      type: '{ plugin: PluginDescriptor; config_fields: PluginConfigField[]; layers: PluginLayerInfo[] }',
      description: '插件详情、配置字段与组合层来源。',
      example: {
        plugin: {
          plugin_id: 'hello',
          module_id: './hello-schemastery.js',
          display_name: 'hello-schemastery',
          version: null,
          state: 'active',
          enabled: true,
          origin: 'local_module',
          isolation: 'in_process',
          config: {},
          dependencies: [],
          provides: [],
          capabilities: [],
          manifest: null,
          diagnostics: [],
          metrics: {
            load_ms: 8.2,
            last_reload_ms: null,
            reload_count: 0,
            invocations: 0,
            failures: 0,
            effect_count: 1,
            avg_invocation_ms: null
          },
          loaded_at: '2026-01-01T00:00:00.000Z'
        },
        config_fields: [
          {
            key: 'greeting',
            type: 'string',
            required: false,
            default: 'Hello',
            description: null,
            enum_values: null
          }
        ],
        layers: []
      }
    },
    errors: errorsFor('pluginNotFound', 'invalidParams', 'internalError', 'unauthorized')
  },

  'plugin.load': {
    group: 'Plugin',
    summary: '加载插件模块或 dsh 组合包',
    description:
      '按 dsh 契约加载模块：支持包名、绝对/相对路径、`data:` 内联模块与 package.json 的 dsh 清单（bundle patch 会展开为组合行）。`inject` 依赖缺失时插件停在 waiting_dependencies，不会导致 Core 失败。',
    auth: true,
    params: pluginLoadParamsSchema,
    result: {
      type: 'PluginDescriptor',
      description: '加载后的插件描述；失败时 state 为 failed 并携带诊断。',
      example: {
        plugin_id: 'greeter',
        module_id: 'G:\\work\\demo\\plugins\\greeter.js',
        display_name: 'greeter',
        version: null,
        state: 'active',
        enabled: true,
        origin: 'local_module',
        isolation: 'in_process',
        config: {},
        dependencies: [],
        provides: [],
        capabilities: [
          {
            capability_id: 'greeter:greet',
            plugin_id: 'greeter',
            name: 'greet',
            summary: '按名字生成问候语',
            triggers: ['问候', '打招呼', 'greet'],
            parameters: [
              {
                name: 'name',
                type: 'string',
                required: true,
                description: '要问候的人',
                enum_values: null,
                default: null
              }
            ],
            tags: ['demo', 'text']
          }
        ],
        manifest: null,
        diagnostics: [],
        metrics: {
          load_ms: 11.3,
          last_reload_ms: null,
          reload_count: 0,
          invocations: 0,
          failures: 0,
          effect_count: 1,
          avg_invocation_ms: null
        },
        loaded_at: '2026-01-01T00:00:00.000Z'
      }
    },
    errors: errorsFor('pluginLoadFailed', 'pluginConflict', 'invalidParams', 'internalError', 'unauthorized')
  },

  'plugin.loadBundle': {
    group: 'Plugin',
    summary: '加载 dsh 组合包',
    description:
      '加载一个声明了 `dsh.bundle.patch` 的 dsh 组合包：读取其 patch 层并把 insert 行逐条挂载；单行失败只影响该行，诊断随结果返回。',
    auth: true,
    params: pluginLoadBundleParamsSchema,
    result: {
      type: '{ plugins: PluginDescriptor[] }',
      description: '组合包展开后的插件描述列表。',
      example: {
        plugins: [
          {
            plugin_id: 'my-decoration',
            module_id: '@local/my-decoration',
            display_name: 'my-decoration',
            version: null,
            state: 'active',
            enabled: true,
            origin: 'dsh_patch_row',
            isolation: 'in_process',
            config: {},
            dependencies: [],
            provides: [],
            capabilities: [],
            manifest: null,
            diagnostics: [],
            metrics: {
              load_ms: 10.2,
              last_reload_ms: null,
              reload_count: 0,
              invocations: 0,
              failures: 0,
              effect_count: 1,
              avg_invocation_ms: null
            },
            loaded_at: '2026-01-01T00:00:00.000Z'
          }
        ]
      }
    },
    errors: errorsFor('pluginLoadFailed', 'pluginConflict', 'invalidParams', 'internalError', 'unauthorized')
  },

  'plugin.unload': {
    group: 'Plugin',
    summary: '卸载插件',
    description:
      '卸载插件并回收其全部 effect、服务与能力注册；重复卸载返回 pluginNotFound。',
    auth: true,
    params: pluginUnloadParamsSchema,
    result: {
      type: '{ unloaded: true }',
      description: '插件已卸载。',
      example: { unloaded: true }
    },
    errors: errorsFor('pluginNotFound', 'invalidParams', 'internalError', 'unauthorized')
  },

  'plugin.reload': {
    group: 'Plugin',
    summary: '重新加载插件',
    description:
      '卸载后以新配置重新挂载同一 plugin_id，并记录 reload 次数与耗时；常用于配置热替换。',
    auth: true,
    params: pluginReloadParamsSchema,
    result: {
      type: 'PluginDescriptor',
      description: '重新加载后的插件描述。',
      example: {
        plugin_id: 'greeter',
        module_id: './greeter.js',
        display_name: 'greeter',
        version: null,
        state: 'active',
        enabled: true,
        origin: 'local_module',
        isolation: 'in_process',
        config: {},
        dependencies: [],
        provides: [],
        capabilities: [],
        manifest: null,
        diagnostics: [],
        metrics: {
          load_ms: 9.1,
          last_reload_ms: 6.4,
          reload_count: 1,
          invocations: 0,
          failures: 0,
          effect_count: 1,
          avg_invocation_ms: null
        },
        loaded_at: '2026-01-01T00:00:01.000Z'
      }
    },
    errors: errorsFor('pluginNotFound', 'pluginLoadFailed', 'invalidParams', 'internalError', 'unauthorized')
  },

  'plugin.enable': {
    group: 'Plugin',
    summary: '启用或停用插件',
    description: '停用会卸载 fiber 但保留插件记录；启用会按原配置重新挂载。',
    auth: true,
    params: pluginEnableParamsSchema,
    result: {
      type: 'PluginDescriptor',
      description: '更新后的插件描述（state 为 disabled 或 active）。',
      example: {
        plugin_id: 'greeter',
        module_id: './greeter.js',
        display_name: 'greeter',
        version: null,
        state: 'disabled',
        enabled: false,
        origin: 'local_module',
        isolation: 'in_process',
        config: {},
        dependencies: [],
        provides: [],
        capabilities: [],
        manifest: null,
        diagnostics: [],
        metrics: {
          load_ms: 9.1,
          last_reload_ms: null,
          reload_count: 0,
          invocations: 0,
          failures: 0,
          effect_count: 0,
          avg_invocation_ms: null
        },
        loaded_at: null
      }
    },
    errors: errorsFor('pluginNotFound', 'pluginLoadFailed', 'invalidParams', 'internalError', 'unauthorized')
  },

  'plugin.configure': {
    group: 'Plugin',
    summary: '更新插件配置',
    description:
      '按插件导出的 Config schema 校验新配置并热替换；配置被拒绝时返回 pluginLoadFailed。',
    auth: true,
    params: pluginConfigureParamsSchema,
    result: {
      type: 'PluginDescriptor',
      description: '应用新配置后的插件描述。',
      example: {
        plugin_id: 'hello',
        module_id: './hello-schemastery.js',
        display_name: 'hello-schemastery',
        version: null,
        state: 'active',
        enabled: true,
        origin: 'local_module',
        isolation: 'in_process',
        config: { greeting: 'Hi' },
        dependencies: [],
        provides: [],
        capabilities: [],
        manifest: null,
        diagnostics: [],
        metrics: {
          load_ms: 8.4,
          last_reload_ms: 5.2,
          reload_count: 1,
          invocations: 0,
          failures: 0,
          effect_count: 1,
          avg_invocation_ms: null
        },
        loaded_at: '2026-01-01T00:00:02.000Z'
      }
    },
    errors: errorsFor('pluginNotFound', 'pluginLoadFailed', 'invalidParams', 'internalError', 'unauthorized')
  },

  'plugin.capabilities.list': {
    group: 'Plugin',
    summary: '列出插件能力',
    description:
      '返回插件声明或注册的可调用能力（名称、触发词、参数），是自然语言触发与跨插件编排的索引来源。',
    auth: true,
    params: pluginCapabilitiesListParamsSchema,
    result: {
      type: '{ capabilities: PluginCapabilityDescriptor[] }',
      description: '能力描述列表；plugin_id 为 null 时返回全部能力。',
      example: {
        capabilities: [
          {
            capability_id: 'greeter:greet',
            plugin_id: 'greeter',
            name: 'greet',
            summary: '按名字生成问候语',
            triggers: ['问候', '打招呼', 'greet'],
            parameters: [
              {
                name: 'name',
                type: 'string',
                required: true,
                description: '要问候的人',
                enum_values: null,
                default: null
              }
            ],
            tags: ['demo', 'text']
          }
        ]
      }
    },
    errors: errorsFor('invalidParams', 'internalError', 'unauthorized')
  },

  'plugin.invoke': {
    group: 'Plugin',
    summary: '自然语言触发插件能力',
    description:
      '把自然语言请求解析为「插件 + 能力 + 参数」：意图解析（规则或 Claude）→ 参数自动适配 → 可选执行。execute=false 时只返回计划。',
    auth: true,
    params: pluginInvokeParamsSchema,
    result: {
      type: 'PluginInvocationResult',
      description: '匹配结果、适配后的参数、计划与（可选）执行结果。',
      example: {
        request_id: 'pinv_m1x2_y3z4',
        intent: 'greeter.greeter:greet',
        confidence: 0.72,
        matched: [
          {
            plugin_id: 'greeter',
            capability_id: 'greeter:greet',
            confidence: 0.72,
            matched_terms: ['问候']
          }
        ],
        adapted_arguments: [
          { name: 'name', value: '张三', adapted_from: '张三', confidence: 0.85 }
        ],
        plan: [
          {
            step_id: 'step-1',
            plugin_id: 'greeter',
            capability_id: 'greeter:greet',
            arguments: { name: '张三' },
            depends_on: [],
            rationale: '匹配 greet（置信度 0.72）'
          }
        ],
        executed_steps: [
          {
            step_id: 'step-1',
            plugin_id: 'greeter',
            capability_id: 'greeter:greet',
            arguments: { name: '张三' },
            status: 'completed',
            output: { greeting: 'Hello, 张三.' },
            error: null,
            duration_ms: 0.4
          }
        ],
        error: null,
        duration_ms: 3.1
      }
    },
    errors: errorsFor('pluginNotFound', 'pluginInvocationFailed', 'invalidParams', 'internalError', 'unauthorized')
  },

  'plugin.orchestrate': {
    group: 'Plugin',
    summary: '跨插件智能编排',
    description:
      '把多目标自然语言请求拆成依赖有序的计划并执行：无数据依赖的步骤并行，声明 input 参数的步骤串接上一步输出。max_steps 限制计划长度。',
    auth: true,
    params: pluginOrchestrateParamsSchema,
    result: {
      type: 'PluginInvocationResult',
      description: '多步计划与逐步执行结果。',
      example: {
        request_id: 'pinv_a1b2_c3d4',
        intent: '问候 name=张三 然后 统计 input="hello world"',
        confidence: 0.66,
        matched: [
          { plugin_id: 'greeter', capability_id: 'greeter:greet', confidence: 0.7, matched_terms: ['问候'] },
          { plugin_id: 'greeter', capability_id: 'greeter:count', confidence: 0.62, matched_terms: ['统计'] }
        ],
        adapted_arguments: [
          { name: 'name', value: '张三', adapted_from: '张三', confidence: 0.85 }
        ],
        plan: [
          {
            step_id: 'step-1',
            plugin_id: 'greeter',
            capability_id: 'greeter:greet',
            arguments: { name: '张三' },
            depends_on: [],
            rationale: '匹配 greet（置信度 0.7）'
          },
          {
            step_id: 'step-2',
            plugin_id: 'greeter',
            capability_id: 'greeter:count',
            arguments: { input: 'hello world' },
            depends_on: ['step-1'],
            rationale: '匹配 count（置信度 0.62）'
          }
        ],
        executed_steps: [
          {
            step_id: 'step-1',
            plugin_id: 'greeter',
            capability_id: 'greeter:greet',
            arguments: { name: '张三' },
            status: 'completed',
            output: { greeting: 'Hello, 张三.' },
            error: null,
            duration_ms: 0.3
          },
          {
            step_id: 'step-2',
            plugin_id: 'greeter',
            capability_id: 'greeter:count',
            arguments: { input: 'hello world' },
            status: 'completed',
            output: { words: 2 },
            error: null,
            duration_ms: 0.2
          }
        ],
        error: null,
        duration_ms: 4.6
      }
    },
    errors: errorsFor('pluginNotFound', 'pluginInvocationFailed', 'invalidParams', 'internalError', 'unauthorized')
  },

  'plugin.codegen': {
    group: 'Plugin',
    summary: '生成插件代码',
    description:
      '按自然语言与模板生成 dsh 插件模块源码。默认 Mock 生成器；设置 AGENT_PLUGINS_CODEGEN=codex 或提供 AGENT_PLUGINS_CODEX_CLI 时调用 Codex CLI，失败自动回退。',
    auth: true,
    params: pluginCodegenParamsSchema,
    result: {
      type: 'PluginCodegenResult',
      description: '生成的源码、来源与静态校验结果。',
      example: {
        code: "export const name = 'orders-plugin'\nexport function apply(ctx) {}\n",
        kind: 'capability',
        generated_by: 'mock',
        summary: '已按 capability 模板生成插件 orders-plugin',
        validation: { syntax_ok: true, issues: [] }
      }
    },
    errors: errorsFor('pluginLoadFailed', 'invalidParams', 'internalError', 'unauthorized')
  },

  'plugin.completion': {
    group: 'Plugin',
    summary: '插件能力补全',
    description:
      '按前缀返回插件、能力、参数与代码生成片段，供编辑器式交互使用。',
    auth: true,
    params: pluginCompletionParamsSchema,
    result: {
      type: 'PluginCompletionResult',
      description: '按插件注册表生成的补全项。',
      example: {
        items: [
          {
            label: 'greet',
            kind: 'capability',
            detail: '按名字生成问候语（greeter）',
            insert_text: 'greet',
            plugin_id: 'greeter',
            capability_id: 'greeter:greet'
          }
        ],
        source: 'registry'
      }
    },
    errors: errorsFor('invalidParams', 'internalError', 'unauthorized')
  },

  'plugin.metrics': {
    group: 'Plugin',
    summary: '插件运行时指标',
    description:
      '返回调度器（队列、并发、p95 运行时长）与插件状态分布，用于观察多插件并行运行的健康度。',
    auth: true,
    params: emptyParamsSchema,
    result: {
      type: 'PluginRuntimeMetricsSnapshot',
      description: '调度器与插件聚合指标。',
      example: {
        scheduler: {
          queued: 0,
          running: 0,
          completed: 12,
          failed: 0,
          avg_wait_ms: 1.2,
          avg_run_ms: 8.4,
          p95_run_ms: 14.6
        },
        plugins: { total: 3, active: 2, waiting: 1, failed: 0, disabled: 0 },
        concurrency_limit: 8,
        generated_modules: 1
      }
    },
    errors: errorsFor('internalError', 'unauthorized')
  },

  'plugin.benchmark': {
    group: 'Plugin',
    summary: '运行插件性能基准',
    description:
      '在本进程实测：顺序加载 vs 调度并发加载、单能力调用延迟、串行 vs 并行编排；返回 p50/p95、吞吐与提升百分比。',
    auth: true,
    params: pluginBenchmarkParamsSchema,
    result: {
      type: 'PluginBenchmarkReport',
      description: '基准用例、基线与提升指标。',
      example: {
        generated_at: '2026-01-01T00:00:10.000Z',
        suite: 'agent-demo/dsh-plugin-system',
        iterations: 5,
        cases: [
          {
            case_id: 'plugin_load_sequential',
            label: '顺序加载（基线）',
            iterations: 5,
            total_ms: 182.4,
            p50_ms: 35.1,
            p95_ms: 41.2,
            throughput_per_sec: 27.4
          },
          {
            case_id: 'plugin_load_parallel',
            label: '调度并发加载（优化）',
            iterations: 5,
            total_ms: 96.8,
            p50_ms: 18.3,
            p95_ms: 21.7,
            throughput_per_sec: 51.6
          }
        ],
        baseline: [{ case_id: 'plugin_load_sequential', p50_ms: 35.1 }],
        improvements: [
          {
            metric: 'plugin_load_p50_ms',
            baseline_value: 35.1,
            optimized_value: 18.3,
            improvement_pct: 47.9
          }
        ],
        notes: ['插件数量：12；每轮用例迭代 5 次。']
      }
    },
    errors: errorsFor('invalidParams', 'internalError', 'unauthorized')
  },

  'mcp.server.list': {
    group: 'MCP',
    summary: 'MCP Server 快照列表',
    description:
      '返回注册表中全部 Server 的配置、连接状态、协商协议版本、工具清单、stderr 尾部与调用统计。列表只读，不会触发连接。',
    auth: true,
    params: mcpServerListParamsSchema,
    result: {
      type: 'McpServerListResult',
      description: 'Server 快照数组与生成时间。',
      example: {
        servers: [
          {
            config: {
              server_id: 'filesystem',
              display_name: 'filesystem',
              transport: 'stdio',
              command: 'npx',
              args: ['-y', '@modelcontextprotocol/server-filesystem', '.'],
              env: {},
              cwd: null,
              enabled: true,
              auto_discover_tools: true,
              request_timeout_ms: 20000
            },
            status: 'ready',
            protocol_version: '2024-11-05',
            server_info: { name: 'filesystem', version: '0.6.2' },
            tools: [{ name: 'read_file', description: 'Read a file', input_schema: null }],
            last_error: null,
            connected_at: '2026-12-12T10:00:00.000Z',
            stderr_tail: [],
            stats: { calls: 3, failures: 0, avg_latency_ms: 42, last_call_at: null }
          }
        ],
        generated_at: '2026-12-12T10:05:00.000Z'
      }
    },
    errors: errorsFor('internalError', 'unauthorized')
  },

  'mcp.server.upsert': {
    group: 'MCP',
    summary: '新增或覆盖 MCP Server 配置',
    description:
      '按 server_id 写入配置并持久化到 SQLite。已连接的 Server 需先 disconnect，避免半新半旧的进程状态。写入后不会自动连接。',
    auth: true,
    params: mcpServerUpsertParamsSchema,
    result: {
      type: 'McpServerSnapshot',
      description: '写入后的快照（status 通常为 stopped）。',
      example: { status: 'stopped', protocol_version: null, tools: [] }
    },
    errors: errorsFor('invalidParams', 'internalError', 'unauthorized')
  },

  'mcp.server.remove': {
    group: 'MCP',
    summary: '删除 MCP Server',
    description: '断开连接并删除配置与统计；历史调用审计保留，便于回溯。',
    auth: true,
    params: mcpServerIdParamsSchema,
    result: {
      type: '{ removed: boolean }',
      description: 'removed 为 true 表示配置已删除。',
      example: { removed: true }
    },
    errors: errorsFor('mcpServerNotFound', 'internalError', 'unauthorized')
  },

  'mcp.server.connect': {
    group: 'MCP',
    summary: '建立 MCP stdio 连接',
    description:
      '以子进程方式拉起 Server，完成 initialize → notifications/initialized → tools/list 握手。子进程仅继承白名单环境变量；Windows 下通过 shell 启动 .cmd。',
    auth: true,
    params: mcpServerIdParamsSchema,
    result: {
      type: 'McpServerSnapshot',
      description: '连接后的快照，status 为 ready 或 error。',
      example: {
        status: 'ready',
        protocol_version: '2024-11-05',
        server_info: { name: 'filesystem', version: '0.6.2' },
        tools: [{ name: 'read_file', description: 'Read a file', input_schema: null }]
      }
    },
    errors: errorsFor(
      'mcpServerNotFound',
      'mcpServerUnavailable',
      'mcpHandshakeFailed',
      'invalidParams',
      'unauthorized'
    )
  },

  'mcp.server.disconnect': {
    group: 'MCP',
    summary: '断开 MCP 连接',
    description: '结束子进程并清空待处理请求；配置与审计记录保留。',
    auth: true,
    params: mcpServerIdParamsSchema,
    result: {
      type: 'McpServerSnapshot',
      description: '断开后的快照，status 为 stopped。',
      example: { status: 'stopped', connected_at: null }
    },
    errors: errorsFor('mcpServerNotFound', 'internalError', 'unauthorized')
  },

  'mcp.tool.list': {
    group: 'MCP',
    summary: '列出 MCP 工具',
    description: '对已连接的 Server 重新执行 tools/list，支持 nextCursor 分页，最多 10 页。',
    auth: true,
    params: mcpServerIdParamsSchema,
    result: {
      type: '{ server_id, tools: McpToolDescriptor[] }',
      description: '工具描述数组，input_schema 原样保留对端 JSON Schema。',
      example: { server_id: 'filesystem', tools: [{ name: 'read_file' }] }
    },
    errors: errorsFor(
      'mcpServerNotFound',
      'mcpServerUnavailable',
      'internalError',
      'unauthorized'
    )
  },

  'mcp.tool.call': {
    group: 'MCP',
    summary: '调用 MCP 工具',
    description:
      '真实发起 tools/call，并把结果（截断 800 字符）与状态写入 mcp_calls 审计表。失败不会抛 RPC 错误，而是落到 status=failed 的记录里，便于批量审计。',
    auth: true,
    params: mcpToolCallParamsSchema,
    result: {
      type: 'McpCallRecord',
      description: '单次调用审计记录。',
      example: {
        call_id: 'mcpcall_01',
        server_id: 'filesystem',
        tool_name: 'read_file',
        status: 'completed',
        latency_ms: 38,
        result_preview: '{"content":[{"type":"text","text":"..."}]}'
      }
    },
    errors: errorsFor('mcpServerNotFound', 'mcpServerUnavailable', 'invalidParams', 'unauthorized')
  },

  'mcp.calls.list': {
    group: 'MCP',
    summary: 'MCP 调用审计',
    description: '按时间倒序返回调用记录，可按 server_id 过滤。',
    auth: true,
    params: mcpCallsListParamsSchema,
    result: {
      type: '{ calls: McpCallRecord[] }',
      description: '审计记录数组。',
      example: { calls: [] }
    },
    errors: errorsFor('invalidParams', 'internalError', 'unauthorized')
  },

  'arena.status': {
    group: 'Arena',
    summary: 'Arena 就绪状态',
    description:
      '把模型配置里的启用路由映射成参赛可用性：mock 恒 ready，真实 Provider 需已配置 API Key。不含任何推断。',
    auth: true,
    params: arenaStatusParamsSchema,
    result: {
      type: 'ArenaStatus',
      description: '可用性与逐路由说明。',
      example: {
        enabled: true,
        ready: true,
        routes: [
          {
            route_id: 'route-code',
            display_name: '编码 · 主力模型',
            provider_id: 'anthropic',
            provider_kind: 'anthropic',
            model_id: 'claude-sonnet',
            ready: false,
            reason: 'Provider anthropic 尚未配置 API Key'
          }
        ],
        reason: null
      }
    },
    errors: errorsFor('internalError', 'unauthorized')
  },

  'arena.run': {
    group: 'Arena',
    summary: '并行运行 Arena 对比',
    description:
      '同一 prompt 并行请求多条路由，逐条记录延迟、usage 与费用；单条失败不影响其他选手。胜出判定为「最先成功的选手」，judge_route_id 暂保留字段不做 LLM 评审。',
    auth: true,
    params: arenaRunParamsSchema,
    result: {
      type: 'ArenaRunResult',
      description: '运行结果，含每位选手的文本、延迟、用量、费用与错误。',
      example: {
        run_id: 'arena_01',
        mode: 'parallel',
        prompt: '用三句话说明写前快照的价值',
        contestants: [
          {
            route_id: 'route-chat',
            provider_id: 'mock',
            provider_kind: 'mock',
            model_id: 'mock-reasoner',
            status: 'completed',
            text: '[mock:mock-reasoner] ...',
            latency_ms: 120,
            usage: null,
            cost_usd: null,
            error: null
          }
        ],
        winner_route_id: 'route-chat',
        judge_note: 'fastest_success'
      }
    },
    errors: errorsFor(
      'arenaNoContestant',
      'arenaDisabled',
      'invalidParams',
      'internalError',
      'unauthorized'
    )
  },

  'arena.runs.list': {
    group: 'Arena',
    summary: 'Arena 历史运行',
    description: '按完成时间倒序返回最近若干次运行，重启后仍可读取。',
    auth: true,
    params: arenaRunsListParamsSchema,
    result: {
      type: '{ runs: ArenaRunResult[] }',
      description: '历史运行数组。',
      example: { runs: [] }
    },
    errors: errorsFor('invalidParams', 'internalError', 'unauthorized')
  }
}
