import type {
  AgentError,
  AgentProfile,
  ApprovalId,
  ApprovalRecord,
  Artifact,
  ArtifactId,
  ArtifactRevision,
  ArtifactReviewSubmission,
  BranchId,
  BreakpointConfig,
  CommentId,
  ContextPayload,
  CoreEngineKind,
  CreateTaskParams,
  DiffStats,
  EventsReplayParams,
  EventsReplayResult,
  FileApprovalRecord,
  FileApprovalStatus,
  ForkStepParams,
  ForkStepResult,
  InjectContextResult,
  JsonValue,
  ListTasksParams,
  ListTasksResult,
  MockEngineOptions,
  ModelApiKeyStatus,
  ModelBadge,
  ModelConnectionTestResult,
  ModelInvocationRecord,
  ModelProviderConfig,
  ModelRouteRole,
  ModelRouterConfig,
  ModelUsageGroupBy,
  ModelUsageSummary,
  NodeId,
  NodePauseInfo,
  NodeResumeAction,
  NotificationMethod,
  NotificationMethodMap,
  PauseId,
  PendingPermission,
  PermissionAction,
  PermissionConfig,
  PermissionPreview,
  PlanDocument,
  ProviderSchedulerSnapshot,
  ResumeNodeParams,
  ResumeNodeResult,
  ReviewAnchor,
  ReviewComment,
  ReviewCommentSeverity,
  ReviewCommentStatus,
  ReviewReport,
  RpcParams,
  RuntimeLogEntry,
  SetBreakpointParams,
  SnapshotHash,
  StateSnapshot,
  StepBranch,
  StepId,
  StepKind,
  StepMessage,
  StepNode,
  StepStatePreview,
  StepStatus,
  StepTree,
  TaskDetail,
  TaskEventsReplayResult,
  TaskId,
  TaskSummary,
  TaskStatus,
  ThreadDetail,
  ThreadId,
  ThreadMessageItem,
  ThreadRunState,
  ThreadSummary,
  ThreadTimelineItem,
  ToolCall,
  ToolResult,
  TokenUsage,
  TopologyEdge,
  TopologyEvent,
  TopologyNode,
  TopologyNodeStatus,
  TopologyNodeType,
  TopologySnapshot,
  UnifiedDiff,
  WorkspaceFileResult,
  WorkspaceInfo,
  WorkspaceTreeResult
} from '@agent-demo/protocol'
import { PROTOCOL_VERSION, RPC_ERROR_CODES } from '@agent-demo/protocol'
import {
  artifactNotFound,
  commentNotFound,
  CoreRpcError,
  forkNotAllowed,
  invalidParams,
  invalidState,
  nodeNotFound,
  revisionNotFound,
  stepNotFound,
  taskNotFound
} from '../jsonrpc/errors'
import { clamp, createId, hashString, nowIso, sleep } from '../utils/id'
import {
  createDefaultModelRouterConfig,
  createMockDiff,
  createMockPlan,
  createMockSnapshot,
  createReviewState,
  DEFAULT_MOCK_OPTIONS,
  renderPlanMarkdown
} from './fixtures'
import { resolveModelRoute, toModelBadge, validateModelRouterConfig } from './model-router'
import { probeModelProvider } from './model-probe'
import { summarizeModelUsage } from './model-usage'
import { evaluatePermission, normalizePermissionConfig } from './permission-policy'
import { MemorySecretStore, resolveApiKeyRef } from '../secrets/memory-secret-store'
import {
  describeWorkspace,
  readWorkspaceFile,
  readWorkspaceTree,
  WorkspacePathError
} from '../workspace/files'
import type { Reasoner, ReasonerEvent } from '../reasoner/types'
import {
  isProviderSchedulerEvent,
  type ProviderScheduler,
  type ProviderSchedulerEvent
} from '../reasoner/provider-scheduler'

export type CoreNotifier = <M extends NotificationMethod>(
  method: M,
  params: NotificationMethodMap[M]
) => void

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never
type TopologyEventInput = DistributiveOmit<
  TopologyEvent,
  'event_id' | 'task_id' | 'sequence' | 'timestamp'
>

/** 调度器自身事件（非 Reasoner 事件）。 */
type SchedulerNotice = Extract<
  ProviderSchedulerEvent,
  { type: 'provider.selected' | 'provider.retry' }
>

/** 终态任务不再接受暂停 / 重跑等生命周期操作。 */
function isTerminalStatus(status: TaskStatus): boolean {
  return status === 'completed' || status === 'failed' || status === 'cancelled'
}

import type { TaskRecord } from '../domain/task-record'
import type { TaskPersistence } from '../domain/persistence'

export interface MockEngineDeps {
  notify: CoreNotifier
  workspaceRoot: string
  coreVersion: string
  persistence: TaskPersistence
  /** 可注入的 fetch，便于在测试里替掉真实网络请求。 */
  fetchImpl?: typeof fetch
  /**
   * 真实 Reasoner。为 null 时走内置 Mock 脚本流程；
   * 注入后 runMainFlow 会改走真实 CLI 事件流，任务结果完全来自真实执行。
   */
  reasoner?: Reasoner | null
  /**
   * 真实执行使用的 Provider 调度器。
   * 注入后由节点池负责选点、排队、重试与故障转移，Reasoner 抽象保持不变。
   */
  providerScheduler?: ProviderScheduler | null
}

export class MockEngine {
  private readonly tasks = new Map<TaskId, TaskRecord>()
  /** 文件级审批单：与任务内 PendingPermission 相互独立，不阻塞执行链。 */
  private readonly fileApprovals = new Map<string, FileApprovalRecord>()
  private readonly startedAt = Date.now()
  private readonly notify: CoreNotifier
  private readonly workspaceRoot: string
  private readonly coreVersion: string
  private readonly persistence: TaskPersistence
  private readonly fetchImpl: typeof fetch
  private readonly reasoner: Reasoner | null
  private readonly providerScheduler: ProviderScheduler | null
  /** 运行中的真实 Reasoner 控制器，用于把 task.cancel 传递到子进程。 */
  private readonly reasonerControllers = new Map<TaskId, AbortController>()
  /** API Key 只驻留内存；Electron 主进程负责钥匙串持久化与 ready 后回灌。 */
  private readonly secretStore = new MemorySecretStore()

  private permissionConfig: PermissionConfig
  private modelConfig: ModelRouterConfig
  private lastError: AgentError | null = null
  private readonly runtimeLogs: RuntimeLogEntry[] = []
  private runtimeStatusSignature = ''

  constructor(deps: MockEngineDeps) {
    this.notify = deps.notify
    this.workspaceRoot = deps.workspaceRoot
    this.coreVersion = deps.coreVersion
    this.persistence = deps.persistence
    this.fetchImpl = deps.fetchImpl ?? fetch
    this.reasoner = deps.reasoner ?? null
    this.providerScheduler = deps.providerScheduler ?? null

    const loaded = this.persistence.loadAll()
    for (const task of loaded.tasks) {
      this.tasks.set(task.summary.task_id, task)
    }
    for (const record of this.persistence.loadFileApprovals()) {
      this.fileApprovals.set(record.approval_id, record)
    }

    this.permissionConfig = loaded.config?.permission
      ? normalizePermissionConfig(loaded.config.permission, deps.workspaceRoot)
      : {
          default_policy: 'ask',
          rules: [],
          allowlist: {
            commands: ['git status', 'git diff', 'ls', 'dir'],
            paths: [deps.workspaceRoot],
            hosts: []
          },
          workspace_root: deps.workspaceRoot,
          auto_approve_rules: [],
          exemptions: []
        }
    this.modelConfig = loaded.config?.modelRouter ?? createDefaultModelRouterConfig()
    this.recoverInterruptedTasks()
  }

  /** 注入真实 Reasoner 后引擎语义变为 real，握手与任务摘要都据此标注。 */
  private get engineKind(): CoreEngineKind {
    return this.reasoner ? 'real' : 'mock'
  }

  ping(): {
    pong: true
    now: string
    protocol_version: string
    core_version: string
    engine: CoreEngineKind
  } {
    return {
      pong: true,
      now: nowIso(),
      protocol_version: PROTOCOL_VERSION,
      core_version: this.coreVersion,
      engine: this.engineKind
    }
  }

  getRuntimeStatus(): {
    state: 'ready' | 'busy'
    engine: CoreEngineKind
    protocol_version: string
    core_version: string
    uptime_ms: number
    active_task_ids: TaskId[]
    queued_tasks: number
    last_error: AgentError | null
  } {
    const activeStatuses: TaskStatus[] = ['planning', 'running', 'paused', 'waiting_approval']
    const active_task_ids = [...this.tasks.values()]
      .filter((task) => activeStatuses.includes(task.summary.status))
      .map((task) => task.summary.task_id)
    const queued_tasks = [...this.tasks.values()].filter(
      (task) => task.summary.status === 'queued'
    ).length

    return {
      state: active_task_ids.length > 0 ? 'busy' : 'ready',
      engine: this.engineKind,
      protocol_version: PROTOCOL_VERSION,
      core_version: this.coreVersion,
      uptime_ms: Date.now() - this.startedAt,
      active_task_ids,
      queued_tasks,
      last_error: this.lastError
    }
  }

  /** Provider 节点池快照；未注入调度器时返回空池，接口形状保持一致。 */
  listProviders(): ProviderSchedulerSnapshot {
    if (this.providerScheduler) {
      return this.providerScheduler.getSnapshot()
    }
    return {
      generated_at: nowIso(),
      providers: [],
      metrics: {
        queued: 0,
        running: 0,
        completed: 0,
        failed: 0,
        retried: 0,
        failed_over: 0,
        cancelled: 0,
        timed_out: 0,
        avg_wait_ms: 0,
        p95_wait_ms: 0,
        avg_run_ms: 0,
        p95_run_ms: 0
      },
      health_check: { enabled: false, interval_ms: 0, last_run_at: null }
    }
  }

  listRuntimeLogs(params: RpcParams<'runtime.logs.list'>): {
    logs: RuntimeLogEntry[]
  } {
    const filtered = params.level
      ? this.runtimeLogs.filter((entry) => entry.level === params.level)
      : this.runtimeLogs
    const limit = params.limit && params.limit > 0 ? params.limit : 200
    return { logs: filtered.slice(-limit) }
  }

  /** 记录运行时日志并实时推送给 UI，最多保留最近 500 条。 */
  recordRuntimeLog(
    level: RuntimeLogEntry['level'],
    scope: string,
    message: string,
    data: JsonValue | null = null
  ): RuntimeLogEntry {
    const entry: RuntimeLogEntry = {
      log_id: createId('log'),
      level,
      scope,
      message,
      timestamp: nowIso(),
      data
    }

    this.runtimeLogs.push(entry)
    if (this.runtimeLogs.length > 500) {
      this.runtimeLogs.shift()
    }
    this.notify('runtime.log', entry)
    return entry
  }

  listModelInvocations(params: RpcParams<'model.invocations.list'>): {
    invocations: ModelInvocationRecord[]
  } {
    const tasks = params.task_id
      ? [this.requireTask(params.task_id)]
      : [...this.tasks.values()]
    const invocations = tasks
      .flatMap((task) => [...task.modelInvocations.values()])
      .sort((left, right) => right.started_at.localeCompare(left.started_at))
    const limit = params.limit && params.limit > 0 ? params.limit : 200

    return { invocations: invocations.slice(0, limit) }
  }

  /** 聚合 token 用量与费用，供设置页“用量与费用”面板使用。 */
  summarizeModelUsage(params: RpcParams<'model.usage.summary'>): ModelUsageSummary {
    const tasks = params.task_id
      ? [this.requireTask(params.task_id)]
      : [...this.tasks.values()]
    const invocations = tasks.flatMap((task) => [...task.modelInvocations.values()])
    const titles = new Map(
      tasks.map((task) => [task.summary.task_id, task.summary.title])
    )

    return summarizeModelUsage(invocations, params, (groupBy, key) =>
      this.resolveUsageLabel(groupBy, key, titles)
    )
  }

  private resolveUsageLabel(
    groupBy: ModelUsageGroupBy,
    key: string,
    taskTitles: Map<string, string>
  ): string | null {
    switch (groupBy) {
      case 'task':
        return taskTitles.get(key) ?? null
      case 'provider':
        return (
          this.modelConfig.providers.find(
            (provider) => provider.provider_id === key
          )?.display_name ?? null
        )
      case 'route':
        return (
          this.modelConfig.routes.find((route) => route.route_id === key)
            ?.display_name ?? null
        )
      case 'model': {
        for (const provider of this.modelConfig.providers) {
          const model = provider.models.find((item) => item.model_id === key)
          if (model) {
            return model.display_name
          }
        }
        return null
      }
      case 'day':
        return key
    }
  }

  /** 把 API Key 交给 Core 内存持有；明文不落盘、不进日志。 */
  setModelApiKey(params: RpcParams<'model.apiKey.set'>): ModelApiKeyStatus {
    const provider = this.requireModelProvider(params.provider_id)
    const apiKeyRef = resolveApiKeyRef(provider)
    this.secretStore.set(provider.provider_id, apiKeyRef, params.api_key)
    this.recordRuntimeLog('info', 'model', 'API Key 已写入 Core 内存', {
      provider_id: provider.provider_id,
      api_key_ref: apiKeyRef
    })
    return this.secretStore.describe(provider.provider_id, apiKeyRef)
  }

  deleteModelApiKey(params: RpcParams<'model.apiKey.delete'>): { deleted: boolean } {
    const provider = this.requireModelProvider(params.provider_id)
    const deleted = this.secretStore.deleteByProvider(provider.provider_id)
    this.recordRuntimeLog('warn', 'model', 'API Key 已从 Core 内存移除', {
      provider_id: provider.provider_id,
      deleted
    })
    return { deleted }
  }

  getModelApiKeyStatus(params: RpcParams<'model.apiKey.status'>): {
    keys: ModelApiKeyStatus[]
    configured_provider_ids: string[]
  } {
    const providers = params.provider_id
      ? [this.requireModelProvider(params.provider_id)]
      : this.modelConfig.providers
    const keys = providers.map((provider) =>
      this.secretStore.describe(provider.provider_id, resolveApiKeyRef(provider))
    )

    return {
      keys,
      configured_provider_ids: keys
        .filter((item) => item.configured)
        .map((item) => item.provider_id)
    }
  }

  /**
   * Arena 用：按 provider 解析真实调用所需的配置与密钥。
   * 明文密钥只在 Core 内存里交给调用方，不经过 RPC 返回给 UI。
   */
  getProviderCredential(providerId: string): {
    provider: ModelProviderConfig
    apiKey: string | null
  } {
    const provider = this.requireModelProvider(providerId)
    return {
      provider,
      apiKey: this.secretStore.get(resolveApiKeyRef(provider))
    }
  }

  /** 对 Provider 发起一次最小请求，验证 Key、端点与模型是否可用。 */
  async testModelConnection(
    params: RpcParams<'model.testConnection'>
  ): Promise<ModelConnectionTestResult> {
    const provider = this.requireModelProvider(params.provider_id)
    const model = params.model_id
      ? provider.models.find((item) => item.model_id === params.model_id) ?? null
      : provider.models[0] ?? null

    if (params.model_id && !model) {
      throw invalidParams(
        `Model ${params.model_id} is not declared by provider ${provider.provider_id}`,
        'model_not_found'
      )
    }

    const result = await probeModelProvider({
      provider,
      model,
      apiKey: params.api_key ?? this.secretStore.get(resolveApiKeyRef(provider)),
      timeoutMs: params.timeout_ms ?? 15_000,
      fetchImpl: this.fetchImpl
    })

    this.recordRuntimeLog(
      result.ok ? 'info' : 'warn',
      'model',
      result.ok ? '模型连通性测试通过' : '模型连通性测试失败',
      {
        provider_id: result.provider_id,
        model_id: result.model_id,
        latency_ms: result.latency_ms,
        http_status: result.http_status,
        error_code: result.error?.code ?? null
      }
    )
    return result
  }

  private requireModelProvider(providerId: string): ModelProviderConfig {
    const provider = this.modelConfig.providers.find(
      (item) => item.provider_id === providerId
    )
    if (!provider) {
      throw invalidParams(
        `Unknown model provider: ${providerId}`,
        'model_provider_not_found'
      )
    }
    return provider
  }

  createTask(params: CreateTaskParams): TaskDetail {
    const taskId = createId('task')
    const branchId = createId('branch')
    const rootStepId = createId('step')
    const createdAt = nowIso()
    const options: MockEngineOptions = {
      ...DEFAULT_MOCK_OPTIONS,
      ...(params.mock ?? {})
    }
    const title = params.title?.trim() || deriveTitle(params.prompt)
    const permissionPolicy = params.permission_policy ?? this.permissionConfig.default_policy
    const initialSnapshot = createMockSnapshot({
      taskId,
      stepId: rootStepId,
      branchId,
      workspaceRoot: params.workspace_root,
      artifactIds: [],
      revision: 0
    })

    const rootStep: StepNode = {
      step_id: rootStepId,
      task_id: taskId,
      parent_step_id: null,
      branch_id: branchId,
      fork_from_step_id: null,
      topology_node_id: null,
      kind: 'user_input',
      title: '用户任务',
      status: 'completed',
      state_snapshot_hash: initialSnapshot.snapshot_hash,
      messages: [
        this.createMessage('user', params.prompt)
      ],
      context: params.context ?? [],
      model: null,
      error: null,
      metrics: null,
      created_at: createdAt,
      updated_at: createdAt,
      started_at: createdAt,
      completed_at: createdAt,
      child_step_ids: []
    }

    const rootBranch: StepBranch = {
      branch_id: branchId,
      task_id: taskId,
      name: 'main',
      parent_branch_id: null,
      forked_from_step_id: null,
      parallel_group_id: null,
      head_step_id: rootStepId,
      status: 'active',
      created_reason: 'root',
      note: null,
      created_at: createdAt
    }

    const stepTree: StepTree = {
      task_id: taskId,
      root_step_id: rootStepId,
      steps: { [rootStepId]: rootStep },
      branches: { [branchId]: rootBranch },
      active_branch_id: branchId,
      active_step_id: rootStepId,
      active_step_ids_by_branch: { [branchId]: rootStepId },
      updated_at: createdAt
    }

    const summary: TaskSummary = {
      task_id: taskId,
      title,
      status: params.auto_start ? 'planning' : 'queued',
      workspace_root: params.workspace_root,
      permission_policy: permissionPolicy,
      created_at: createdAt,
      updated_at: createdAt,
      active_branch_id: branchId,
      active_step_id: rootStepId,
      branch_count: 1,
      active_model: this.modelBadge('code'),
      engine: this.engineKind,
      badges: {
        pending_approvals: 0,
        open_review_comments: 0,
        running_nodes: 0,
        failed_nodes: 0,
        artifact_count: 0
      }
    }

    const task: TaskRecord = {
      summary,
      agentSessionId: null,
      stepTree,
      nodes: new Map(),
      edges: [],
      artifacts: new Map(),
      revisions: new Map(),
      comments: new Map(),
      submissions: new Map(),
      modelInvocations: new Map(),
      pendingPermissions: new Map(),
      approvalHistory: [],
      breakpoints: new Map(),
      snapshots: new Map([[initialSnapshot.snapshot_hash, initialSnapshot]]),
      stepTopology: new Map(),
      stepArtifacts: new Map(),
      events: [],
      sequence: 0,
      snapshotRevision: 0,
      timers: new Set(),
      cancelled: false,
      paused: false,
      pausedFrom: null,
      activePause: null,
      options
    }

    this.tasks.set(taskId, task)
    this.captureStepState(task, rootStep)
    this.touch(task)
    this.recordRuntimeLog('info', 'task', 'Task created', {
      task_id: taskId,
      status: summary.status,
      title
    })

    if (params.auto_start) {
      this.schedule(task, 120, () => this.runMainFlow(task, params.prompt))
    }

    return this.buildTaskDetail(task)
  }

  /** 启动 auto_start=false 创建的排队任务，从根 Step 恢复原始 prompt。 */
  startTask(params: RpcParams<'task.start'>): TaskSummary {
    const task = this.requireTask(params.task_id)
    if (task.summary.status !== 'queued') {
      throw invalidState(
        `Task ${task.summary.task_id} is ${task.summary.status}; only queued tasks can be started`,
        task.summary.task_id
      )
    }

    const prompt = this.extractRootPrompt(task)
    task.cancelled = false
    task.summary.status = 'planning'
    this.touch(task)
    this.recordRuntimeLog('info', 'task', 'Task started', {
      task_id: task.summary.task_id
    })
    this.schedule(task, 120, () => this.runMainFlow(task, prompt))

    return task.summary
  }

  listTasks(params: ListTasksParams): ListTasksResult {
    const offset = params.cursor ? Number.parseInt(params.cursor, 10) : 0
    const safeOffset = Number.isFinite(offset) && offset > 0 ? offset : 0
    const limit = params.limit && params.limit > 0 ? params.limit : 50

    const filtered = [...this.tasks.values()]
      .filter((task) =>
        params.workspace_root ? task.summary.workspace_root === params.workspace_root : true
      )
      .filter((task) =>
        params.status && params.status.length > 0
          ? params.status.includes(task.summary.status)
          : true
      )
      .map((task) => task.summary)
      .sort((left, right) => right.updated_at.localeCompare(left.updated_at))

    const tasks = filtered.slice(safeOffset, safeOffset + limit)
    const nextOffset = safeOffset + tasks.length

    return {
      tasks,
      next_cursor: nextOffset < filtered.length ? String(nextOffset) : null
    }
  }

  getTask(taskId: TaskId): TaskDetail {
    return this.buildTaskDetail(this.requireTask(taskId))
  }

  renameTask(params: RpcParams<'task.rename'>): TaskSummary {
    const task = this.requireTask(params.task_id)
    task.summary.title = params.title.trim() || task.summary.title
    this.touch(task)
    return task.summary
  }

  cancelTask(params: RpcParams<'task.cancel'>): TaskSummary {
    const task = this.requireTask(params.task_id)
    if (
      task.summary.status === 'completed' ||
      task.summary.status === 'failed' ||
      task.summary.status === 'cancelled'
    ) {
      throw invalidState(
        `Task ${task.summary.task_id} is already ${task.summary.status}`,
        task.summary.task_id
      )
    }
    this.cancelTaskInternal(task)
    this.touch(task)
    this.recordRuntimeLog('warn', 'task', 'Task cancelled', {
      task_id: task.summary.task_id,
      reason: params.reason
    })
    return task.summary
  }

  pauseTask(params: RpcParams<'task.pause'>): TaskSummary {
    const task = this.requireTask(params.task_id)
    if (isTerminalStatus(task.summary.status)) {
      throw invalidState(
        `Task ${task.summary.task_id} is already ${task.summary.status}`,
        task.summary.task_id
      )
    }
    if (task.paused) {
      return task.summary
    }
    task.paused = true
    task.pausedFrom = task.summary.status
    task.summary.status = 'paused'
    this.touch(task)
    this.recordRuntimeLog('info', 'task', 'Task paused', {
      task_id: task.summary.task_id,
      reason: params.reason
    })
    return task.summary
  }

  resumeTask(taskId: TaskId): TaskSummary {
    const task = this.requireTask(taskId)
    if (!task.paused) {
      throw invalidState(`Task ${taskId} is not paused`, taskId)
    }
    task.paused = false
    task.summary.status = task.pausedFrom ?? 'running'
    task.pausedFrom = null
    this.touch(task)
    this.recordRuntimeLog('info', 'task', 'Task resumed', { task_id: taskId })
    return task.summary
  }

  retryTask(params: RpcParams<'task.retry'>): TaskSummary {
    const task = this.requireTask(params.task_id)

    // 从指定 Step 重跑等价于分叉：保留历史，结果落到新分支。
    if (params.from_step_id) {
      const forked = this.forkStep({
        task_id: params.task_id,
        from_step_id: params.from_step_id,
        mode: 'retry',
        branch_name: null,
        parallel_branch_count: null,
        override_prompt: params.prompt,
        override_context: null,
        override_model_route_id: null,
        note: 'retry'
      })
      return this.requireTask(forked.task_id).summary
    }

    if (!isTerminalStatus(task.summary.status)) {
      throw invalidState(
        `Task ${task.summary.task_id} is ${task.summary.status}; only completed / failed / cancelled tasks can be retried`,
        task.summary.task_id
      )
    }

    task.cancelled = false
    task.paused = false
    task.pausedFrom = null
    for (const timer of task.timers) {
      clearTimeout(timer)
    }
    task.timers.clear()
    task.summary.status = 'planning'
    const prompt = params.prompt?.trim() || this.extractRootPrompt(task)
    this.touch(task)
    this.recordRuntimeLog('info', 'task', 'Task retried', {
      task_id: task.summary.task_id,
      from_step_id: null
    })
    this.schedule(task, 120, () => this.runMainFlow(task, prompt))
    return task.summary
  }

  deleteTask(params: RpcParams<'task.delete'>): { deleted: true } {
    const task = this.requireTask(params.task_id)
    this.cancelTaskInternal(task)
    this.tasks.delete(params.task_id)
    this.persistence.deleteTask(params.task_id)
    this.recordRuntimeLog('info', 'task', 'Task deleted', {
      task_id: params.task_id
    })
    this.notifyRuntimeStatusIfChanged()
    return { deleted: true }
  }

  injectContext(params: RpcParams<'task.injectContext'>): InjectContextResult {
    const task = this.requireTask(params.task_id)
    const stepId = params.step_id ?? task.stepTree.active_step_id
    const step = task.stepTree.steps[stepId]
    if (!step) {
      throw stepNotFound(stepId)
    }

    step.context.push(...params.contexts)
    step.updated_at = nowIso()
    this.touch(task)

    return {
      task_id: task.summary.task_id,
      step_id: step.step_id,
      created_step: false,
      injected_context_ids: params.contexts.map((context) => context.context_id)
    }
  }

  replayEvents(params: RpcParams<'task.events.replay'>): TaskEventsReplayResult {
    const task = this.requireTask(params.task_id)
    const since = Math.max(0, params.since_sequence)
    const limit = params.limit && params.limit > 0 ? params.limit : null

    // 以 SQLite 为权威，再合并内存中尚未落盘的事件尾部。
    const merged = new Map<string, TopologyEvent>()
    for (const event of this.persistence.readEvents(params.task_id, since, limit)) {
      merged.set(event.event_id, event)
    }
    for (const event of task.events) {
      if (event.sequence > since) {
        merged.set(event.event_id, event)
      }
    }

    const ordered = [...merged.values()].sort(
      (left, right) => left.sequence - right.sequence
    )
    const events = limit !== null ? ordered.slice(0, limit) : ordered
    const lastSequence =
      events.length > 0 ? events[events.length - 1]?.sequence ?? since : since

    return {
      events,
      latest_sequence: task.sequence,
      truncated: lastSequence < task.sequence
    }
  }

  /**
   * 跨任务事件补发：内存事件为权威，SQLite 兜底 Core 重启前的历史。
   * 锚点事件不存在时返回 anchor_found=false，由客户端整页刷新。
   */
  replayAllEvents(params: EventsReplayParams): EventsReplayResult {
    const limit = params.limit && params.limit > 0 ? Math.min(params.limit, 2000) : 200
    const merged = new Map<string, TopologyEvent>()
    for (const event of this.persistence.readAllEvents(params.task_id, 4000)) {
      merged.set(event.event_id, event)
    }
    for (const task of this.tasks.values()) {
      if (params.task_id && task.summary.task_id !== params.task_id) {
        continue
      }
      for (const event of task.events) {
        merged.set(event.event_id, event)
      }
    }

    const ordered = [...merged.values()].sort((left, right) => {
      if (left.timestamp !== right.timestamp) {
        return left.timestamp < right.timestamp ? -1 : 1
      }
      if (left.task_id !== right.task_id) {
        return left.task_id < right.task_id ? -1 : 1
      }
      return left.sequence - right.sequence
    })

    let start = 0
    let anchorFound = params.after_event_id === null
    if (params.after_event_id) {
      const index = ordered.findIndex(
        (event) => event.event_id === params.after_event_id
      )
      if (index >= 0) {
        start = index + 1
        anchorFound = true
      }
    }

    if (!anchorFound) {
      return {
        events: [],
        latest_event_id: null,
        has_more: true,
        anchor_found: false
      }
    }

    const events = ordered.slice(start, start + limit)
    return {
      events,
      latest_event_id:
        events[events.length - 1]?.event_id ?? params.after_event_id,
      has_more: start + events.length < ordered.length,
      anchor_found: true
    }
  }

  /* ------------------------------------------------------------------ */
  /* 会话线程：task 的对话式读模型，不新增第二套执行状态                 */
  /* ------------------------------------------------------------------ */

  listThreads(params: RpcParams<'thread.list'>): { threads: ThreadSummary[] } {
    const limit = params.limit && params.limit > 0 ? Math.min(params.limit, 200) : 50
    const threads = [...this.tasks.values()]
      .filter((task) =>
        params.workspace_root
          ? task.summary.workspace_root === params.workspace_root
          : true
      )
      .map((task) => this.buildThreadSummary(task))
      .sort((left, right) => right.updated_at.localeCompare(left.updated_at))
      .slice(0, limit)

    return { threads }
  }

  createThread(params: RpcParams<'thread.create'>): ThreadDetail {
    const detail = this.createTask({
      title: params.title,
      prompt: params.prompt,
      workspace_root: params.workspace_root,
      context: params.context,
      permission_policy: params.permission_policy,
      mock: null,
      auto_start: params.auto_start
    })
    return this.getThread(detail.task.task_id)
  }

  getThread(threadId: ThreadId): ThreadDetail {
    const task = this.requireTask(threadId)
    const items = this.collectThreadItems(task)

    return {
      thread: this.buildThreadSummary(task, items),
      items,
      artifacts: [...task.artifacts.values()].sort((left, right) =>
        left.created_at.localeCompare(right.created_at)
      ),
      pending_permissions: [...task.pendingPermissions.values()]
    }
  }

  /**
   * 追加一条用户消息并启动新一轮。
   * 真实 Reasoner 用 task.agentSessionId 续接同一个 CLI 会话，
   * 因此多轮对话不会重新开一个陌生上下文。
   */
  sendThreadMessage(params: RpcParams<'thread.send'>): {
    thread: ThreadSummary
    queued: boolean
  } {
    const task = this.requireTask(params.thread_id)
    const text = params.text.trim()
    if (text.length === 0) {
      throw invalidParams('thread.send 的 text 不能为空')
    }
    if (task.activePause) {
      throw invalidState(
        `线程正在等待审批（${task.activePause.pause_id}），请先处理审批再发送新消息`,
        task.summary.task_id
      )
    }
    if (task.summary.status !== 'queued' && !isTerminalStatus(task.summary.status)) {
      throw invalidState(
        `线程仍在执行（${task.summary.status}），请先中断当前轮次`,
        task.summary.task_id
      )
    }

    task.cancelled = false
    task.paused = false
    task.pausedFrom = null
    if (params.permission_policy) {
      task.summary.permission_policy = params.permission_policy
    }
    task.summary.updated_at = nowIso()
    for (const timer of task.timers) {
      clearTimeout(timer)
    }
    task.timers.clear()

    const turnStep = this.appendStep(task, {
      parent_step_id: task.stepTree.root_step_id,
      topology_node_id: null,
      kind: 'user_input',
      title: '用户消息',
      status: 'running',
      messages: [this.createMessage('user', text)]
    })
    this.completeStep(task, turnStep)

    task.summary.status = 'planning'
    this.touch(task)
    this.recordRuntimeLog('info', 'thread', 'Thread message accepted', {
      thread_id: task.summary.task_id,
      resumed_session: task.agentSessionId !== null
    })
    this.schedule(task, 120, () => this.runMainFlow(task, text))

    return { thread: this.buildThreadSummary(task), queued: true }
  }

  interruptThread(params: RpcParams<'thread.interrupt'>): {
    thread: ThreadSummary
    interrupted: boolean
  } {
    const task = this.requireTask(params.thread_id)
    if (isTerminalStatus(task.summary.status) && !task.activePause) {
      return { thread: this.buildThreadSummary(task), interrupted: false }
    }

    this.cancelTaskInternal(task)
    this.touch(task)
    this.recordRuntimeLog('warn', 'thread', 'Thread interrupted', {
      thread_id: task.summary.task_id,
      reason: params.reason
    })
    return { thread: this.buildThreadSummary(task), interrupted: true }
  }

  async getWorkspaceInfo(): Promise<WorkspaceInfo> {
    return describeWorkspace(this.workspaceRoot)
  }

  async getWorkspaceTree(
    params: RpcParams<'workspace.tree'>
  ): Promise<WorkspaceTreeResult> {
    return this.runWorkspaceOperation(() =>
      readWorkspaceTree(this.workspaceRoot, {
        path: params.path,
        depth: params.depth,
        limit: params.limit,
        includeFiles: params.include_files
      })
    )
  }

  async readWorkspaceFile(
    params: RpcParams<'workspace.readFile'>
  ): Promise<WorkspaceFileResult> {
    return this.runWorkspaceOperation(() =>
      readWorkspaceFile(this.workspaceRoot, params.path, params.max_bytes)
    )
  }

  /** 把文件系统异常翻译为协议层可识别的错误：越界一律 invalidParams。 */
  private async runWorkspaceOperation<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation()
    } catch (error) {
      if (error instanceof WorkspacePathError) {
        throw invalidParams(error.message, 'path_outside_workspace_or_not_file')
      }
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'ENOENT') {
        throw invalidParams('路径不存在', 'path_not_found')
      }
      if (code === 'EACCES' || code === 'EPERM') {
        throw invalidParams('没有权限访问该路径', 'path_forbidden')
      }
      throw error
    }
  }

  getStepTree(taskId: TaskId): StepTree {
    return this.requireTask(taskId).stepTree
  }

  getStepState(params: RpcParams<'step.state.get'>): StepStatePreview {
    const task = this.requireTask(params.task_id)
    const step = task.stepTree.steps[params.step_id]
    if (!step) {
      throw stepNotFound(params.step_id)
    }

    const snapshot = step.state_snapshot_hash
      ? task.snapshots.get(step.state_snapshot_hash) ?? null
      : null
    const topology =
      task.stepTopology.get(step.step_id) ?? this.buildTopologyForBranch(task, step.branch_id)
    const artifacts =
      task.stepArtifacts.get(step.step_id) ??
      [...task.artifacts.values()].filter((artifact) => artifact.branch_id === step.branch_id)
    const pendingApproval =
      [...task.pendingPermissions.values()].find(
        (permission) => permission.step_id === step.step_id
      ) ?? null
    const branchHead = task.stepTree.active_step_ids_by_branch[step.branch_id]

    return {
      task_id: task.summary.task_id,
      step_id: step.step_id,
      branch_id: step.branch_id,
      step,
      snapshot,
      topology,
      artifacts,
      pending_approval: pendingApproval,
      is_historical: branchHead !== step.step_id,
      can_fork: true
    }
  }

  forkStep(params: ForkStepParams): ForkStepResult {
    const task = this.requireTask(params.task_id)
    const source = task.stepTree.steps[params.from_step_id]
    if (!source) {
      throw stepNotFound(params.from_step_id)
    }

    // 失败/取消/重启恢复后的任务仍允许从历史 Step 分叉重试。
    task.cancelled = false

    const branchCount =
      params.mode === 'parallel'
        ? clamp(params.parallel_branch_count ?? task.options.parallel_branch_count, 2, 8)
        : 1
    const parallelGroupId = params.mode === 'parallel' ? createId('parallel') : null

    for (const branch of Object.values(task.stepTree.branches)) {
      if (branch.status === 'active') {
        branch.status = 'idle'
      }
    }

    const branches: StepBranch[] = []
    const newStepIds: StepId[] = []
    const now = nowIso()

    for (let index = 0; index < branchCount; index += 1) {
      const branchId = createId('branch')
      const branch: StepBranch = {
        branch_id: branchId,
        task_id: task.summary.task_id,
        name:
          params.branch_name?.trim() ||
          (branchCount > 1 ? `fork-${index + 1}` : `fork-${Object.keys(task.stepTree.branches).length}`),
        parent_branch_id: source.branch_id,
        forked_from_step_id: source.step_id,
        parallel_group_id: parallelGroupId,
        head_step_id: source.step_id,
        status: 'active',
        created_reason: params.mode,
        note: params.note,
        created_at: now
      }
      task.stepTree.branches[branchId] = branch

      // 分叉 Step 是新分支的根，不改写源 Step 的子节点列表。
      const forkStep = this.appendStep(task, {
        parent_step_id: null,
        branch_id: branchId,
        topology_node_id: null,
        kind: 'plan',
        title: `分叉重试：${source.title}`,
        status: 'running',
        messages: params.override_prompt
          ? [this.createMessage('user', params.override_prompt)]
          : [],
        context: params.override_context ?? source.context,
        model: this.modelBadge('plan', 'plan')
      })
      forkStep.fork_from_step_id = source.step_id
      branch.head_step_id = forkStep.step_id
      task.stepTree.active_step_ids_by_branch[branchId] = forkStep.step_id
      newStepIds.push(forkStep.step_id)
      branches.push(branch)

      this.schedule(task, 200 + index * 90, () =>
        this.runForkBranch(
          task,
          branchId,
          forkStep,
          params.override_prompt ?? source.title
        )
      )
    }

    const firstBranch = branches[0]
    const firstStepId = newStepIds[0]
    if (!firstBranch || !firstStepId) {
      throw forkNotAllowed('Fork produced no branches', source.step_id)
    }

    task.stepTree.active_branch_id = firstBranch.branch_id
    task.stepTree.active_step_id = firstStepId
    task.stepTree.updated_at = now
    task.summary.status = 'running'
    this.touch(task)
    this.recordRuntimeLog('info', 'step', 'Step forked', {
      task_id: task.summary.task_id,
      source_step_id: source.step_id,
      branches: branches.length,
      mode: params.mode
    })

    return {
      task_id: task.summary.task_id,
      source_step_id: source.step_id,
      branches,
      new_step_ids: newStepIds,
      active_branch_id: firstBranch.branch_id,
      active_step_id: firstStepId
    }
  }

  resumeNode(params: ResumeNodeParams): ResumeNodeResult {
    const task = this.requireTask(params.task_id)
    const node = task.nodes.get(params.node_id)
    if (!node) {
      throw nodeNotFound(params.node_id)
    }
    if (node.status !== 'paused' || !node.pause) {
      throw invalidState('Node is not paused', params.task_id)
    }
    if (node.pause.pause_id !== params.pause_id) {
      throw invalidState('Pause id does not match the active pause', params.task_id)
    }

    const pause = node.pause
    node.status = 'running'
    node.pause = null
    node.updated_at = nowIso()

    this.emit(task, {
      ...this.nodeEvent(node),
      kind: 'node.resumed',
      status: 'running',
      payload: {
        pause_id: pause.pause_id,
        action: params.action,
        resumed_at: nowIso()
      }
    })

    task.summary.status = 'running'
    const active = task.activePause
    if (active && active.node_id === node.node_id && active.pause_id === pause.pause_id) {
      task.activePause = null
      active.resolve(params.action)
    }
    this.touch(task)
    this.recordRuntimeLog('info', 'permission', 'Node resumed', {
      task_id: task.summary.task_id,
      node_id: node.node_id,
      action: params.action.type
    })

    return {
      accepted: true,
      node,
      queued_step_id: null
    }
  }

  setBreakpoint(params: SetBreakpointParams): { breakpoint: BreakpointConfig | null } {
    this.requireTask(params.task_id)
    const specified = [
      params.target.node_id,
      params.target.node_type,
      params.target.step_id
    ].filter((value) => value !== null)

    if (specified.length !== 1) {
      throw new CoreRpcError(
        RPC_ERROR_CODES.invalidParams,
        'Breakpoint target must specify exactly one of node_id, node_type or step_id'
      )
    }

    const task = this.requireTask(params.task_id)
    const existing = [...task.breakpoints.values()].find((breakpoint) =>
      sameBreakpointTarget(breakpoint.target, params.target)
    )

    if (!params.enabled) {
      if (existing) {
        task.breakpoints.delete(existing.breakpoint_id)
        this.touch(task)
      }
      return { breakpoint: null }
    }

    if (existing) {
      existing.note = params.note
      this.touch(task)
      return { breakpoint: existing }
    }

    const breakpoint: BreakpointConfig = {
      breakpoint_id: createId('breakpoint'),
      task_id: params.task_id,
      enabled: true,
      target: { ...params.target },
      note: params.note,
      created_at: nowIso()
    }
    task.breakpoints.set(breakpoint.breakpoint_id, breakpoint)
    this.touch(task)
    return { breakpoint }
  }

  listBreakpoints(taskId: TaskId): { breakpoints: BreakpointConfig[] } {
    const task = this.requireTask(taskId)
    return { breakpoints: [...task.breakpoints.values()] }
  }

  getPermissionConfig(taskId: TaskId | null): PermissionConfig {
    if (taskId) {
      this.requireTask(taskId)
    }
    return {
      ...this.permissionConfig,
      rules: [...this.permissionConfig.rules],
      auto_approve_rules: [...this.permissionConfig.auto_approve_rules],
      exemptions: [...this.permissionConfig.exemptions],
      allowlist: {
        commands: [...this.permissionConfig.allowlist.commands],
        paths: [...this.permissionConfig.allowlist.paths],
        hosts: [...this.permissionConfig.allowlist.hosts]
      }
    }
  }

  updatePermissionConfig(config: PermissionConfig): PermissionConfig {
    this.permissionConfig = normalizePermissionConfig(
      {
        ...config,
        rules: [...config.rules],
        auto_approve_rules: [...(config.auto_approve_rules ?? [])],
        exemptions: [...(config.exemptions ?? [])],
        allowlist: {
          commands: [...config.allowlist.commands],
          paths: [...config.allowlist.paths],
          hosts: [...config.allowlist.hosts]
        }
      },
      this.workspaceRoot
    )
    this.persistence.savePermissionConfig(this.permissionConfig)
    this.recordRuntimeLog('info', 'permission', 'Permission config updated', {
      default_policy: this.permissionConfig.default_policy,
      rules: this.permissionConfig.rules.length,
      auto_approve_rules: this.permissionConfig.auto_approve_rules.length,
      exemptions: this.permissionConfig.exemptions.length
    })
    return this.getPermissionConfig(null)
  }

  listPendingPermissions(taskId: TaskId | null): {
    pending: PendingPermission[]
    history: ApprovalRecord[]
  } {
    const tasks = taskId
      ? [this.requireTask(taskId)]
      : [...this.tasks.values()]
    const pending = tasks.flatMap((task) => [...task.pendingPermissions.values()])
    const history = tasks.flatMap((task) => task.approvalHistory)

    return {
      pending,
      history: history.sort((left, right) => right.decided_at.localeCompare(left.decided_at))
    }
  }

  /** 在文件详情页发起审批单，可关联当前 Artifact Revision 与 Diff 统计。 */
  requestFileApproval(
    params: RpcParams<'approval.file.request'>
  ): FileApprovalRecord {
    const task = this.requireTask(params.task_id)
    let diffStats: DiffStats | null = null

    if (params.artifact_id) {
      const artifact = task.artifacts.get(params.artifact_id)
      if (!artifact) {
        throw artifactNotFound(params.artifact_id)
      }
      const revision = params.revision_id
        ? task.revisions.get(params.revision_id)
        : task.revisions.get(artifact.current_revision_id)
      if (params.revision_id && !revision) {
        throw revisionNotFound(params.revision_id)
      }
      if (revision?.body.representation === 'diff') {
        diffStats = { ...revision.body.diff.stats }
      }
    }

    const record: FileApprovalRecord = {
      approval_id: createId('approval'),
      task_id: task.summary.task_id,
      file_path: params.file_path,
      artifact_id: params.artifact_id,
      revision_id: params.revision_id,
      diff_stats: diffStats,
      action_type: params.action_type ?? 'file_write',
      risk: params.risk ?? 'moderate',
      reason: params.reason,
      status: 'pending',
      requested_by: 'user',
      requested_at: nowIso(),
      decided_at: null,
      decided_by: null,
      decision_note: null
    }

    this.fileApprovals.set(record.approval_id, record)
    this.persistence.saveFileApproval(record)
    this.recordRuntimeLog('info', 'permission', 'File approval requested', {
      task_id: record.task_id,
      approval_id: record.approval_id,
      file_path: record.file_path,
      artifact_id: record.artifact_id
    })
    return record
  }

  listFileApprovals(params: RpcParams<'approval.file.list'>): {
    approvals: FileApprovalRecord[]
  } {
    if (params.task_id) {
      this.requireTask(params.task_id)
    }
    const limit = params.limit && params.limit > 0 ? params.limit : 100
    const approvals = [...this.fileApprovals.values()]
      .filter((record) => {
        if (params.task_id && record.task_id !== params.task_id) {
          return false
        }
        if (params.file_path && record.file_path !== params.file_path) {
          return false
        }
        if (params.status && record.status !== params.status) {
          return false
        }
        return true
      })
      .sort((left, right) => right.requested_at.localeCompare(left.requested_at))

    return { approvals: approvals.slice(0, limit) }
  }

  decideFileApproval(
    params: RpcParams<'approval.file.decide'>
  ): FileApprovalRecord {
    const record = this.fileApprovals.get(params.approval_id)
    if (!record) {
      throw invalidParams(
        `File approval not found: ${params.approval_id}`,
        'file_approval_not_found'
      )
    }
    if (record.status !== 'pending') {
      throw invalidState(
        `File approval ${record.approval_id} is already ${record.status}`,
        record.task_id
      )
    }

    record.status = params.decision === 'approve' ? 'approved' : 'rejected'
    record.decided_at = nowIso()
    record.decided_by = 'user'
    record.decision_note = params.note
    this.persistence.saveFileApproval(record)
    this.recordRuntimeLog(
      record.status === 'approved' ? 'info' : 'warn',
      'permission',
      'File approval decided',
      {
        task_id: record.task_id,
        approval_id: record.approval_id,
        file_path: record.file_path,
        status: record.status
      }
    )
    return record
  }

  listArtifacts(params: RpcParams<'artifact.list'>): { artifacts: Artifact[] } {
    const task = this.requireTask(params.task_id)

    if (params.step_id) {
      const step = task.stepTree.steps[params.step_id]
      if (!step) {
        throw stepNotFound(params.step_id)
      }
      const artifacts =
        task.stepArtifacts.get(params.step_id) ??
        [...task.artifacts.values()].filter(
          (artifact) => artifact.step_id === params.step_id
        )
      return {
        artifacts: params.branch_id
          ? artifacts.filter((artifact) => artifact.branch_id === params.branch_id)
          : artifacts
      }
    }

    return {
      artifacts: [...task.artifacts.values()].filter((artifact) =>
        params.branch_id ? artifact.branch_id === params.branch_id : true
      )
    }
  }

  getArtifact(params: RpcParams<'artifact.get'>): {
    artifact: Artifact
    revision: ArtifactRevision
    comments: ReviewComment[]
  } {
    const located = this.locateArtifact(params.artifact_id)
    const revisionId = params.revision_id ?? located.artifact.current_revision_id
    const revision = located.task.revisions.get(revisionId)
    if (!revision) {
      throw revisionNotFound(revisionId)
    }

    return {
      artifact: located.artifact,
      revision,
      comments: [...located.task.comments.values()]
        .filter(
          (comment) =>
            comment.artifact_id === located.artifact.artifact_id &&
            comment.revision_id === revisionId
        )
        .sort((left, right) => left.created_at.localeCompare(right.created_at))
    }
  }

  createComment(params: RpcParams<'artifact.comment.create'>): ReviewComment {
    const located = this.locateArtifact(params.artifact_id)
    const revision = located.task.revisions.get(params.revision_id)
    if (!revision) {
      throw revisionNotFound(params.revision_id)
    }
    if (revision.artifact_id !== params.artifact_id) {
      throw new CoreRpcError(
        RPC_ERROR_CODES.invalidParams,
        'Revision does not belong to the artifact',
        { reason: 'revision_mismatch' }
      )
    }
    this.assertAnchorValid(revision, params.anchor)

    const now = nowIso()
    const comment: ReviewComment = {
      comment_id: createId('comment'),
      artifact_id: params.artifact_id,
      revision_id: params.revision_id,
      anchor: params.anchor,
      body: params.body,
      author: {
        kind: 'user',
        display_name: 'You',
        avatar_uri: null
      },
      status: 'open',
      severity: params.severity,
      created_at: now,
      updated_at: now,
      replies: []
    }

    located.task.comments.set(comment.comment_id, comment)
    revision.review.open_comment_ids.push(comment.comment_id)
    located.artifact.review_status = 'in_review'
    located.artifact.updated_at = now
    this.emitArtifactUpdated(located.task, located.artifact, revision, 'review_updated')
    this.touch(located.task)

    return comment
  }

  private assertAnchorValid(
    revision: ArtifactRevision,
    anchor: ReviewAnchor
  ): void {
    if (anchor.target === 'file') {
      return
    }

    if (anchor.target === 'diff') {
      if (revision.body.representation !== 'diff') {
        throw new CoreRpcError(
          RPC_ERROR_CODES.invalidParams,
          'Revision does not contain a diff',
          { reason: 'invalid_anchor' }
        )
      }

      const diff = revision.body.diff
      if (diff.file_path !== anchor.file_path) {
        throw new CoreRpcError(
          RPC_ERROR_CODES.invalidParams,
          'Comment anchor file_path does not match the revision diff',
          { reason: 'invalid_anchor' }
        )
      }

      const knownLineIds = new Set(
        diff.hunks.flatMap((hunk) => hunk.lines.map((line) => line.line_id))
      )
      const unknownLineIds = anchor.line_ids.filter(
        (lineId) => !knownLineIds.has(lineId)
      )
      if (anchor.line_ids.length === 0 || unknownLineIds.length > 0) {
        throw new CoreRpcError(
          RPC_ERROR_CODES.invalidParams,
          'Comment anchor references unknown diff lines',
          {
            reason: 'invalid_anchor',
            detail: {
              unknown_line_ids: unknownLineIds
            } as unknown as JsonValue
          }
        )
      }
      return
    }

    if (revision.body.representation !== 'document') {
      throw new CoreRpcError(
        RPC_ERROR_CODES.invalidParams,
        'Revision does not contain a document',
        { reason: 'invalid_anchor' }
      )
    }

    const lineCount = revision.body.content.line_count
    if (
      anchor.start_line < 1 ||
      anchor.end_line < anchor.start_line ||
      anchor.end_line > lineCount
    ) {
      throw new CoreRpcError(
        RPC_ERROR_CODES.invalidParams,
        'Comment anchor line range is out of bounds',
        {
          reason: 'invalid_anchor',
          detail: { line_count: lineCount } as unknown as JsonValue
        }
      )
    }
  }

  replyComment(params: RpcParams<'artifact.comment.reply'>): ReviewComment {
    const located = this.locateComment(params.comment_id)
    const now = nowIso()
    located.comment.replies.push({
      reply_id: createId('reply'),
      body: params.body,
      author: {
        kind: 'user',
        display_name: 'You',
        avatar_uri: null
      },
      created_at: now
    })
    located.comment.updated_at = now

    const artifact = located.task.artifacts.get(located.comment.artifact_id)
    const revision = located.task.revisions.get(located.comment.revision_id)
    if (artifact && revision) {
      this.emitArtifactUpdated(located.task, artifact, revision, 'review_updated')
    }
    this.touch(located.task)

    return located.comment
  }

  updateComment(params: RpcParams<'artifact.comment.update'>): ReviewComment {
    const located = this.locateComment(params.comment_id)
    const comment = located.comment
    const now = nowIso()

    if (params.body !== undefined) {
      comment.body = params.body
    }
    if (params.severity !== undefined) {
      comment.severity = params.severity as ReviewCommentSeverity
    }
    if (params.status !== undefined) {
      comment.status = params.status as ReviewCommentStatus
    }
    comment.updated_at = now

    const artifact = located.task.artifacts.get(comment.artifact_id)
    const revision = located.task.revisions.get(comment.revision_id)
    if (revision) {
      revision.review.open_comment_ids = revision.review.open_comment_ids.filter(
        (id) => id !== comment.comment_id
      )
      revision.review.resolved_comment_ids = revision.review.resolved_comment_ids.filter(
        (id) => id !== comment.comment_id
      )
      if (comment.status === 'open') {
        revision.review.open_comment_ids.push(comment.comment_id)
      } else if (comment.status === 'resolved') {
        revision.review.resolved_comment_ids.push(comment.comment_id)
      }
    }

    if (artifact) {
      artifact.review_status = 'in_review'
      artifact.updated_at = now
      if (revision) {
        this.emitArtifactUpdated(located.task, artifact, revision, 'review_updated')
      }
    }
    this.touch(located.task)

    return comment
  }

  deleteComment(commentId: CommentId): { deleted: true } {
    const located = this.locateComment(commentId)
    const artifact = located.task.artifacts.get(located.comment.artifact_id)
    const revision = located.task.revisions.get(located.comment.revision_id)

    located.task.comments.delete(commentId)
    if (revision) {
      revision.review.open_comment_ids = revision.review.open_comment_ids.filter(
        (id) => id !== commentId
      )
      revision.review.resolved_comment_ids = revision.review.resolved_comment_ids.filter(
        (id) => id !== commentId
      )
    }
    if (artifact) {
      artifact.updated_at = nowIso()
      if (revision) {
        this.emitArtifactUpdated(located.task, artifact, revision, 'review_updated')
      }
    }
    this.touch(located.task)

    return { deleted: true }
  }

  submitReview(params: RpcParams<'artifact.review.submit'>): {
    submission: ArtifactReviewSubmission
    queued_step_id: StepId
    queued_node_id: NodeId
  } {
    const task = this.requireTask(params.task_id)
    const artifact = task.artifacts.get(params.artifact_id)
    if (!artifact) {
      throw artifactNotFound(params.artifact_id)
    }
    const revision = task.revisions.get(params.revision_id)
    if (!revision) {
      throw revisionNotFound(params.revision_id)
    }
    if (revision.artifact_id !== artifact.artifact_id) {
      throw invalidState(
        'Revision does not belong to the artifact',
        task.summary.task_id
      )
    }
    const openSubmission = [...task.submissions.values()].find(
      (item) =>
        item.artifact_id === artifact.artifact_id && item.status === 'queued'
    )
    if (openSubmission) {
      throw invalidState(
        'An artifact revision is already queued',
        task.summary.task_id
      )
    }

    const comments = [...task.comments.values()]
      .filter(
        (comment) =>
          comment.artifact_id === artifact.artifact_id &&
          comment.revision_id === params.revision_id &&
          comment.status === 'open'
      )
      .filter((comment) =>
        params.comment_ids ? params.comment_ids.includes(comment.comment_id) : true
      )

    const submission: ArtifactReviewSubmission = {
      submission_id: createId('submission'),
      task_id: task.summary.task_id,
      artifact_id: artifact.artifact_id,
      revision_id: params.revision_id,
      intent: params.intent,
      comment_ids: comments.map((comment) => comment.comment_id),
      comments: structuredClone(comments),
      instruction: params.instruction,
      status: 'queued',
      created_at: nowIso(),
      resulting_step_id: null
    }

    const revisionStep = this.appendStep(task, {
      parent_step_id: artifact.step_id,
      branch_id: artifact.branch_id,
      topology_node_id: null,
      kind: 'artifact_revision',
      title: '根据审查评论修订 Artifact',
      status: 'running',
      messages: [
        this.createMessage(
          'user',
          params.instruction?.trim()
            ? params.instruction
            : `请根据 ${comments.length} 条行级评论修订 Artifact`
        )
      ],
      model: this.modelBadge('code')
    })

    const revisionAgent: AgentProfile = {
      agent_id: createId('agent'),
      name: 'Revision Agent',
      role: 'sub_agent',
      goal: '根据文档式评论修订 Artifact',
      model: this.modelBadge('code')
    }

    const revisionNode = this.createNode(task, {
      parent_node_id: artifact.node_id,
      branch_id: artifact.branch_id,
      step_id: revisionStep.step_id,
      node_type: 'sub_agent',
      status: 'running',
      title: 'Artifact 修订 Agent',
      summary: `处理 ${comments.length} 条审查评论`,
      agent: revisionAgent,
      model: this.modelBadge('code')
    })
    revisionStep.topology_node_id = revisionNode.node_id
    this.recordModelInvocation(task, revisionStep, revisionNode, 'code')

    submission.resulting_step_id = revisionStep.step_id
    task.submissions.set(submission.submission_id, submission)
    this.recordRuntimeLog('info', 'review', 'Review submission queued', {
      task_id: task.summary.task_id,
      artifact_id: artifact.artifact_id,
      submission_id: submission.submission_id,
      intent: submission.intent,
      comments: comments.length
    })

    this.schedule(task, Math.max(180, task.options.step_delay_ms), () => {
      const revisionNumber = artifact.revision_ids.length + 1
      const nextRevision = this.addRevision(
        task,
        artifact,
        revisionNode,
        revisionStep,
        revisionNumber,
        `已根据 ${comments.length} 条评论生成第 ${revisionNumber} 版修订`
      )
      submission.status = 'completed'
      revision.review.status = 'changes_requested'
      revision.review.reviewed_at = nowIso()
      revision.review.reviewed_by = 'agent'
      this.completeNode(task, revisionNode, {
        summary: `Artifact 已更新到 r${nextRevision.revision_number}`
      })
      this.completeStep(task, revisionStep)
      this.touch(task)
    })

    this.touch(task)

    return {
      submission,
      queued_step_id: revisionStep.step_id,
      queued_node_id: revisionNode.node_id
    }
  }

  decideReview(params: RpcParams<'artifact.review.decide'>): {
    artifact: Artifact
    revision: ArtifactRevision
  } {
    const located = this.locateArtifact(params.artifact_id)
    const revision = located.task.revisions.get(params.revision_id)
    if (!revision) {
      throw revisionNotFound(params.revision_id)
    }
    if (revision.artifact_id !== located.artifact.artifact_id) {
      throw new CoreRpcError(
        RPC_ERROR_CODES.invalidParams,
        'Revision does not belong to the artifact',
        { reason: 'revision_mismatch' }
      )
    }

    const now = nowIso()
    const status = params.decision === 'approve' ? 'approved' : 'rejected'
    revision.review.status = status
    revision.review.reviewed_at = now
    revision.review.reviewed_by = 'user'
    revision.review.decision_note = params.note
    located.artifact.review_status = status
    located.artifact.updated_at = now

    this.emitArtifactUpdated(located.task, located.artifact, revision, 'status_changed')
    this.touch(located.task)
    this.recordRuntimeLog('info', 'review', 'Artifact review decided', {
      task_id: located.task.summary.task_id,
      artifact_id: located.artifact.artifact_id,
      revision_id: revision.revision_id,
      status
    })

    return {
      artifact: located.artifact,
      revision
    }
  }

  getModelConfig(): ModelRouterConfig {
    return this.modelConfig
  }

  updateModelConfig(
    config: ModelRouterConfig,
    expectedRevision: number | null
  ): ModelRouterConfig {
    if (expectedRevision !== null && expectedRevision !== this.modelConfig.revision) {
      throw new CoreRpcError(
        RPC_ERROR_CODES.revisionConflict,
        `Model router revision conflict: expected ${expectedRevision}, current ${this.modelConfig.revision}`
      )
    }

    const issues = validateModelRouterConfig(config)
    if (issues.length > 0) {
      throw new CoreRpcError(
        RPC_ERROR_CODES.invalidParams,
        'Invalid model router config',
        {
          reason: 'invalid_model_config',
          detail: { issues } as unknown as JsonValue
        }
      )
    }

    this.modelConfig = {
      ...config,
      revision: this.modelConfig.revision + 1
    }
    this.persistence.saveModelRouterConfig(this.modelConfig)
    this.recordRuntimeLog('info', 'model', 'Model router config updated', {
      revision: this.modelConfig.revision,
      default_route_id: this.modelConfig.default_route_id
    })
    return this.modelConfig
  }

  private async runMainFlow(task: TaskRecord, prompt: string): Promise<void> {
    if (this.reasoner) {
      await this.runReasonerFlow(task, prompt)
      return
    }

    const delayMs = Math.max(60, task.options.step_delay_ms)

    try {
      task.summary.status = 'planning'
      this.touch(task)

      const planStep = this.appendStep(task, {
        parent_step_id: task.stepTree.root_step_id,
        topology_node_id: null,
        kind: 'plan',
        title: '生成执行计划',
        status: 'running',
        messages: [this.createMessage('assistant', '开始分析任务并生成计划。')],
        model: this.modelBadge('plan', 'plan')
      })
      const plan = createMockPlan(task.summary.title)
      const planNode = this.createNode(task, {
        parent_node_id: null,
        step_id: planStep.step_id,
        node_type: 'plan',
        status: 'running',
        title: '任务规划',
        summary: '分析用户目标并拆解执行步骤',
        plan,
        model: this.modelBadge('plan', 'plan')
      })
      planStep.topology_node_id = planNode.node_id
      this.recordModelInvocation(task, planStep, planNode, 'plan')
      this.emit(task, {
        ...this.nodeEvent(planNode),
        kind: 'plan.updated',
        node_type: 'plan',
        status: 'running',
        payload: { plan }
      })

      if ((await this.waitAtBreakpoint(task, planNode, planStep)) === 'abort') {
        return
      }

      if ((await this.pauseAwareSleep(task, delayMs)) === 'abort') {
        return
      }

      updatePlanItem(plan, 0, 'completed')
      updatePlanItem(plan, 1, 'running')
      planNode.plan = plan
      planNode.updated_at = nowIso()
      this.emit(task, {
        ...this.nodeEvent(planNode),
        kind: 'plan.updated',
        node_type: 'plan',
        status: 'running',
        payload: { plan }
      })

      task.summary.status = 'running'
      this.touch(task)

      // 规划产出已完成，Step 在此收口；planNode 仍会随计划项推进继续更新。
      this.publishPlanArtifact(task, planStep, planNode, plan)
      this.completeStep(task, planStep)

      const agentStep = this.appendStep(task, {
        parent_step_id: planStep.step_id,
        topology_node_id: null,
        kind: 'sub_agent',
        title: 'Sub-Agent 实施修改',
        status: 'running',
        messages: [this.createMessage('assistant', '已派生 Implementer 子代理。')],
        model: this.modelBadge('sub_agent', 'sub_agent')
      })
      const agentProfile: AgentProfile = {
        agent_id: createId('agent'),
        name: 'Implementer',
        role: 'sub_agent',
        goal: '在审批门禁下修改工作区文件',
        model: this.modelBadge('sub_agent', 'sub_agent')
      }
      const agentNode = this.createNode(task, {
        parent_node_id: planNode.node_id,
        step_id: agentStep.step_id,
        node_type: 'sub_agent',
        status: 'running',
        title: 'Sub-Agent · Implementer',
        summary: agentProfile.goal,
        agent: agentProfile,
        model: this.modelBadge('sub_agent', 'sub_agent')
      })
      agentStep.topology_node_id = agentNode.node_id
      this.recordModelInvocation(task, agentStep, agentNode, 'sub_agent')

      await this.streamNodeOutput(
        task,
        agentNode,
        agentStep,
        '正在读取 src/app.ts 并规划最小改动...',
        delayMs
      )

      if (
        (await this.waitAtBreakpoint(task, agentNode, agentStep)) === 'abort'
      ) {
        return
      }

      if ((await this.pauseAwareSleep(task, delayMs)) === 'abort') {
        return
      }

      const toolStep = this.appendStep(task, {
        parent_step_id: agentStep.step_id,
        topology_node_id: null,
        kind: 'tool',
        title: '写入 src/app.ts',
        status: 'running',
        messages: [this.createMessage('assistant', '准备调用 fs.write_file。')],
        model: this.modelBadge('code')
      })
      const toolCall: ToolCall = {
        tool_call_id: createId('tool'),
        tool_name: 'fs.write_file',
        kind: 'file_write',
        arguments: {
          path: 'src/app.ts',
          content: 'export function greet(name: string) { ... }'
        },
        cwd: task.summary.workspace_root,
        requires_approval: true
      }
      const toolNode = this.createNode(task, {
        parent_node_id: agentNode.node_id,
        step_id: toolStep.step_id,
        node_type: 'tool',
        status: 'running',
        title: 'Tool · fs.write_file',
        summary: '写入 src/app.ts',
        tool_call: toolCall,
        model: this.modelBadge('code')
      })
      toolStep.topology_node_id = toolNode.node_id
      this.recordModelInvocation(task, toolStep, toolNode, 'code')
      this.emit(task, {
        ...this.nodeEvent(toolNode),
        kind: 'tool.call.requested',
        node_type: 'tool',
        status: 'running',
        payload: { tool_call: toolCall }
      })

      if (
        (await this.pauseAwareSleep(task, Math.max(80, Math.floor(delayMs / 2)))) ===
        'abort'
      ) {
        return
      }

      if ((await this.waitAtBreakpoint(task, toolNode, toolStep)) === 'abort') {
        return
      }

      const permissionAction = this.buildPermissionAction(task, toolCall)
      const evaluation = evaluatePermission({
        config: this.permissionConfig,
        taskPolicy: task.summary.permission_policy,
        action: permissionAction,
        approvalMode: task.options.approval_mode,
        hasPriorApproval: task.approvalHistory.some(
          (record) => record.verdict === 'allow'
        ),
        actor: 'agent'
      })
      this.recordRuntimeLog('debug', 'permission', 'Permission evaluated', {
        task_id: task.summary.task_id,
        node_id: toolNode.node_id,
        action_type: permissionAction.action_type,
        target: permissionAction.target,
        decision: evaluation.decision,
        matched_rule_id: evaluation.matched_rule_id,
        auto: evaluation.auto,
        matched_exemption_id: evaluation.matched_exemption_id
      })

      if (evaluation.decision === 'deny') {
        const error: AgentError = {
          code: 'PERMISSION_DENIED',
          message: evaluation.reason,
          retryable: false,
          source: 'permission'
        }
        this.failNode(task, toolNode, error)
        this.failStep(task, toolStep, error)
        task.summary.status = 'failed'
        this.touch(task)
        this.recordRuntimeLog('warn', 'permission', 'Permission denied', {
          task_id: task.summary.task_id,
          node_id: toolNode.node_id,
          reason: evaluation.reason
        })
        return
      }

      if (evaluation.decision === 'ask') {
        const pauseId = createId('pause')
        const approval = this.buildPendingPermission(
          task,
          toolNode,
          toolStep,
          permissionAction,
          pauseId,
          evaluation.reason
        )
        task.pendingPermissions.set(approval.approval_id, approval)

        const action = await this.pauseAndWait(task, toolNode, {
          pause_id: pauseId,
          reason: 'permission',
          message: evaluation.reason,
          requested_at: nowIso(),
          editable: true,
          approval,
          breakpoint: null,
          review: null
        })

        if (!action) {
          return
        }
        if (action.type === 'reject') {
          this.recordApproval(task, approval, 'deny', action, null, 'user')
          task.pendingPermissions.delete(approval.approval_id)
          const error: AgentError = {
            code: 'PERMISSION_DENIED',
            message: '用户拒绝了文件写入',
            retryable: false,
            source: 'permission'
          }
          this.failNode(task, toolNode, error)
          this.failStep(task, toolStep, error)
          task.summary.status = 'failed'
          this.touch(task)
          return
        }

        const modifiedAction =
          action.type === 'modify'
            ? this.applyResumeModification(toolNode, toolStep, action)
            : null
        this.recordApproval(task, approval, 'allow', action, modifiedAction, 'user')
        task.pendingPermissions.delete(approval.approval_id)
      } else {
        const approval = this.buildPendingPermission(
          task,
          toolNode,
          toolStep,
          permissionAction,
          createId('pause'),
          evaluation.reason
        )
        this.recordApproval(
          task,
          approval,
          'allow',
          { type: 'approve', remember: null },
          null,
          'policy',
          evaluation.reason
        )
        this.recordRuntimeLog(
          'info',
          'permission',
          evaluation.auto === 'exemption'
            ? 'Permission exempted'
            : evaluation.auto === 'auto_approve'
              ? 'Permission auto-approved'
              : 'Permission auto-allowed',
          {
            task_id: task.summary.task_id,
            node_id: toolNode.node_id,
            reason: evaluation.reason,
            auto: evaluation.auto,
            matched_rule_id: evaluation.matched_rule_id,
            matched_exemption_id: evaluation.matched_exemption_id
          }
        )
      }

      this.emit(task, {
        ...this.nodeEvent(toolNode),
        kind: 'tool.call.completed',
        node_type: 'tool',
        status: 'running',
        payload: {
          result: {
            tool_call_id: toolCall.tool_call_id,
            ok: true,
            output: { path: 'src/app.ts', bytes_written: 512 },
            error: null,
            duration_ms: 84,
            truncated: false
          }
        }
      })

      const published = this.publishArtifact(task, toolStep, toolNode, 1)
      this.emit(task, {
        ...this.nodeEvent(toolNode),
        kind: 'artifact.published',
        status: 'running',
        payload: published
      })

      this.completeNode(task, toolNode, {
        summary: '文件写入完成，已生成 Diff Artifact'
      })
      this.completeStep(task, toolStep)

      updatePlanItem(plan, 1, 'completed')
      updatePlanItem(plan, 2, 'running')
      planNode.plan = plan
      planNode.updated_at = nowIso()
      this.emit(task, {
        ...this.nodeEvent(planNode),
        kind: 'plan.updated',
        node_type: 'plan',
        status: 'running',
        payload: { plan }
      })

      this.completeNode(task, agentNode, {
        summary: 'Sub-Agent 已完成实现并产出 Artifact'
      })
      this.completeStep(task, agentStep)

      const reviewStep = this.appendStep(task, {
        parent_step_id: agentStep.step_id,
        topology_node_id: null,
        kind: 'review',
        title: '交叉审查 Artifact',
        status: 'running',
        messages: [this.createMessage('assistant', 'Reviewer 开始交叉验证 Diff。')],
        model: this.modelBadge('review', 'review')
      })
      const reviewer: AgentProfile = {
        agent_id: createId('agent'),
        name: 'Reviewer',
        role: 'reviewer',
        goal: '检查 Diff 的正确性与风险',
        model: this.modelBadge('review', 'review')
      }
      const reviewNode = this.createNode(task, {
        parent_node_id: planNode.node_id,
        step_id: reviewStep.step_id,
        node_type: 'review',
        status: 'running',
        title: 'Review · 交叉验证',
        summary: reviewer.goal,
        agent: reviewer,
        model: this.modelBadge('review', 'review')
      })
      reviewStep.topology_node_id = reviewNode.node_id
      this.recordModelInvocation(task, reviewStep, reviewNode, 'review')

      if (
        (await this.waitAtBreakpoint(task, reviewNode, reviewStep)) === 'abort'
      ) {
        return
      }

      if ((await this.pauseAwareSleep(task, delayMs)) === 'abort') {
        return
      }

      const report: ReviewReport = {
        report_id: createId('report'),
        verdict: 'pass',
        summary: 'Diff 结构清晰，未发现阻塞性问题。',
        findings: [],
        reviewer,
        created_at: nowIso()
      }
      reviewNode.review = report
      this.emit(task, {
        ...this.nodeEvent(reviewNode),
        kind: 'review.completed',
        node_type: 'review',
        status: 'running',
        payload: { report }
      })
      this.completeNode(task, reviewNode, { summary: '审查通过' })
      this.completeStep(task, reviewStep)

      updatePlanItem(plan, 2, 'completed')
      planNode.plan = plan
      planNode.updated_at = nowIso()
      this.emit(task, {
        ...this.nodeEvent(planNode),
        kind: 'plan.updated',
        node_type: 'plan',
        status: 'running',
        payload: { plan }
      })

      this.completeNode(task, planNode, { summary: '全部计划项完成' })

      task.summary.status = 'completed'
      this.lastError = null
      this.touch(task)
      this.recordRuntimeLog('info', 'task', 'Task completed', {
        task_id: task.summary.task_id,
        artifacts: task.artifacts.size
      })
    } catch (error) {
      const agentError = this.toAgentError(error)
      this.lastError = agentError
      this.failActiveWork(task, agentError)
      this.recordRuntimeLog('error', 'task', 'Task failed', {
        task_id: task.summary.task_id,
        code: agentError.code,
        message: agentError.message
      })
    }
  }

  /**
   * 真实执行流程：目标 → Reasoner 会话 → 工具事件 → 交付物。
   *
   * 与 Mock 流程的根本差异：
   * 1. 所有输出、命令、退出码都来自真实子进程事件，不做任何模板填充。
   * 2. Reasoner 失败即任务失败，绝不回退到 Mock 结果冒充成功。
   * 3. 取消通过 AbortSignal 传递到子进程，超时与网络错误保留原始错误码。
   */
  private async runReasonerFlow(task: TaskRecord, prompt: string): Promise<void> {
    const reasoner = this.reasoner
    if (!reasoner) {
      return
    }

    const controller = new AbortController()
    this.reasonerControllers.set(task.summary.task_id, controller)
    const startedAt = Date.now()
    const messageId = createId('message')
    let chunkIndex = 0
    let finalText: string | null = null
    let agentNode: TopologyNode | null = null
    let agentStep: StepNode | null = null
    const toolNodes = new Map<
      string,
      { node: TopologyNode; step: StepNode; command: string; started_at: number }
    >()

    try {
      task.summary.status = 'planning'
      this.touch(task)

      const goalStep = this.appendStep(task, {
        parent_step_id: task.stepTree.root_step_id,
        topology_node_id: null,
        kind: 'plan',
        title: '接收目标',
        status: 'running',
        // 用户原文由 root Step / 本轮 user Step 承载，这里不重复计入对话时间线。
        messages: [this.createMessage('system', `目标已接收：${prompt}`)]
      })
      agentStep = this.appendStep(task, {
        parent_step_id: goalStep.step_id,
        topology_node_id: null,
        kind: 'sub_agent',
        title: `${reasoner.id} 执行`,
        status: 'running',
        messages: [this.createMessage('system', `Reasoner ${reasoner.id} 已接管该任务`)],
        model: this.modelBadge('code')
      })

      const profile: AgentProfile = {
        agent_id: createId('agent'),
        name: reasoner.id === 'codex_cli' ? 'Codex' : reasoner.id,
        role: 'sub_agent',
        goal: prompt,
        model: this.modelBadge('code')
      }
      agentNode = this.createNode(task, {
        parent_node_id: null,
        step_id: agentStep.step_id,
        node_type: 'sub_agent',
        status: 'running',
        title: `Agent · ${profile.name}`,
        summary: '真实执行中',
        agent: profile,
        model: this.modelBadge('code')
      })
      agentStep.topology_node_id = agentNode.node_id
      this.completeStep(task, goalStep)
      this.recordModelInvocation(task, agentStep, agentNode, 'code')

      task.summary.status = 'running'
      this.touch(task)

      this.recordRuntimeLog('info', 'reasoner', 'Reasoner run started', {
        task_id: task.summary.task_id,
        reasoner: reasoner.id,
        cwd: task.summary.workspace_root
      })

      const events = this.providerScheduler
        ? this.providerScheduler.schedule({
            task_id: task.summary.task_id,
            kind: 'code',
            priority: 'normal',
            prompt,
            cwd: task.summary.workspace_root,
            sandbox: 'read-only',
            model: null,
            session_id: task.agentSessionId,
            timeout_ms: 600_000,
            signal: controller.signal
          })
        : reasoner.run({
            task_id: task.summary.task_id,
            prompt,
            cwd: task.summary.workspace_root,
            sandbox: 'read-only',
            model: null,
            session_id: task.agentSessionId,
            timeout_ms: 600_000,
            signal: controller.signal
          })

      for await (const event of events) {
        if (task.cancelled) {
          controller.abort()
          break
        }
        if (isProviderSchedulerEvent(event)) {
          this.applySchedulerEvent(task, event, agentNode)
          continue
        }
        this.applyReasonerEvent(task, event, {
          agentNode,
          agentStep,
          messageId,
          nextChunk: () => chunkIndex++,
          toolNodes,
          onFinalText: (text) => {
            finalText = text
          }
        })
        if (event.type === 'failed') {
          this.finishReasonerFailure(task, event.error)
          return
        }
      }

      if (task.cancelled) {
        return
      }

      const text = finalText ?? '(Reasoner 未返回可见消息)'
      const artifact = this.publishReasonerReport(task, agentStep, agentNode, text)

      this.completeNode(task, agentNode, {
        summary: 'Reasoner 执行完成',
        result: { artifact_id: artifact.artifact_id }
      })
      this.completeStep(task, agentStep)

      task.summary.status = 'completed'
      this.lastError = null
      this.touch(task)
      this.recordRuntimeLog('info', 'task', 'Task completed', {
        task_id: task.summary.task_id,
        duration_ms: Date.now() - startedAt,
        artifacts: task.artifacts.size
      })
    } catch (error) {
      this.finishReasonerFailure(task, this.toReasonerAgentError(error))
    } finally {
      this.reasonerControllers.delete(task.summary.task_id)
    }
  }

  /**
   * 调度器事件不改变任务语义，只更新节点状态与可观测性：
   * 选中节点写进 Agent 节点摘要，重试写运行时日志，前端据此显示“已切换节点”。
   */
  private applySchedulerEvent(
    task: TaskRecord,
    event: SchedulerNotice,
    agentNode: TopologyNode
  ): void {
    if (event.type === 'provider.selected') {
      agentNode.summary = `Provider ${event.provider_id} 执行中（第 ${event.attempt}/${event.total_attempts} 次）`
      agentNode.updated_at = nowIso()
      this.emit(task, {
        ...this.nodeEvent(agentNode),
        kind: 'node.updated',
        payload: { summary: agentNode.summary }
      })
      this.recordRuntimeLog('info', 'provider', 'Provider selected', {
        task_id: task.summary.task_id,
        provider_id: event.provider_id,
        attempt: event.attempt,
        total_attempts: event.total_attempts,
        reason: event.reason
      })
      this.touch(task)
      return
    }

    this.recordRuntimeLog('warn', 'provider', 'Provider retry scheduled', {
      task_id: task.summary.task_id,
      provider_id: event.provider_id,
      attempt: event.attempt,
      delay_ms: event.delay_ms,
      error_code: event.error.code
    })
  }

  /** 把单个 Reasoner 事件映射为拓扑事件；未知事件类型由前者过滤，不会到这里。 */
  private applyReasonerEvent(
    task: TaskRecord,
    event: ReasonerEvent,
    context: {
      agentNode: TopologyNode
      agentStep: StepNode
      messageId: string
      nextChunk: () => number
      toolNodes: Map<
        string,
        { node: TopologyNode; step: StepNode; command: string; started_at: number }
      >
      onFinalText: (text: string) => void
    }
  ): void {
    const { agentNode, agentStep } = context

    switch (event.type) {
      case 'session.started': {
        // 会话 ID 必须落盘：下一轮 thread.send 要靠它续接同一个 CLI 会话。
        task.agentSessionId = event.session_id
        agentNode.summary = `会话 ${event.session_id}`
        agentNode.updated_at = nowIso()
        this.emit(task, {
          ...this.nodeEvent(agentNode),
          kind: 'node.updated',
          payload: { summary: agentNode.summary }
        })
        this.touch(task)
        this.recordRuntimeLog('info', 'reasoner', 'Reasoner session started', {
          task_id: task.summary.task_id,
          session_id: event.session_id
        })
        return
      }

      case 'turn.started': {
        this.recordRuntimeLog('debug', 'reasoner', 'Reasoner turn started', {
          task_id: task.summary.task_id
        })
        return
      }

      case 'message.delta': {
        this.emit(task, {
          ...this.nodeEvent(agentNode),
          kind: 'node.output.delta',
          payload: {
            stream: 'assistant',
            delta: event.text,
            message_id: context.messageId,
            chunk_index: context.nextChunk(),
            done: false
          }
        })
        return
      }

      case 'message.completed': {
        context.onFinalText(event.text)
        const message = this.createMessage('assistant', event.text)
        agentStep.messages.push(message)
        this.emit(task, {
          ...this.nodeEvent(agentNode),
          kind: 'node.message',
          payload: { message }
        })
        return
      }

      case 'reasoning': {
        this.emit(task, {
          ...this.nodeEvent(agentNode),
          kind: 'node.log',
          payload: { level: 'debug', message: event.text, data: { stream: 'reasoning' } }
        })
        return
      }

      case 'command.started': {
        const toolCall: ToolCall = {
          tool_call_id: event.call_id,
          tool_name: 'shell',
          kind: 'shell',
          arguments: { command: event.command },
          cwd: task.summary.workspace_root,
          requires_approval: false
        }
        const step = this.appendStep(task, {
          parent_step_id: agentStep.step_id,
          topology_node_id: null,
          kind: 'tool',
          title: `执行 ${event.command}`,
          status: 'running',
          messages: [this.createMessage('assistant', `调用 shell：${event.command}`)],
          model: this.modelBadge('code')
        })
        const node = this.createNode(task, {
          parent_node_id: agentNode.node_id,
          step_id: step.step_id,
          node_type: 'tool',
          status: 'running',
          title: 'Tool · shell',
          summary: event.command,
          tool_call: toolCall,
          model: this.modelBadge('code')
        })
        step.topology_node_id = node.node_id
        context.toolNodes.set(event.call_id, {
          node,
          step,
          command: event.command,
          started_at: Date.now()
        })
        this.emit(task, {
          ...this.nodeEvent(node),
          kind: 'tool.call.requested',
          node_type: 'tool',
          payload: { tool_call: toolCall }
        })
        return
      }

      case 'command.completed': {
        const entry = context.toolNodes.get(event.call_id)
        if (!entry) {
          this.recordRuntimeLog('warn', 'tool', '收到未知命令的完成事件', {
            task_id: task.summary.task_id,
            call_id: event.call_id
          })
          return
        }
        const result: ToolResult = {
          tool_call_id: event.call_id,
          ok: event.ok,
          output: {
            command: event.command,
            exit_code: event.exit_code,
            stdout: event.output
          },
          error: event.ok
            ? null
            : {
                code: 'TOOL_EXIT_NONZERO',
                message: `命令退出码 ${event.exit_code ?? 'unknown'}`,
                retryable: false,
                source: 'tool'
              },
          duration_ms: Date.now() - entry.started_at,
          truncated: false
        }
        this.emit(task, {
          ...this.nodeEvent(entry.node),
          kind: 'tool.call.completed',
          node_type: 'tool',
          payload: { result }
        })
        entry.step.messages.push(this.createMessage('tool', event.output))
        this.completeNode(task, entry.node, {
          summary: event.command,
          result: result.output
        })
        this.completeStep(task, entry.step)
        this.recordRuntimeLog(event.ok ? 'debug' : 'warn', 'tool', 'Tool call completed', {
          task_id: task.summary.task_id,
          call_id: event.call_id,
          exit_code: event.exit_code,
          duration_ms: result.duration_ms
        })
        return
      }

      case 'file.change': {
        this.recordRuntimeLog('warn', 'tool', 'Reasoner 报告了文件变更', {
          task_id: task.summary.task_id,
          changes: event.changes.map((change) => `${change.kind}:${change.path}`)
        })
        return
      }

      case 'tool.item': {
        this.recordRuntimeLog('debug', 'tool', `Reasoner 工具项：${event.tool_name}`, {
          task_id: task.summary.task_id,
          call_id: event.call_id
        })
        return
      }

      case 'notice': {
        this.recordRuntimeLog('warn', 'reasoner', event.message, {
          task_id: task.summary.task_id,
          retryable: event.retryable
        })
        return
      }

      case 'completed': {
        if (event.text) {
          context.onFinalText(event.text)
        }
        return
      }

      case 'failed':
        return
    }
  }

  /** Reasoner 失败：如实落库为任务失败，并保留原始错误码。 */
  private finishReasonerFailure(task: TaskRecord, error: AgentError): void {
    if (task.cancelled) {
      return
    }
    this.lastError = error
    this.failActiveWork(task, error)
    this.recordRuntimeLog('error', 'task', 'Task failed', {
      task_id: task.summary.task_id,
      code: error.code,
      message: error.message
    })
  }

  private toReasonerAgentError(error: unknown): AgentError {
    if (error instanceof CoreRpcError) {
      return {
        code: String(error.code),
        message: error.message,
        retryable: false,
        source: 'model'
      }
    }
    return {
      code: 'REASONER_ERROR',
      message: error instanceof Error ? error.message : String(error),
      retryable: false,
      source: 'model'
    }
  }

  /** 把 Reasoner 的最终回答落成可审查产物，内容 100% 来自真实输出。 */
  private publishReasonerReport(
    task: TaskRecord,
    step: StepNode,
    node: TopologyNode,
    text: string
  ): Artifact {
    const artifactId = createId('artifact')
    const revisionId = createId('revision')
    const now = nowIso()

    const revision: ArtifactRevision = {
      revision_id: revisionId,
      artifact_id: artifactId,
      revision_number: 1,
      parent_revision_id: null,
      created_at: now,
      created_by_step_id: step.step_id,
      title: task.summary.title,
      summary: `Reasoner ${this.reasoner?.id ?? 'unknown'} 的真实输出`,
      body: {
        representation: 'document',
        content: {
          format: 'markdown',
          text,
          language: 'markdown',
          line_count: text.split('\n').length,
          content_hash: hashString(text)
        }
      },
      review: createReviewState('in_review'),
      model: this.modelBadge('code')
    }

    const artifact: Artifact = {
      artifact_id: artifactId,
      task_id: task.summary.task_id,
      branch_id: step.branch_id,
      step_id: step.step_id,
      node_id: node.node_id,
      kind: 'review_report',
      title: task.summary.title,
      file_path: null,
      language: 'markdown',
      origin: 'agent',
      review_status: 'in_review',
      current_revision_id: revisionId,
      revision_ids: [revisionId],
      created_at: now,
      updated_at: now,
      tags: ['reasoner', this.reasoner?.id ?? 'unknown', 'report']
    }

    task.artifacts.set(artifactId, artifact)
    task.revisions.set(revisionId, revision)
    node.artifact_ids.push(artifactId)

    this.emit(task, {
      ...this.nodeEvent(node),
      kind: 'artifact.published',
      status: node.status,
      payload: { artifact, revision }
    })
    this.touch(task)
    this.recordRuntimeLog('info', 'artifact', 'Artifact published', {
      task_id: task.summary.task_id,
      artifact_id: artifactId,
      kind: artifact.kind
    })

    return artifact
  }

  private async runForkBranch(
    task: TaskRecord,
    branchId: BranchId,
    forkStep: StepNode,
    prompt: string
  ): Promise<void> {
    if (task.cancelled) {
      return
    }

    const plan = createMockPlan(`分叉：${prompt}`)
    const planNode = this.createNode(task, {
      parent_node_id: null,
      branch_id: branchId,
      step_id: forkStep.step_id,
      node_type: 'plan',
      status: 'running',
      title: '分叉重试规划',
      summary: '从历史 Step 重新规划',
      plan,
      model: this.modelBadge('plan', 'plan')
    })
    forkStep.topology_node_id = planNode.node_id
    this.recordModelInvocation(task, forkStep, planNode, 'plan')
    this.emit(task, {
      ...this.nodeEvent(planNode),
      kind: 'plan.updated',
      node_type: 'plan',
      status: 'running',
      payload: { plan }
    })

    if ((await this.waitAtBreakpoint(task, planNode, forkStep)) === 'abort') {
      return
    }

    if (
      (await this.pauseAwareSleep(task, Math.max(120, task.options.step_delay_ms))) ===
      'abort'
    ) {
      return
    }

    updatePlanItem(plan, 0, 'completed')
    updatePlanItem(plan, 1, 'completed')
    updatePlanItem(plan, 2, 'completed')
    planNode.plan = plan
    planNode.updated_at = nowIso()
    this.emit(task, {
      ...this.nodeEvent(planNode),
      kind: 'plan.updated',
      node_type: 'plan',
      status: 'running',
      payload: { plan }
    })

    this.completeNode(task, planNode, { summary: '分叉分支执行完成' })
    this.completeStep(task, forkStep)
    this.maybeCompleteTask(task)
  }

  /**
   * 把一段文本按分片推送为 node.output.delta，供前端逐字渲染。
   * 分片共享同一个 message_id，chunk_index 单调递增，最后一片 done=true。
   */
  private async streamNodeOutput(
    task: TaskRecord,
    node: TopologyNode,
    step: StepNode,
    text: string,
    delayMs: number
  ): Promise<void> {
    const message = this.createMessage('assistant', text)
    step.messages.push(message)
    step.updated_at = nowIso()

    const chunkSize = 6
    const chunks: string[] = []
    for (let index = 0; index < text.length; index += chunkSize) {
      chunks.push(text.slice(index, index + chunkSize))
    }
    if (chunks.length === 0) {
      return
    }

    const gap = Math.max(6, Math.min(40, Math.floor(delayMs / chunks.length)))
    for (let index = 0; index < chunks.length; index += 1) {
      if ((await this.waitWhilePaused(task)) === 'abort') {
        return
      }
      this.emit(task, {
        ...this.nodeEvent(node),
        kind: 'node.output.delta',
        status: 'running',
        payload: {
          stream: 'assistant',
          delta: chunks[index] ?? '',
          message_id: message.message_id,
          chunk_index: index,
          done: index === chunks.length - 1
        }
      })
      if (index < chunks.length - 1) {
        await sleep(gap)
      }
    }
  }

  /** 暂停期间阻塞等待，任务被取消时返回 abort。 */
  private async waitWhilePaused(task: TaskRecord): Promise<'continue' | 'abort'> {
    while (task.paused && !task.cancelled) {
      await sleep(40)
    }
    return task.cancelled ? 'abort' : 'continue'
  }

  /** 可暂停的步骤间隔：等待前后各检查一次暂停与取消。 */
  private async pauseAwareSleep(
    task: TaskRecord,
    ms: number
  ): Promise<'continue' | 'abort'> {
    if ((await this.waitWhilePaused(task)) === 'abort') {
      return 'abort'
    }
    await sleep(ms)
    return this.waitWhilePaused(task)
  }

  /**
   * 若节点命中启用的断点，暂停并等待用户继续 / 终止。
   * abort 表示流程应停止（任务取消或用户终止）。
   */
  private async waitAtBreakpoint(
    task: TaskRecord,
    node: TopologyNode,
    step: StepNode
  ): Promise<'continue' | 'abort'> {
    const breakpoint = this.findMatchingBreakpoint(task, node)
    if (!breakpoint) {
      return 'continue'
    }

    const action = await this.pauseAndWait(task, node, {
      pause_id: createId('pause'),
      reason: 'breakpoint',
      message: `命中断点：${breakpoint.note ?? breakpoint.breakpoint_id}`,
      requested_at: nowIso(),
      editable: true,
      approval: null,
      breakpoint: {
        breakpoint_id: breakpoint.breakpoint_id,
        matched_on:
          breakpoint.target.type === 'node'
            ? 'node'
            : breakpoint.target.type === 'node_type'
              ? 'node_type'
              : 'step',
        note: breakpoint.note
      },
      review: null
    })

    if (!action) {
      return 'abort'
    }
    if (action.type === 'reject') {
      const error: AgentError = {
        code: 'BREAKPOINT_REJECTED',
        message: '用户在断点处终止了执行',
        retryable: false,
        source: 'core'
      }
      this.failNode(task, node, error)
      this.failStep(task, step, error)
      task.summary.status = 'failed'
      this.touch(task)
      return 'abort'
    }
    if (action.type === 'modify') {
      this.applyResumeModification(node, step, action)
    }
    return 'continue'
  }

  private pauseAndWait(
    task: TaskRecord,
    node: TopologyNode,
    pause: NodePauseInfo
  ): Promise<NodeResumeAction | null> {
    if (task.activePause) {
      return Promise.reject(invalidState('Another pause is already active', task.summary.task_id))
    }

    return new Promise<NodeResumeAction | null>((resolve) => {
      task.activePause = {
        node_id: node.node_id,
        pause_id: pause.pause_id,
        resolve
      }
      this.pauseNode(task, node, pause)
    })
  }

  private pauseNode(task: TaskRecord, node: TopologyNode, pause: NodePauseInfo): void {
    const now = nowIso()
    node.status = 'paused'
    node.pause = pause
    node.updated_at = now
    this.emit(task, {
      ...this.nodeEvent(node),
      kind: 'node.paused',
      status: 'paused',
      payload: { pause }
    })
    task.summary.status = pause.approval ? 'waiting_approval' : 'paused'
    this.touch(task)
    this.recordRuntimeLog(
      'info',
      pause.approval ? 'permission' : 'breakpoint',
      pause.approval ? 'Approval requested' : 'Breakpoint hit',
      {
        task_id: task.summary.task_id,
        node_id: node.node_id,
        pause_id: pause.pause_id,
        approval_id: pause.approval?.approval_id ?? null
      }
    )
  }

  private buildPermissionAction(
    task: TaskRecord,
    toolCall: ToolCall
  ): PermissionAction {
    const target = String(toolCall.arguments.path ?? toolCall.tool_name)
    const actionType: PermissionAction['action_type'] =
      toolCall.kind === 'shell'
        ? 'shell_exec'
        : toolCall.kind === 'network'
          ? 'network_request'
          : toolCall.kind === 'file_read' || toolCall.kind === 'search'
            ? 'file_read'
            : toolCall.kind === 'file_delete'
              ? 'file_delete'
              : toolCall.kind === 'mcp'
                ? 'mcp_tool'
                : 'file_write'
    const risk: PermissionAction['risk'] =
      actionType === 'file_read'
        ? 'safe'
        : actionType === 'file_delete'
          ? 'dangerous'
          : 'moderate'

    return {
      action_type: actionType,
      target,
      arguments: { ...toolCall.arguments },
      cwd: toolCall.cwd ?? task.summary.workspace_root,
      risk,
      description: `Tool ${toolCall.tool_name} 请求访问 ${target}`
    }
  }

  private buildPendingPermission(
    task: TaskRecord,
    node: TopologyNode,
    step: StepNode,
    action: PermissionAction,
    pauseId: PauseId,
    reason: string
  ): PendingPermission {
    const preview: PermissionPreview = {
      kind: 'diff',
      diff: createMockDiff('src/app.ts', 1),
      command: action.action_type === 'shell_exec' ? action.target : null,
      urls: [],
      paths:
        action.action_type === 'file_write' ||
        action.action_type === 'file_delete'
          ? [action.target]
          : []
    }

    return {
      approval_id: createId('approval'),
      task_id: task.summary.task_id,
      step_id: step.step_id,
      node_id: node.node_id,
      pause_id: pauseId,
      action,
      policy: task.summary.permission_policy,
      proposed_verdict: 'ask',
      reason,
      preview,
      requested_at: nowIso(),
      expires_at: null
    }
  }

  private recordApproval(
    task: TaskRecord,
    approval: PendingPermission,
    verdict: 'allow' | 'deny',
    action: NodeResumeAction,
    modifiedAction: PermissionAction | null,
    decidedBy: 'user' | 'policy',
    policyNote: string | null = null
  ): void {
    const note =
      action.type === 'reject'
        ? action.reason
        : action.type === 'modify'
          ? action.reason
          : policyNote

    task.approvalHistory.push({
      approval_id: approval.approval_id,
      task_id: approval.task_id,
      step_id: approval.step_id,
      node_id: approval.node_id,
      action: approval.action,
      policy: approval.policy,
      verdict,
      decided_by: decidedBy,
      decided_at: nowIso(),
      modified_action: modifiedAction,
      note
    })

    this.recordRuntimeLog(
      verdict === 'allow' ? 'info' : 'warn',
      'permission',
      verdict === 'allow' ? 'Approval granted' : 'Approval denied',
      {
        task_id: approval.task_id,
        node_id: approval.node_id,
        approval_id: approval.approval_id,
        decided_by: decidedBy,
        action_type: approval.action.action_type,
        target: approval.action.target
      }
    )
  }

  private applyResumeModification(
    node: TopologyNode,
    step: StepNode,
    action: NodeResumeAction
  ): PermissionAction | null {
    if (action.type !== 'modify') {
      return null
    }

    if (node.tool_call && action.modified_params) {
      node.tool_call = {
        ...node.tool_call,
        arguments: {
          ...node.tool_call.arguments,
          ...action.modified_params
        }
      }
      node.updated_at = nowIso()
    }

    if (action.modified_prompt) {
      step.messages.push(this.createMessage('user', `修改指令：${action.modified_prompt}`))
      step.updated_at = nowIso()
    }

    if (!node.tool_call) {
      return null
    }

    return {
      action_type: node.tool_call.kind === 'shell' ? 'shell_exec' : 'file_write',
      target: String(node.tool_call.arguments.path ?? node.tool_call.tool_name),
      arguments: node.tool_call.arguments,
      cwd: node.tool_call.cwd,
      risk: 'moderate',
      description: '用户修改参数后继续执行'
    }
  }

  private findMatchingBreakpoint(
    task: TaskRecord,
    node: TopologyNode
  ): BreakpointConfig | null {
    for (const breakpoint of task.breakpoints.values()) {
      if (!breakpoint.enabled) {
        continue
      }
      if (
        breakpoint.target.type === 'node' &&
        breakpoint.target.node_id === node.node_id
      ) {
        return breakpoint
      }
      if (
        breakpoint.target.type === 'node_type' &&
        breakpoint.target.node_type === node.node_type
      ) {
        return breakpoint
      }
      if (
        breakpoint.target.type === 'step' &&
        breakpoint.target.step_id === node.step_id
      ) {
        return breakpoint
      }
    }
    return null
  }

  /** 计划生成后立即产出一份 Markdown 计划文档，供 Artifacts 面板审查。 */
  private publishPlanArtifact(
    task: TaskRecord,
    step: StepNode,
    node: TopologyNode,
    plan: PlanDocument
  ): { artifact: Artifact; revision: ArtifactRevision } {
    const artifactId = createId('artifact')
    const revisionId = createId('revision')
    const now = nowIso()
    const text = renderPlanMarkdown(plan)

    const revision: ArtifactRevision = {
      revision_id: revisionId,
      artifact_id: artifactId,
      revision_number: 1,
      parent_revision_id: null,
      created_at: now,
      created_by_step_id: step.step_id,
      title: plan.title,
      summary: plan.summary,
      body: {
        representation: 'document',
        content: {
          format: 'markdown',
          text,
          language: 'markdown',
          line_count: text.split('\n').length,
          content_hash: hashString(text)
        }
      },
      review: createReviewState('in_review'),
      model: this.modelBadge('plan')
    }

    const artifact: Artifact = {
      artifact_id: artifactId,
      task_id: task.summary.task_id,
      branch_id: step.branch_id,
      step_id: step.step_id,
      node_id: node.node_id,
      kind: 'markdown_plan',
      title: plan.title,
      file_path: null,
      language: 'markdown',
      origin: 'agent',
      review_status: 'in_review',
      current_revision_id: revisionId,
      revision_ids: [revisionId],
      created_at: now,
      updated_at: now,
      tags: ['mock', 'plan', 'markdown']
    }

    task.artifacts.set(artifactId, artifact)
    task.revisions.set(revisionId, revision)
    node.artifact_ids.push(artifactId)
    step.messages.push(
      this.createMessage('assistant', `已生成计划文档 Artifact：${artifact.title}`)
    )

    this.emit(task, {
      ...this.nodeEvent(node),
      kind: 'artifact.published',
      status: node.status,
      payload: { artifact, revision }
    })
    this.touch(task)
    this.recordRuntimeLog('info', 'artifact', 'Artifact published', {
      task_id: task.summary.task_id,
      artifact_id: artifact.artifact_id,
      revision_id: revisionId,
      kind: artifact.kind
    })

    return { artifact, revision }
  }

  private publishArtifact(
    task: TaskRecord,
    step: StepNode,
    node: TopologyNode,
    revisionNumber: number
  ): { artifact: Artifact; revision: ArtifactRevision } {
    const filePath = 'src/app.ts'
    const artifactId = createId('artifact')
    const revisionId = createId('revision')
    const now = nowIso()
    const diff = createMockDiff(filePath, revisionNumber)
    const revision: ArtifactRevision = {
      revision_id: revisionId,
      artifact_id: artifactId,
      revision_number: revisionNumber,
      parent_revision_id: null,
      created_at: now,
      created_by_step_id: step.step_id,
      title: '修改 greet 函数',
      summary: '将 greeting 结果转为大写并提取中间变量。',
      body: {
        representation: 'diff',
        diff
      },
      review: createReviewState('in_review'),
      model: this.modelBadge('code')
    }

    const artifact: Artifact = {
      artifact_id: artifactId,
      task_id: task.summary.task_id,
      branch_id: step.branch_id,
      step_id: step.step_id,
      node_id: node.node_id,
      kind: 'code_diff',
      title: `修改 ${filePath}`,
      file_path: filePath,
      language: 'typescript',
      origin: 'agent',
      review_status: 'in_review',
      current_revision_id: revisionId,
      revision_ids: [revisionId],
      created_at: now,
      updated_at: now,
      tags: ['mock', 'diff']
    }

    task.artifacts.set(artifactId, artifact)
    task.revisions.set(revisionId, revision)
    node.artifact_ids.push(artifactId)
    step.messages.push(this.createMessage('assistant', `已生成 Artifact：${artifact.title}`))
    this.touch(task)
    this.recordRuntimeLog('info', 'artifact', 'Artifact published', {
      task_id: task.summary.task_id,
      artifact_id: artifact.artifact_id,
      revision_id: revisionId,
      file_path: filePath
    })

    return { artifact, revision }
  }

  private addRevision(
    task: TaskRecord,
    artifact: Artifact,
    node: TopologyNode,
    step: StepNode,
    revisionNumber: number,
    summary: string
  ): ArtifactRevision {
    const revisionId = createId('revision')
    const revision: ArtifactRevision = {
      revision_id: revisionId,
      artifact_id: artifact.artifact_id,
      revision_number: revisionNumber,
      parent_revision_id: artifact.current_revision_id,
      created_at: nowIso(),
      created_by_step_id: step.step_id,
      title: `第 ${revisionNumber} 版修订`,
      summary,
      body: this.buildRevisionBody(task, artifact, revisionNumber, summary),
      review: createReviewState('in_review'),
      model: artifact.kind === 'markdown_plan' ? this.modelBadge('plan') : this.modelBadge('code')
    }

    task.revisions.set(revisionId, revision)
    artifact.revision_ids.push(revisionId)
    artifact.current_revision_id = revisionId
    artifact.review_status = 'in_review'
    artifact.updated_at = nowIso()

    this.emitArtifactUpdated(task, artifact, revision, 'revision_added')
    this.touch(task)

    return revision
  }

  /** 修订保持原 Artifact 的表示形式：文档继续产出文档，代码继续产出 Diff。 */
  private buildRevisionBody(
    task: TaskRecord,
    artifact: Artifact,
    revisionNumber: number,
    summary: string
  ): ArtifactRevision['body'] {
    const current = task.revisions.get(artifact.current_revision_id)
    if (current?.body.representation === 'document') {
      const previous = current.body.content
      const text = `${previous.text.trimEnd()}\n\n## 修订记录\n\n- r${revisionNumber}：${summary}\n`
      return {
        representation: 'document',
        content: {
          format: previous.format,
          text,
          language: previous.language,
          line_count: text.split('\n').length,
          content_hash: hashString(text)
        }
      }
    }

    return {
      representation: 'diff',
      diff: createMockDiff(artifact.file_path ?? 'src/app.ts', revisionNumber)
    }
  }

  private completeNode(
    task: TaskRecord,
    node: TopologyNode,
    input: { summary?: string | null; result?: JsonValue | null } = {}
  ): void {
    const now = nowIso()
    node.status = 'completed'
    node.completed_at = now
    node.updated_at = now
    node.progress = null

    this.emit(task, {
      ...this.nodeEvent(node),
      kind: 'node.completed',
      status: 'completed',
      payload: {
        summary: input.summary ?? null,
        duration_ms: node.started_at
          ? Math.max(0, Date.parse(now) - Date.parse(node.started_at))
          : null,
        usage: null,
        artifact_ids: [...node.artifact_ids],
        result: input.result ?? null
      }
    })
    this.touch(task)
  }

  private failNode(task: TaskRecord, node: TopologyNode, error: AgentError): void {
    const now = nowIso()
    const pendingApproval = node.pause?.approval ?? null
    node.status = 'failed'
    node.error = error
    node.pause = null
    node.updated_at = now
    node.completed_at = now

    this.emit(task, {
      ...this.nodeEvent(node),
      kind: 'node.failed',
      status: 'failed',
      payload: {
        error,
        retryable: error.retryable
      }
    })

    if (pendingApproval) {
      task.pendingPermissions.delete(pendingApproval.approval_id)
    }
    this.touch(task)
  }

  private appendStep(
    task: TaskRecord,
    input: {
      parent_step_id?: StepId | null
      branch_id?: BranchId
      topology_node_id: NodeId | null
      kind: StepKind
      title: string
      status?: StepStatus
      messages?: StepMessage[]
      context?: ContextPayload[]
      model?: StepNode['model']
    }
  ): StepNode {
    const now = nowIso()
    const branchId = input.branch_id ?? task.stepTree.active_branch_id
    const parentStepId =
      input.parent_step_id === undefined
        ? task.stepTree.active_step_ids_by_branch[branchId] ?? task.stepTree.root_step_id
        : input.parent_step_id

    const step: StepNode = {
      step_id: createId('step'),
      task_id: task.summary.task_id,
      parent_step_id: parentStepId,
      branch_id: branchId,
      fork_from_step_id: null,
      topology_node_id: input.topology_node_id,
      kind: input.kind,
      title: input.title,
      status: input.status ?? 'running',
      state_snapshot_hash: null,
      messages: input.messages ?? [],
      context: input.context ?? [],
      model: input.model ?? null,
      error: null,
      metrics: null,
      created_at: now,
      updated_at: now,
      started_at: now,
      completed_at: null,
      child_step_ids: []
    }

    if (parentStepId) {
      const parent = task.stepTree.steps[parentStepId]
      if (parent) {
        parent.child_step_ids.push(step.step_id)
      }
    }

    task.stepTree.steps[step.step_id] = step
    const branch = task.stepTree.branches[branchId]
    if (branch) {
      branch.head_step_id = step.step_id
    }
    task.stepTree.active_step_ids_by_branch[branchId] = step.step_id
    if (task.stepTree.active_branch_id === branchId) {
      task.stepTree.active_step_id = step.step_id
      task.summary.active_step_id = step.step_id
    }
    task.stepTree.updated_at = now
    this.touch(task)

    return step
  }

  private completeStep(task: TaskRecord, step: StepNode): void {
    const now = nowIso()
    const snapshot = createMockSnapshot({
      taskId: task.summary.task_id,
      stepId: step.step_id,
      branchId: step.branch_id,
      workspaceRoot: task.summary.workspace_root,
      artifactIds: [...task.artifacts.keys()],
      revision: ++task.snapshotRevision
    })

    step.status = 'completed'
    step.state_snapshot_hash = snapshot.snapshot_hash
    step.completed_at = now
    step.updated_at = now
    task.snapshots.set(snapshot.snapshot_hash, snapshot)
    this.captureStepState(task, step)

    const node = step.topology_node_id
      ? task.nodes.get(step.topology_node_id)
      : undefined
    if (node) {
      this.emit(task, {
        ...this.nodeEvent(node),
        kind: 'checkpoint.created',
        status: node.status,
        payload: { snapshot }
      })
    }
    this.touch(task)
  }

  private failStep(task: TaskRecord, step: StepNode, error: AgentError): void {
    const now = nowIso()
    const snapshot = createMockSnapshot({
      taskId: task.summary.task_id,
      stepId: step.step_id,
      branchId: step.branch_id,
      workspaceRoot: task.summary.workspace_root,
      artifactIds: [...task.artifacts.keys()],
      revision: ++task.snapshotRevision
    })

    step.status = 'failed'
    step.error = error
    step.state_snapshot_hash = snapshot.snapshot_hash
    step.completed_at = now
    step.updated_at = now
    task.snapshots.set(snapshot.snapshot_hash, snapshot)
    this.captureStepState(task, step)
    this.touch(task)
  }

  private captureStepState(task: TaskRecord, step: StepNode): void {
    task.stepTopology.set(
      step.step_id,
      structuredClone(this.buildTopologyForBranch(task, step.branch_id))
    )
    task.stepArtifacts.set(
      step.step_id,
      structuredClone(
        [...task.artifacts.values()].filter(
          (artifact) => artifact.branch_id === step.branch_id
        )
      )
    )
  }

  private buildTopologyForBranch(task: TaskRecord, branchId: BranchId): TopologySnapshot {
    const nodes = [...task.nodes.values()].filter(
      (node) => node.branch_id === branchId
    )
    const allowed = new Set(nodes.map((node) => node.node_id))
    const edges = task.edges.filter(
      (edge) => allowed.has(edge.from_node_id) && allowed.has(edge.to_node_id)
    )

    return {
      task_id: task.summary.task_id,
      branch_id: branchId,
      nodes,
      edges,
      latest_sequence: task.sequence,
      captured_at: nowIso()
    }
  }

  /** 列表预览只需要消息，避免为 50 条线程反复构造完整时间线。 */
  private collectThreadMessages(task: TaskRecord): ThreadMessageItem[] {
    const messages: ThreadMessageItem[] = []
    const steps = Object.values(task.stepTree.steps).sort((left, right) => {
      const byTime = left.created_at.localeCompare(right.created_at)
      return byTime !== 0 ? byTime : left.step_id.localeCompare(right.step_id)
    })

    for (const step of steps) {
      for (const message of step.messages) {
        if (message.role !== 'user' && message.role !== 'assistant') {
          continue
        }
        const text = message.content
          .map((part) => (part.type === 'text' ? part.text : ''))
          .join('\n')
          .trim()
        if (text.length === 0) {
          continue
        }
        messages.push({
          kind: 'message',
          item_id: message.message_id,
          step_id: step.step_id,
          message_id: message.message_id,
          role: message.role,
          text,
          model: message.model ?? step.model ?? null,
          created_at: message.created_at
        })
      }
    }

    return messages
  }

  /**
   * 线程时间线：只做聚合，不写任何新状态。
   * 消息来自 Step 消息、工具卡来自 tool 节点、Diff 来自 Artifact、
   * 审批卡来自挂起中的 PendingPermission。
   */
  private collectThreadItems(task: TaskRecord): ThreadTimelineItem[] {
    const items: ThreadTimelineItem[] = [...this.collectThreadMessages(task)]

    // 工具卡：同一 Step 下的 Diff 产物汇总成行内 +x −y 摘要。
    const diffStatsByStep = new Map<StepId, DiffStats>()
    for (const artifact of task.artifacts.values()) {
      const revision = task.revisions.get(artifact.current_revision_id)
      if (!revision || revision.body.representation !== 'diff') {
        continue
      }
      const current = diffStatsByStep.get(artifact.step_id)
      const stats = revision.body.diff.stats
      diffStatsByStep.set(
        artifact.step_id,
        current
          ? {
              additions: current.additions + stats.additions,
              deletions: current.deletions + stats.deletions,
              files_changed: current.files_changed + stats.files_changed
            }
          : { ...stats }
      )
    }

    for (const node of task.nodes.values()) {
      if (node.node_type !== 'tool' || !node.tool_call) {
        continue
      }
      const step = task.stepTree.steps[node.step_id]
      const output = (step?.messages ?? [])
        .filter((message) => message.role === 'tool')
        .map((message) =>
          message.content
            .map((part) => (part.type === 'text' ? part.text : ''))
            .join('\n')
        )
        .join('\n')
        .trim()

      items.push({
        kind: 'tool_call',
        item_id: node.node_id,
        step_id: node.step_id,
        node_id: node.node_id,
        tool_call_id: node.tool_call.tool_call_id,
        tool_name: node.tool_call.tool_name,
        tool_kind: node.tool_call.kind,
        command:
          typeof node.tool_call.arguments.command === 'string'
            ? node.tool_call.arguments.command
            : node.summary ?? node.title,
        status:
          node.status === 'running'
            ? 'running'
            : node.status === 'failed'
              ? 'failed'
              : 'completed',
        exit_code: null,
        output: output.length > 0 ? output : null,
        requires_approval: node.tool_call.requires_approval,
        diff_stats: diffStatsByStep.get(node.step_id) ?? null,
        created_at: node.created_at
      })
    }

    for (const artifact of task.artifacts.values()) {
      const revision = task.revisions.get(artifact.current_revision_id)
      items.push({
        kind: 'artifact',
        item_id: artifact.artifact_id,
        step_id: artifact.step_id,
        artifact_id: artifact.artifact_id,
        title: artifact.title,
        artifact_kind: artifact.kind,
        review_status: artifact.review_status,
        diff_stats:
          revision && revision.body.representation === 'diff'
            ? revision.body.diff.stats
            : null,
        created_at: artifact.created_at
      })
    }

    for (const permission of task.pendingPermissions.values()) {
      items.push({
        kind: 'approval',
        item_id: permission.approval_id,
        step_id: permission.step_id,
        node_id: permission.node_id,
        approval_id: permission.approval_id,
        pause_id: permission.pause_id,
        action: permission.action,
        created_at: permission.requested_at
      })
    }

    return items.sort((left, right) => {
      const byTime = left.created_at.localeCompare(right.created_at)
      return byTime !== 0 ? byTime : left.item_id.localeCompare(right.item_id)
    })
  }

  private buildThreadSummary(
    task: TaskRecord,
    items?: ThreadTimelineItem[]
  ): ThreadSummary {
    const timeline = items ?? this.collectThreadMessages(task)
    const messages = timeline.filter(
      (item): item is ThreadMessageItem => item.kind === 'message'
    )
    const last = messages[messages.length - 1] ?? null

    let runState: ThreadRunState = 'idle'
    if (task.summary.status === 'failed') {
      runState = 'failed'
    } else if (
      task.summary.status === 'waiting_approval' ||
      task.pendingPermissions.size > 0
    ) {
      runState = 'waiting_approval'
    } else if (
      task.summary.status === 'running' ||
      task.summary.status === 'planning' ||
      task.summary.status === 'paused'
    ) {
      runState = 'running'
    }

    return {
      thread_id: task.summary.task_id,
      task_id: task.summary.task_id,
      title: task.summary.title,
      workspace_root: task.summary.workspace_root,
      status: task.summary.status,
      run_state: runState,
      message_count: messages.length,
      last_message_at: last?.created_at ?? task.summary.updated_at,
      preview: last ? truncateText(last.text, 160) : null,
      engine: task.summary.engine,
      model: task.summary.active_model,
      agent_session_id: task.agentSessionId,
      created_at: task.summary.created_at,
      updated_at: task.summary.updated_at
    }
  }

  private buildTaskDetail(task: TaskRecord): TaskDetail {
    return {
      task: task.summary,
      step_tree: task.stepTree,
      topology: this.buildTopologyForBranch(task, task.stepTree.active_branch_id),
      artifacts: [...task.artifacts.values()],
      pending_permissions: [...task.pendingPermissions.values()],
      breakpoints: [...task.breakpoints.values()],
      model_router_revision: this.modelConfig.revision
    }
  }

  private createNode(
    task: TaskRecord,
    input: {
      parent_node_id: NodeId | null
      branch_id?: BranchId
      step_id: StepId
      node_type: TopologyNodeType
      status?: TopologyNodeStatus
      title: string
      summary?: string | null
      agent?: AgentProfile | null
      plan?: PlanDocument | null
      tool_call?: ToolCall | null
      model?: TopologyNode['model']
    }
  ): TopologyNode {
    const now = nowIso()
    const node: TopologyNode = {
      node_id: createId('node'),
      parent_node_id: input.parent_node_id,
      task_id: task.summary.task_id,
      branch_id: input.branch_id ?? task.stepTree.active_branch_id,
      step_id: input.step_id,
      node_type: input.node_type,
      status: input.status ?? 'running',
      title: input.title,
      summary: input.summary ?? null,
      progress: null,
      pause: null,
      error: null,
      artifact_ids: [],
      agent: input.agent ?? null,
      plan: input.plan ?? null,
      tool_call: input.tool_call ?? null,
      review: null,
      hook: null,
      model: input.model ?? null,
      created_at: now,
      updated_at: now,
      started_at: now,
      completed_at: null
    }

    task.nodes.set(node.node_id, node)
    if (node.parent_node_id) {
      task.edges.push({
        edge_id: createId('edge'),
        from_node_id: node.parent_node_id,
        to_node_id: node.node_id,
        kind: 'parent',
        label: null
      })
    }

    this.emit(task, {
      ...this.nodeEvent(node),
      kind: 'node.created',
      status: node.status,
      payload: {
        title: node.title,
        summary: node.summary,
        created_by: 'agent',
        agent: node.agent,
        plan: node.plan,
        tool_call: node.tool_call,
        hook: node.hook,
        model: node.model
      }
    })
    this.touch(task)

    return node
  }

  private nodeEvent(node: TopologyNode): {
    branch_id: BranchId
    step_id: StepId
    node_id: NodeId
    parent_node_id: NodeId | null
    node_type: TopologyNodeType
    status: TopologyNodeStatus
  } {
    return {
      branch_id: node.branch_id,
      step_id: node.step_id,
      node_id: node.node_id,
      parent_node_id: node.parent_node_id,
      node_type: node.node_type,
      status: node.status
    }
  }

  private emit(task: TaskRecord, input: TopologyEventInput): TopologyEvent {
    const event = {
      ...input,
      event_id: createId('event'),
      task_id: task.summary.task_id,
      sequence: ++task.sequence,
      timestamp: nowIso()
    } as TopologyEvent

    task.events.push(event)
    if (task.events.length > 5000) {
      task.events.splice(0, task.events.length - 5000)
    }

    this.notify('event.topology', event)
    return event
  }

  private emitArtifactUpdated(
    task: TaskRecord,
    artifact: Artifact,
    revision: ArtifactRevision,
    change: 'revision_added' | 'review_updated' | 'status_changed'
  ): void {
    const node = task.nodes.get(artifact.node_id)
    if (!node) {
      return
    }
    this.emit(task, {
      ...this.nodeEvent(node),
      kind: 'artifact.updated',
      status: node.status,
      payload: {
        artifact,
        revision,
        change
      }
    })
  }

  private modelBadge(
    role: ModelRouteRole,
    nodeType: TopologyNodeType | null = null
  ): ModelBadge {
    return toModelBadge(resolveModelRoute(this.modelConfig, role, nodeType), role)
  }

  /** 记录一次 Mock 模型调用，供 UI 展示路由命中的 provider/model 与用量。 */
  private recordModelInvocation(
    task: TaskRecord,
    step: StepNode,
    node: TopologyNode,
    role: ModelRouteRole
  ): ModelInvocationRecord {
    const resolution = resolveModelRoute(
      this.modelConfig,
      role,
      node.node_type
    )
    const inputTokens = 160 + node.title.length * 6
    const outputTokens = 64 + (node.summary?.length ?? 0) * 2
    const pricing = resolution?.model.pricing ?? null
    const costUsd = pricing
      ? Number(
          (
            (inputTokens * pricing.input_per_million_usd +
              outputTokens * pricing.output_per_million_usd) /
            1_000_000
          ).toFixed(6)
        )
      : null
    const usage: TokenUsage = {
      input_tokens: inputTokens,
      output_tokens: outputTokens,
      cached_input_tokens: 0,
      total_tokens: inputTokens + outputTokens,
      cost_usd: costUsd
    }

    const record: ModelInvocationRecord = {
      invocation_id: createId('invocation'),
      task_id: task.summary.task_id,
      step_id: step.step_id,
      node_id: node.node_id,
      route_id: resolution?.route.route_id ?? 'route-unresolved',
      provider_id: resolution?.provider.provider_id ?? node.model?.provider_id ?? 'mock',
      model_id: resolution?.model.model_id ?? node.model?.model_id ?? 'mock-reasoner',
      status: 'completed',
      started_at: node.created_at,
      completed_at: nowIso(),
      usage,
      error: null
    }

    task.modelInvocations.set(record.invocation_id, record)
    return record
  }

  private notifyRuntimeStatusIfChanged(): void {
    const status = this.getRuntimeStatus()
    const signature = JSON.stringify({
      state: status.state,
      active_task_ids: status.active_task_ids,
      queued_tasks: status.queued_tasks,
      last_error: status.last_error?.code ?? null
    })
    if (signature === this.runtimeStatusSignature) {
      return
    }
    this.runtimeStatusSignature = signature
    this.notify('runtime.status.changed', status)
  }

  private touch(task: TaskRecord): void {
    this.refreshTaskSummary(task)
    this.persistence.saveTask(task)
    this.notify('task.changed', task.summary)
    this.notifyRuntimeStatusIfChanged()
  }

  private refreshTaskSummary(task: TaskRecord): void {
    task.summary.updated_at = nowIso()
    task.summary.active_branch_id = task.stepTree.active_branch_id
    task.summary.active_step_id = task.stepTree.active_step_id
    task.summary.branch_count = Object.keys(task.stepTree.branches).length
    task.summary.badges = {
      pending_approvals: task.pendingPermissions.size,
      open_review_comments: [...task.comments.values()].filter(
        (comment) => comment.status === 'open'
      ).length,
      running_nodes: [...task.nodes.values()].filter(
        (node) => node.status === 'running'
      ).length,
      failed_nodes: [...task.nodes.values()].filter(
        (node) => node.status === 'failed'
      ).length,
      artifact_count: task.artifacts.size
    }
  }

  /**
   * Core 重启后，原异步执行链已丢失。
   * 对仍然处于运行/暂停态的任务做显式失败收口，避免出现无法继续的 paused 节点。
   */
  private recoverInterruptedTasks(): void {
    const error: AgentError = {
      code: 'CORE_RESTARTED',
      message: 'Core 进程重启，未完成的执行链已中断',
      retryable: true,
      source: 'core'
    }
    const activeStatuses: TaskStatus[] = [
      'planning',
      'running',
      'paused',
      'waiting_approval'
    ]

    for (const task of this.tasks.values()) {
      if (!activeStatuses.includes(task.summary.status)) {
        continue
      }

      task.cancelled = true
      task.activePause = null

      for (const node of task.nodes.values()) {
        if (
          node.status === 'running' ||
          node.status === 'paused' ||
          node.status === 'pending'
        ) {
          node.status = 'failed'
          node.error = error
          node.pause = null
          node.updated_at = nowIso()
          node.completed_at = nowIso()
        }
      }

      for (const step of Object.values(task.stepTree.steps)) {
        if (
          step.status === 'running' ||
          step.status === 'paused' ||
          step.status === 'pending'
        ) {
          step.status = 'failed'
          step.error = error
          step.updated_at = nowIso()
          step.completed_at = nowIso()
        }
      }

      task.pendingPermissions.clear()
      for (const submission of task.submissions.values()) {
        if (
          submission.status === 'queued' ||
          submission.status === 'dispatched'
        ) {
          submission.status = 'superseded'
        }
      }
      task.summary.status = 'failed'
      this.refreshTaskSummary(task)

      try {
        this.persistence.saveTask(task)
      } catch (caught) {
        const message = caught instanceof Error ? caught.message : String(caught)
        process.stderr.write(
          `[core] failed to persist recovered task ${task.summary.task_id}: ${message}\n`
        )
      }
    }
  }

  private schedule(
    task: TaskRecord,
    delayMs: number,
    run: () => void | Promise<void>
  ): void {
    const timer = setTimeout(() => {
      task.timers.delete(timer)
      if (task.cancelled) {
        return
      }
      try {
        const result = run()
        if (result instanceof Promise) {
          void result.catch((error) => this.handleAsyncFailure(task, error))
        }
      } catch (error) {
        this.handleAsyncFailure(task, error)
      }
    }, delayMs)
    task.timers.add(timer)
  }

  /** 兜底异步执行异常，避免未捕获异常导致 Core 进程退出。 */
  private handleAsyncFailure(task: TaskRecord, error: unknown): void {
    if (task.cancelled) {
      return
    }
    const agentError = this.toAgentError(error)
    this.lastError = agentError
    this.failActiveWork(task, agentError)
    this.recordRuntimeLog('error', 'task', 'Task execution failed', {
      task_id: task.summary.task_id,
      code: agentError.code,
      message: agentError.message
    })
  }

  /** 将任务内所有进行中的节点/Step 收口为 failed，并一次性持久化。 */
  private failActiveWork(task: TaskRecord, error: AgentError): void {
    const now = nowIso()

    for (const node of task.nodes.values()) {
      if (
        node.status !== 'running' &&
        node.status !== 'paused' &&
        node.status !== 'pending'
      ) {
        continue
      }
      node.status = 'failed'
      node.error = error
      node.pause = null
      node.updated_at = now
      node.completed_at = now
      this.emit(task, {
        ...this.nodeEvent(node),
        kind: 'node.failed',
        status: 'failed',
        payload: {
          error,
          retryable: error.retryable
        }
      })
    }

    for (const step of Object.values(task.stepTree.steps)) {
      if (
        step.status !== 'running' &&
        step.status !== 'paused' &&
        step.status !== 'pending'
      ) {
        continue
      }
      step.status = 'failed'
      step.error = error
      step.updated_at = now
      step.completed_at = now
    }

    task.pendingPermissions.clear()
    task.summary.status = 'failed'
    for (const submission of task.submissions.values()) {
      if (submission.status === 'queued' || submission.status === 'dispatched') {
        submission.status = 'superseded'
      }
    }
    this.touch(task)
  }

  private cancelTaskInternal(task: TaskRecord): void {
    task.cancelled = true
    task.paused = false
    task.pausedFrom = null
    // 真实 Reasoner 必须终止子进程，否则会继续消耗模型额度。
    const controller = this.reasonerControllers.get(task.summary.task_id)
    if (controller) {
      controller.abort()
    }
    for (const timer of task.timers) {
      clearTimeout(timer)
    }
    task.timers.clear()

    if (task.activePause) {
      const active = task.activePause
      task.activePause = null
      active.resolve(null)
    }

    const now = nowIso()
    for (const node of task.nodes.values()) {
      if (
        node.status === 'running' ||
        node.status === 'paused' ||
        node.status === 'pending'
      ) {
        node.status = 'cancelled'
        node.pause = null
        node.updated_at = now
        this.emit(task, {
          ...this.nodeEvent(node),
          kind: 'node.cancelled',
          status: 'cancelled',
          payload: { reason: 'Task cancelled by user' }
        })
      }
    }

    task.pendingPermissions.clear()
    for (const step of Object.values(task.stepTree.steps)) {
      if (
        step.status === 'running' ||
        step.status === 'paused' ||
        step.status === 'pending'
      ) {
        step.status = 'cancelled'
        step.updated_at = now
      }
    }

    for (const submission of task.submissions.values()) {
      if (submission.status === 'queued' || submission.status === 'dispatched') {
        submission.status = 'superseded'
      }
    }

    task.summary.status = 'cancelled'
  }

  private maybeCompleteTask(task: TaskRecord): void {
    if (task.summary.status === 'cancelled' || task.summary.status === 'failed') {
      return
    }
    if (task.activePause) {
      return
    }
    const hasActiveNodes = [...task.nodes.values()].some(
      (node) =>
        node.status === 'running' ||
        node.status === 'paused' ||
        node.status === 'pending'
    )
    if (!hasActiveNodes) {
      task.summary.status = 'completed'
      this.touch(task)
    }
  }

  private requireTask(taskId: TaskId): TaskRecord {
    const task = this.tasks.get(taskId)
    if (!task) {
      throw taskNotFound(taskId)
    }
    return task
  }

  private locateArtifact(artifactId: ArtifactId): {
    task: TaskRecord
    artifact: Artifact
  } {
    for (const task of this.tasks.values()) {
      const artifact = task.artifacts.get(artifactId)
      if (artifact) {
        return { task, artifact }
      }
    }
    throw artifactNotFound(artifactId)
  }

  private locateComment(commentId: CommentId): {
    task: TaskRecord
    comment: ReviewComment
  } {
    for (const task of this.tasks.values()) {
      const comment = task.comments.get(commentId)
      if (comment) {
        return { task, comment }
      }
    }
    throw commentNotFound(commentId)
  }

  private extractRootPrompt(task: TaskRecord): string {
    const rootStep = task.stepTree.steps[task.stepTree.root_step_id]
    const userMessage = rootStep?.messages.find((message) => message.role === 'user')
    const text = (userMessage?.content ?? [])
      .map((part) => (part.type === 'text' ? part.text : ''))
      .join('\n')
      .trim()
    return text.length > 0 ? text : task.summary.title
  }

  private createMessage(
    role: StepMessage['role'],
    text: string
  ): StepMessage {
    return {
      message_id: createId('message'),
      role,
      content: [{ type: 'text', text }],
      created_at: nowIso(),
      model: null,
      usage: null
    }
  }

  private toAgentError(error: unknown): AgentError {
    if (error instanceof Error) {
      return {
        code: 'MOCK_ENGINE_ERROR',
        message: error.message,
        retryable: false,
        source: 'core'
      }
    }
    return {
      code: 'MOCK_ENGINE_ERROR',
      message: 'Unknown MockEngine error',
      retryable: false,
      source: 'core'
    }
  }
}

function deriveTitle(prompt: string): string {
  const firstLine = prompt.trim().split(/\r?\n/, 1)[0] ?? '未命名任务'
  return firstLine.length > 36 ? `${firstLine.slice(0, 36)}…` : firstLine
}

function truncateText(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length <= max ? flat : `${flat.slice(0, max)}…`
}

function updatePlanItem(plan: PlanDocument, index: number, status: 'completed' | 'running' | 'pending' | 'failed' | 'skipped'): void {
  const item = plan.items[index]
  if (!item) {
    return
  }
  item.status = status
  plan.revision += 1
  plan.updated_at = nowIso()
}

function sameBreakpointTarget(
  left: BreakpointConfig['target'],
  right: BreakpointConfig['target']
): boolean {
  return (
    left.type === right.type &&
    left.node_id === right.node_id &&
    left.node_type === right.node_type &&
    left.step_id === right.step_id
  )
}
