/**
 * @agent-demo/protocol
 *
 * 桌面端 Coding Agent 的唯一协议真实源（Single Source of Truth）。
 * Electron 渲染进程、Electron 主进程与 Core 子进程之间传输的所有
 * JSON-RPC 方法、事件、Step 树、快照、权限审批、Artifact 审查与
 * 多模型路由结构，都必须从这里导入，禁止各自私自定义。
 *
 * 设计约定：
 * 1. 所有结构必须可被 JSON.stringify 序列化，不包含函数、Map、Set、Date。
 * 2. 所有 ID 均为不透明字符串，UI 不得解析其内部格式。
 * 3. 所有时间字段均为 ISO-8601 字符串（建议 UTC，例如 2026-01-01T00:00:00.000Z）。
 * 4. 字段命名沿用架构铁律中的 snake_case（step_id / node_type / state_snapshot_hash）。
 * 5. 可空语义统一使用显式的 `null`；仅“补丁/可选参数”使用 `?`。
 */

/**
 * 协议版本。Core 启动握手与 ping 都会回传该值。
 * 0.2.0：新增 thread.* 会话线程方法与 CoreCapabilities.threads，旧方法集不变。
 * 0.3.0：新增 provider.list 与 provider.changed 通知，暴露真实 Provider 调度器状态。
 */
export const PROTOCOL_VERSION = '0.4.0'

/* ========================================================================== */
/* 1. JSON 与基础标识                                                          */
/* ========================================================================== */

export type JsonPrimitive = string | number | boolean | null
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue }
export type JsonObject = { [key: string]: JsonValue }

export type TaskId = string
export type StepId = string
export type BranchId = string
export type NodeId = string
export type EventId = string
export type ArtifactId = string
export type ArtifactRevisionId = string
export type CommentId = string
export type ApprovalId = string
export type BreakpointId = string
export type PauseId = string
export type SnapshotHash = string
export type ContextId = string
export type SubmissionId = string
export type IsoTimestamp = string

/* ========================================================================== */
/* 2. 通用错误与用量                                                          */
/* ========================================================================== */

export type ErrorSource = 'core' | 'model' | 'tool' | 'permission' | 'snapshot' | 'unknown'

export interface AgentError {
  code: string
  message: string
  retryable: boolean
  source: ErrorSource
  detail?: JsonValue
}

export interface TokenUsage {
  input_tokens: number
  output_tokens: number
  cached_input_tokens?: number
  total_tokens?: number
  cost_usd?: number | null
}

export interface StepMetrics {
  duration_ms: number | null
  tool_call_count: number
  model_call_count: number
  usage: TokenUsage | null
}

/* ========================================================================== */
/* 3. 统一上下文注入（原语 C 输入端）                                          */
/* ========================================================================== */

export type ContextSource =
  | 'clipboard'
  | 'screenshot'
  | 'selection'
  | 'file'
  | 'terminal'
  | 'browser'
  | 'global_input'
  | 'manual'

export type ContextContent =
  | { type: 'text'; text: string }
  | {
      type: 'image'
      mime_type: string
      data_uri: string | null
      file_path: string | null
      width: number | null
      height: number | null
    }
  | {
      type: 'file_ref'
      file_path: string
      start_line: number | null
      end_line: number | null
      content_hash: string | null
    }
  | {
      type: 'selection'
      file_path: string
      start_line: number
      end_line: number
      text: string
      language: string | null
    }
  | {
      type: 'terminal'
      command: string | null
      output: string
      exit_code: number | null
    }

export interface ContextMetadata {
  size_bytes: number | null
  truncated: boolean
  origin_app: string | null
  cursor: { file_path: string; line: number; column: number } | null
  extra: JsonObject | null
}

export interface ContextPayload {
  context_id: ContextId
  source: ContextSource
  label: string
  mime_type: string
  created_at: IsoTimestamp
  content: ContextContent
  metadata: ContextMetadata
}

/* ========================================================================== */
/* 4. 多模型路由（原语 C 模型端）                                              */
/* ========================================================================== */

export type ModelProviderKind = 'mock' | 'openai_compatible' | 'anthropic'

export type ModelTag = 'reasoning' | 'fast' | 'code' | 'vision' | 'long_context' | 'cheap'

/**
 * 路由角色，而不是明文模型名。
 * Core 解析顺序：node_type_overrides -> role_route_ids -> default_route_id。
 */
export type ModelRouteRole =
  | 'plan'
  | 'code'
  | 'review'
  | 'sub_agent'
  | 'chat'
  | 'summarize'
  | 'title'

export type ModelFailureKind =
  | 'rate_limit'
  | 'timeout'
  | 'server_error'
  | 'context_overflow'
  | 'auth_error'

export interface ModelCapabilities {
  streaming: boolean
  tool_calling: boolean
  vision: boolean
  reasoning: boolean
  prompt_caching: boolean
}

export interface ModelPricing {
  input_per_million_usd: number
  output_per_million_usd: number
  cached_input_per_million_usd: number | null
}

export interface ModelDescriptor {
  model_id: string
  display_name: string
  context_window_tokens: number
  max_output_tokens: number
  capabilities: ModelCapabilities
  tags: ModelTag[]
  pricing: ModelPricing | null
}

export interface ModelProviderBase {
  provider_id: string
  display_name: string
  enabled: boolean
  models: ModelDescriptor[]
}

export interface MockModelProviderConfig extends ModelProviderBase {
  kind: 'mock'
  latency_ms: number
  simulate_failures: boolean
}

export interface OpenAiCompatibleProviderConfig extends ModelProviderBase {
  kind: 'openai_compatible'
  base_url: string
  /** 只存密钥引用，禁止在协议层落明文密钥。 */
  api_key_ref: string
  organization: string | null
  headers: Record<string, string>
}

export interface AnthropicProviderConfig extends ModelProviderBase {
  kind: 'anthropic'
  base_url: string
  api_key_ref: string
  anthropic_version: string
  headers: Record<string, string>
}

export type ModelProviderConfig =
  | MockModelProviderConfig
  | OpenAiCompatibleProviderConfig
  | AnthropicProviderConfig

export interface ModelRequestParameters {
  temperature: number | null
  top_p: number | null
  max_output_tokens: number | null
  stop: string[] | null
  seed: number | null
}

export interface ModelRouteFallback {
  provider_id: string
  model_id: string
  parameters: ModelRequestParameters | null
  on: ModelFailureKind[]
}

export interface ModelRoute {
  route_id: string
  role: ModelRouteRole
  display_name: string
  provider_id: string
  model_id: string
  parameters: ModelRequestParameters
  fallback: ModelRouteFallback[]
  enabled: boolean
}

export interface ArenaContestant {
  contestant_id: string
  label: string
  route_id: string
}

/** Phase 2 多模型 Arena 的类型预留。 */
export interface ArenaConfig {
  enabled: boolean
  mode: 'parallel' | 'sequential'
  contestants: ArenaContestant[]
  judge_route_id: string | null
}

export interface ModelRouterConfig {
  revision: number
  providers: ModelProviderConfig[]
  routes: ModelRoute[]
  default_route_id: string
  role_route_ids: Partial<Record<ModelRouteRole, string>>
  node_type_overrides: Partial<Record<TopologyNodeType, string>>
  arena: ArenaConfig
}

export type ModelRouteResolvedBy = 'node_type_override' | 'role' | 'default'

export interface ModelRouteResolution {
  route: ModelRoute
  provider: ModelProviderConfig
  model: ModelDescriptor
  resolved_by: ModelRouteResolvedBy
}

export interface ModelBadge {
  provider_id: string
  provider_name: string
  model_id: string
  model_name: string
  role: ModelRouteRole | null
}

export interface ModelInvocationRecord {
  invocation_id: string
  task_id: TaskId
  step_id: StepId
  node_id: NodeId
  route_id: string
  provider_id: string
  model_id: string
  status: 'running' | 'completed' | 'failed'
  started_at: IsoTimestamp
  completed_at: IsoTimestamp | null
  usage: TokenUsage | null
  error: AgentError | null
}

/** 用量聚合维度：按任务、模型、供应商、路由或日期（UTC）分组。 */
export type ModelUsageGroupBy = 'task' | 'model' | 'provider' | 'route' | 'day'

/**
 * 一组模型调用的用量合计。
 * cost_usd 只累加有定价的调用；无定价调用计入 unpriced_invocation_count，
 * 避免把“未知费用”当成 0 混进总额。
 */
export interface ModelUsageTotals {
  invocation_count: number
  failed_invocation_count: number
  input_tokens: number
  output_tokens: number
  cached_input_tokens: number
  total_tokens: number
  cost_usd: number
  priced_invocation_count: number
  unpriced_invocation_count: number
}

export interface ModelUsageRow extends ModelUsageTotals {
  /** 分组键：task_id / model_id / provider_id / route_id / YYYY-MM-DD。 */
  key: string
  /** 供 UI 直接展示的名称，缺省回退为 key。 */
  label: string
  first_invoked_at: IsoTimestamp | null
  last_invoked_at: IsoTimestamp | null
}

export interface ModelUsageSummary {
  group_by: ModelUsageGroupBy
  totals: ModelUsageTotals
  rows: ModelUsageRow[]
  generated_at: IsoTimestamp
}

/**
 * 单个 Provider 的 API Key 状态。
 * 密钥明文只存在于 Core 内存，协议层永远只回传掩码。
 */
export interface ModelApiKeyStatus {
  provider_id: string
  api_key_ref: string
  configured: boolean
  masked_key: string | null
  updated_at: IsoTimestamp | null
}

/** 模型连通性测试结果；失败时 error 给出可重试语义与错误来源。 */
export interface ModelConnectionTestResult {
  ok: boolean
  provider_id: string
  provider_kind: ModelProviderKind
  model_id: string | null
  /** 实际请求的端点，便于用户核对 base_url 拼写。 */
  endpoint: string
  latency_ms: number
  http_status: number | null
  error: AgentError | null
  checked_at: IsoTimestamp
}

/* ========================================================================== */
/* 5. Diff、Artifacts 与文档式审查                                             */
/* ========================================================================== */

export type DiffLineKind = 'context' | 'addition' | 'deletion'

export interface DiffStats {
  additions: number
  deletions: number
  files_changed: number
}

/**
 * 单行唯一标识，供 UI 精确选中行区间并创建评论锚点。
 * 约定格式：`${side}:${line_number}`，其中 side 为 old / new。
 * 同一 revision 内该 ID 必须稳定；revision 之间可以复用。
 */
export interface DiffLine {
  line_id: string
  kind: DiffLineKind
  old_line_number: number | null
  new_line_number: number | null
  content: string
}

export interface DiffHunk {
  hunk_id: string
  old_start: number
  old_lines: number
  new_start: number
  new_lines: number
  header: string
  lines: DiffLine[]
}

export interface UnifiedDiff {
  file_path: string
  old_path: string | null
  base_hash: string | null
  target_hash: string | null
  hunks: DiffHunk[]
  stats: DiffStats
  is_new_file: boolean
  is_deleted_file: boolean
  truncated: boolean
}

export interface ArtifactDocument {
  format: 'markdown' | 'code' | 'plain_text'
  text: string
  language: string | null
  line_count: number
  content_hash: string
}

/** 一个 Artifact 对应一个文件/文档；多文件变更由多个 Artifact 表达。 */
export type ArtifactKind =
  | 'code_diff'
  | 'code_file'
  | 'markdown_plan'
  | 'review_report'
  | 'terminal_output'
  | 'image'
  | 'other'

export type ArtifactOrigin = 'agent' | 'user' | 'system'

export type ArtifactReviewStatus =
  | 'draft'
  | 'in_review'
  | 'changes_requested'
  | 'approved'
  | 'rejected'

export type ArtifactRevisionBody =
  | { representation: 'diff'; diff: UnifiedDiff }
  | { representation: 'document'; content: ArtifactDocument }
  | {
      representation: 'binary'
      mime_type: string
      uri: string
      size_bytes: number | null
    }

export interface ArtifactReviewState {
  status: ArtifactReviewStatus
  open_comment_ids: CommentId[]
  resolved_comment_ids: CommentId[]
  reviewed_at: IsoTimestamp | null
  reviewed_by: 'user' | 'agent' | null
  decision_note: string | null
}

export interface ArtifactRevision {
  revision_id: ArtifactRevisionId
  artifact_id: ArtifactId
  revision_number: number
  parent_revision_id: ArtifactRevisionId | null
  created_at: IsoTimestamp
  created_by_step_id: StepId
  title: string | null
  summary: string | null
  body: ArtifactRevisionBody
  review: ArtifactReviewState
  model: ModelBadge | null
}

export interface Artifact {
  artifact_id: ArtifactId
  task_id: TaskId
  branch_id: BranchId
  step_id: StepId
  node_id: NodeId
  kind: ArtifactKind
  title: string
  file_path: string | null
  language: string | null
  origin: ArtifactOrigin
  review_status: ArtifactReviewStatus
  current_revision_id: ArtifactRevisionId
  revision_ids: ArtifactRevisionId[]
  created_at: IsoTimestamp
  updated_at: IsoTimestamp
  tags: string[]
}

/** 文档式评论锚点：行级 Diff、Markdown/文档行区间，或整文件。 */
export type ReviewAnchor =
  | {
      target: 'diff'
      file_path: string
      hunk_id: string | null
      side: 'old' | 'new'
      start_line: number
      end_line: number
      selected_text: string | null
      line_ids: string[]
    }
  | {
      target: 'document'
      file_path: string | null
      start_line: number
      end_line: number
      selected_text: string | null
    }
  | {
      target: 'file'
      file_path: string | null
    }

export type ReviewCommentSeverity = 'note' | 'issue' | 'blocker'
export type ReviewCommentStatus = 'open' | 'resolved' | 'dismissed'

export interface ReviewCommentAuthor {
  kind: 'user' | 'agent' | 'system'
  display_name: string
  avatar_uri: string | null
}

export interface ReviewReply {
  reply_id: string
  body: string
  author: ReviewCommentAuthor
  created_at: IsoTimestamp
}

export interface ReviewComment {
  comment_id: CommentId
  artifact_id: ArtifactId
  revision_id: ArtifactRevisionId
  anchor: ReviewAnchor
  body: string
  author: ReviewCommentAuthor
  status: ReviewCommentStatus
  severity: ReviewCommentSeverity
  created_at: IsoTimestamp
  updated_at: IsoTimestamp
  replies: ReviewReply[]
}

export type ArtifactRevisionIntent = 'revise' | 'regenerate' | 'explain'

export type ReviewSubmissionStatus = 'queued' | 'dispatched' | 'completed' | 'superseded'

/**
 * “一键打包发回 Agent 修订”的不可变快照。
 * 同时携带 comment_ids 与评论内容，确保 Agent 侧拿到的是提交当刻的完整上下文。
 */
export interface ArtifactReviewSubmission {
  submission_id: SubmissionId
  task_id: TaskId
  artifact_id: ArtifactId
  revision_id: ArtifactRevisionId
  intent: ArtifactRevisionIntent
  comment_ids: CommentId[]
  comments: ReviewComment[]
  instruction: string | null
  status: ReviewSubmissionStatus
  created_at: IsoTimestamp
  resulting_step_id: StepId | null
}

/* ========================================================================== */
/* 6. 权限审批（PermissionGate）                                               */
/* ========================================================================== */

export type PermissionPolicy = 'readonly' | 'ask' | 'auto_safe'

export type PermissionRisk = 'safe' | 'moderate' | 'dangerous'

export type PermissionActionType =
  | 'file_read'
  | 'file_write'
  | 'file_delete'
  | 'shell_exec'
  | 'network_request'
  | 'model_call'
  | 'mcp_tool'

export interface PermissionAction {
  action_type: PermissionActionType
  target: string
  arguments: JsonObject | null
  cwd: string | null
  risk: PermissionRisk
  description: string
}

export type PermissionRuleDecision = 'allow' | 'ask' | 'deny'

export interface PermissionRule {
  rule_id: string
  description: string | null
  action_type: PermissionActionType | '*'
  pattern: string | null
  decision: PermissionRuleDecision
  risk_max: PermissionRisk | null
  enabled: boolean
}

export interface PermissionAllowlist {
  commands: string[]
  paths: string[]
  hosts: string[]
}

/** 审批动作的发起方；`*` 表示任意角色。 */
export type ApprovalActor = 'agent' | 'user' | 'system' | '*'

/**
 * 自动审批规则：条件命中后直接通过，不再挂起等待人工决策。
 * 仍会写入 ApprovalRecord（decided_by=policy），保留审计轨迹。
 */
export interface AutoApproveRule {
  rule_id: string
  description: string | null
  action_type: PermissionActionType | '*'
  pattern: string | null
  risk_max: PermissionRisk | null
  enabled: boolean
}

/**
 * 完全访问豁免：指定角色在匹配路径下跳过审批流程。
 * 豁免不能绕过显式的 deny 规则与 readonly 只读策略。
 */
export interface ApprovalExemption {
  exemption_id: string
  description: string | null
  actor: ApprovalActor
  action_type: PermissionActionType | '*'
  path_patterns: string[]
  enabled: boolean
}

export interface PermissionConfig {
  default_policy: PermissionPolicy
  rules: PermissionRule[]
  allowlist: PermissionAllowlist
  workspace_root: string
  auto_approve_rules: AutoApproveRule[]
  exemptions: ApprovalExemption[]
}

export type PermissionVerdict = 'allow' | 'deny' | 'ask'

export interface PermissionPreview {
  kind: 'diff' | 'command' | 'network' | 'none'
  diff: UnifiedDiff | null
  command: string | null
  urls: string[]
  paths: string[]
}

/** 挂起中的审批请求；UI 通过 rpc.resume_node 答复。 */
export interface PendingPermission {
  approval_id: ApprovalId
  task_id: TaskId
  step_id: StepId
  node_id: NodeId
  pause_id: PauseId
  action: PermissionAction
  policy: PermissionPolicy
  proposed_verdict: PermissionVerdict
  reason: string
  preview: PermissionPreview | null
  requested_at: IsoTimestamp
  expires_at: IsoTimestamp | null
}

/** 审批审计记录。 */
export interface ApprovalRecord {
  approval_id: ApprovalId
  task_id: TaskId
  step_id: StepId
  node_id: NodeId
  action: PermissionAction
  policy: PermissionPolicy
  verdict: 'allow' | 'deny'
  decided_by: 'policy' | 'user'
  decided_at: IsoTimestamp
  modified_action: PermissionAction | null
  note: string | null
}

export type FileApprovalStatus = 'pending' | 'approved' | 'rejected' | 'cancelled'

/**
 * 文件级审批单：在文件详情页发起，与具体 Artifact Revision 关联。
 * 与 PendingPermission 的区别是它不阻塞执行链，属于变更记录的审批管理。
 */
export interface FileApprovalRecord {
  approval_id: ApprovalId
  task_id: TaskId
  file_path: string
  artifact_id: ArtifactId | null
  revision_id: ArtifactRevisionId | null
  diff_stats: DiffStats | null
  action_type: PermissionActionType
  risk: PermissionRisk
  reason: string
  status: FileApprovalStatus
  requested_by: 'user' | 'agent'
  requested_at: IsoTimestamp
  decided_at: IsoTimestamp | null
  decided_by: 'user' | 'policy' | null
  decision_note: string | null
}

/* ========================================================================== */
/* 7. 拓扑执行原语                                                            */
/* ========================================================================== */

export type TopologyNodeType = 'plan' | 'agent' | 'sub_agent' | 'tool' | 'hook' | 'review'

/**
 * 前五种状态严格对应架构铁律；
 * cancelled 是对用户主动取消场景的显式扩展。
 */
export type TopologyNodeStatus =
  | 'pending'
  | 'running'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'cancelled'

export type StepStatus = TopologyNodeStatus

export type StepKind =
  | 'user_input'
  | 'plan'
  | 'agent'
  | 'sub_agent'
  | 'tool'
  | 'hook'
  | 'review'
  | 'approval'
  | 'artifact_revision'
  | 'checkpoint'

export type PlanItemStatus = 'pending' | 'running' | 'completed' | 'failed' | 'skipped'

export interface PlanItem {
  item_id: string
  title: string
  detail: string | null
  status: PlanItemStatus
  node_id: NodeId | null
  depends_on: string[]
}

export interface PlanDocument {
  plan_id: string
  title: string
  summary: string | null
  items: PlanItem[]
  revision: number
  created_at: IsoTimestamp
  updated_at: IsoTimestamp
}

export type ToolKind =
  | 'file_read'
  | 'file_write'
  | 'file_edit'
  | 'file_delete'
  | 'shell'
  | 'search'
  | 'network'
  | 'mcp'
  | 'internal'

export interface ToolCall {
  tool_call_id: string
  tool_name: string
  kind: ToolKind
  arguments: JsonObject
  cwd: string | null
  requires_approval: boolean
}

export interface ToolResult {
  tool_call_id: string
  ok: boolean
  output: JsonValue | null
  error: AgentError | null
  duration_ms: number | null
  truncated: boolean
}

export interface AgentProfile {
  agent_id: string
  name: string
  role: 'orchestrator' | 'sub_agent' | 'reviewer'
  goal: string | null
  model: ModelBadge | null
}

export type ReviewVerdict = 'pass' | 'needs_changes' | 'reject'

export interface ReviewFinding {
  finding_id: string
  severity: 'info' | 'warning' | 'error'
  title: string
  detail: string | null
  file_path: string | null
  start_line: number | null
  end_line: number | null
  related_artifact_id: ArtifactId | null
}

export interface ReviewReport {
  report_id: string
  verdict: ReviewVerdict
  summary: string
  findings: ReviewFinding[]
  reviewer: AgentProfile
  created_at: IsoTimestamp
}

export type HookStage =
  | 'pre_plan'
  | 'post_plan'
  | 'pre_tool'
  | 'post_tool'
  | 'pre_artifact'
  | 'pre_apply'
  | 'post_step'
  | 'on_error'

export interface HookDescriptor {
  hook_id: string
  name: string
  stage: HookStage
  enabled: boolean
  config: JsonObject | null
}

export interface NodeProgress {
  current: number
  total: number | null
  label: string | null
}

/* ========================================================================== */
/* 8. 节点级断点、暂停与恢复                                                   */
/* ========================================================================== */

export type NodePauseReason = 'breakpoint' | 'permission' | 'review' | 'manual'

export interface BreakpointTarget {
  type: 'node' | 'node_type' | 'step'
  node_id: NodeId | null
  node_type: TopologyNodeType | null
  step_id: StepId | null
}

export interface BreakpointConfig {
  breakpoint_id: BreakpointId
  task_id: TaskId
  enabled: boolean
  target: BreakpointTarget
  note: string | null
  created_at: IsoTimestamp
}

export interface BreakpointHit {
  breakpoint_id: BreakpointId
  matched_on: 'node' | 'node_type' | 'step'
  note: string | null
}

export interface ReviewPauseContext {
  artifact_id: ArtifactId
  revision_id: ArtifactRevisionId
  comment_ids: CommentId[]
}

/** 一个节点进入 paused 时携带的全部信息。 */
export interface NodePauseInfo {
  pause_id: PauseId
  reason: NodePauseReason
  message: string
  requested_at: IsoTimestamp
  editable: boolean
  approval: PendingPermission | null
  breakpoint: BreakpointHit | null
  review: ReviewPauseContext | null
}

export type ApprovalRememberScope = 'once' | 'session' | 'always'

/**
 * UI 的三个核心动作：
 * - 批准 -> approve
 * - 拒绝 -> reject
 * - 修改参数后继续 -> modify
 * 断点/审查场景可直接 continue。
 */
export type NodeResumeAction =
  | { type: 'approve'; remember: ApprovalRememberScope | null }
  | { type: 'reject'; reason: string | null }
  | {
      type: 'modify'
      modified_params: JsonObject | null
      modified_prompt: string | null
      reason: string | null
    }
  | { type: 'continue' }

/* ========================================================================== */
/* 9. 拓扑图快照与事件流                                                       */
/* ========================================================================== */

export interface TopologyNode {
  node_id: NodeId
  parent_node_id: NodeId | null
  task_id: TaskId
  branch_id: BranchId
  step_id: StepId
  node_type: TopologyNodeType
  status: TopologyNodeStatus
  title: string
  summary: string | null
  progress: NodeProgress | null
  pause: NodePauseInfo | null
  error: AgentError | null
  artifact_ids: ArtifactId[]
  agent: AgentProfile | null
  plan: PlanDocument | null
  tool_call: ToolCall | null
  review: ReviewReport | null
  hook: HookDescriptor | null
  model: ModelBadge | null
  created_at: IsoTimestamp
  updated_at: IsoTimestamp
  started_at: IsoTimestamp | null
  completed_at: IsoTimestamp | null
}

export type TopologyEdgeKind = 'parent' | 'dependency' | 'retry' | 'fork'

export interface TopologyEdge {
  edge_id: string
  from_node_id: NodeId
  to_node_id: NodeId
  kind: TopologyEdgeKind
  label: string | null
}

/** 供 UI 初次加载、Step 历史预览与 Core 重启后重新同步。 */
export interface TopologySnapshot {
  task_id: TaskId
  branch_id: BranchId
  nodes: TopologyNode[]
  edges: TopologyEdge[]
  latest_sequence: number
  captured_at: IsoTimestamp
}

/**
 * 所有拓扑事件的公共字段。
 * 严格满足架构铁律：event_id / node_id / parent_node_id / node_type / status / payload。
 */
export interface TopologyEventBase {
  event_id: EventId
  task_id: TaskId
  branch_id: BranchId
  step_id: StepId
  node_id: NodeId
  parent_node_id: NodeId | null
  node_type: TopologyNodeType
  status: TopologyNodeStatus
  sequence: number
  timestamp: IsoTimestamp
}

export interface NodeCreatedPayload {
  title: string
  summary: string | null
  created_by: 'core' | 'agent' | 'user'
  agent: AgentProfile | null
  plan: PlanDocument | null
  tool_call: ToolCall | null
  hook: HookDescriptor | null
  model: ModelBadge | null
}

/** node.updated 使用补丁语义，未出现的字段表示不修改。 */
export interface NodeUpdatedPayload {
  title?: string
  summary?: string
  progress?: NodeProgress
  plan?: PlanDocument
  tool_call?: ToolCall
  model?: ModelBadge
}

export interface NodeMessagePayload {
  message: StepMessage
}

export interface NodeOutputDeltaPayload {
  stream: 'assistant' | 'reasoning' | 'stdout' | 'stderr'
  delta: string
  message_id: string | null
  /** 同一 message_id 下的分片序号，从 0 开始；用于前端丢弃重复或乱序分片。 */
  chunk_index?: number
  /** 该 message 的最后一个分片；前端收到后可结束“输入中”态。 */
  done?: boolean
}

export interface NodeLogPayload {
  level: 'debug' | 'info' | 'warn' | 'error'
  message: string
  data: JsonValue | null
}

export interface NodePausedPayload {
  pause: NodePauseInfo
}

export interface NodeResumedPayload {
  pause_id: PauseId
  action: NodeResumeAction
  resumed_at: IsoTimestamp
}

export interface NodeCompletedPayload {
  summary: string | null
  duration_ms: number | null
  usage: TokenUsage | null
  artifact_ids: ArtifactId[]
  result: JsonValue | null
}

export interface NodeFailedPayload {
  error: AgentError
  retryable: boolean
}

export interface NodeCancelledPayload {
  reason: string | null
}

export interface PlanUpdatedPayload {
  plan: PlanDocument
}

export interface ToolCallRequestedPayload {
  tool_call: ToolCall
}

export interface ToolCallCompletedPayload {
  result: ToolResult
}

export interface ReviewCompletedPayload {
  report: ReviewReport
}

export interface ArtifactPublishedPayload {
  artifact: Artifact
  revision: ArtifactRevision
}

export interface ArtifactUpdatedPayload {
  artifact: Artifact
  revision: ArtifactRevision
  change: 'revision_added' | 'review_updated' | 'status_changed'
}

export interface CheckpointCreatedPayload {
  snapshot: StateSnapshot
}

export interface NodeCreatedEvent extends TopologyEventBase {
  kind: 'node.created'
  payload: NodeCreatedPayload
}

export interface NodeUpdatedEvent extends TopologyEventBase {
  kind: 'node.updated'
  payload: NodeUpdatedPayload
}

export interface NodeMessageEvent extends TopologyEventBase {
  kind: 'node.message'
  payload: NodeMessagePayload
}

export interface NodeOutputDeltaEvent extends TopologyEventBase {
  kind: 'node.output.delta'
  payload: NodeOutputDeltaPayload
}

export interface NodeLogEvent extends TopologyEventBase {
  kind: 'node.log'
  payload: NodeLogPayload
}

export interface NodePausedEvent extends TopologyEventBase {
  kind: 'node.paused'
  status: 'paused'
  payload: NodePausedPayload
}

export interface NodeResumedEvent extends TopologyEventBase {
  kind: 'node.resumed'
  status: 'running'
  payload: NodeResumedPayload
}

export interface NodeCompletedEvent extends TopologyEventBase {
  kind: 'node.completed'
  status: 'completed'
  payload: NodeCompletedPayload
}

export interface NodeFailedEvent extends TopologyEventBase {
  kind: 'node.failed'
  status: 'failed'
  payload: NodeFailedPayload
}

export interface NodeCancelledEvent extends TopologyEventBase {
  kind: 'node.cancelled'
  status: 'cancelled'
  payload: NodeCancelledPayload
}

export interface PlanUpdatedEvent extends TopologyEventBase {
  kind: 'plan.updated'
  node_type: 'plan'
  payload: PlanUpdatedPayload
}

export interface ToolCallRequestedEvent extends TopologyEventBase {
  kind: 'tool.call.requested'
  node_type: 'tool'
  payload: ToolCallRequestedPayload
}

export interface ToolCallCompletedEvent extends TopologyEventBase {
  kind: 'tool.call.completed'
  node_type: 'tool'
  payload: ToolCallCompletedPayload
}

export interface ReviewCompletedEvent extends TopologyEventBase {
  kind: 'review.completed'
  node_type: 'review'
  payload: ReviewCompletedPayload
}

export interface ArtifactPublishedEvent extends TopologyEventBase {
  kind: 'artifact.published'
  payload: ArtifactPublishedPayload
}

export interface ArtifactUpdatedEvent extends TopologyEventBase {
  kind: 'artifact.updated'
  payload: ArtifactUpdatedPayload
}

export interface CheckpointCreatedEvent extends TopologyEventBase {
  kind: 'checkpoint.created'
  payload: CheckpointCreatedPayload
}

export type TopologyEvent =
  | NodeCreatedEvent
  | NodeUpdatedEvent
  | NodeMessageEvent
  | NodeOutputDeltaEvent
  | NodeLogEvent
  | NodePausedEvent
  | NodeResumedEvent
  | NodeCompletedEvent
  | NodeFailedEvent
  | NodeCancelledEvent
  | PlanUpdatedEvent
  | ToolCallRequestedEvent
  | ToolCallCompletedEvent
  | ReviewCompletedEvent
  | ArtifactPublishedEvent
  | ArtifactUpdatedEvent
  | CheckpointCreatedEvent

export type TopologyEventKind = TopologyEvent['kind']

/* ========================================================================== */
/* 10. 不可变 Step 树与文件系统快照（原语 A）                                  */
/* ========================================================================== */

export type FileChangeKind = 'added' | 'modified' | 'deleted' | 'unchanged'

export interface FileSnapshotEntry {
  path: string
  change: FileChangeKind
  content_hash: string | null
  size_bytes: number | null
  mode: string | null
}

/**
 * 一次可回溯的文件系统状态。
 * Phase 1 使用 Mock 清单；Phase 2 可替换为影子 Git 或内容寻址存储，
 * 但 snapshot_hash 的语义必须保持稳定。
 */
export interface StateSnapshot {
  snapshot_hash: SnapshotHash
  task_id: TaskId
  step_id: StepId
  branch_id: BranchId
  created_at: IsoTimestamp
  workspace_root: string
  strategy: 'content_hash' | 'shadow_git' | 'mock'
  file_count: number
  total_bytes: number
  files: FileSnapshotEntry[]
  artifact_ids: ArtifactId[]
  note: string | null
}

export type StepMessageRole = 'system' | 'user' | 'assistant' | 'tool'

export type StepMessageContent =
  | { type: 'text'; text: string }
  | { type: 'image'; mime_type: string; uri: string; alt: string | null }
  | { type: 'context_ref'; context_id: ContextId; label: string }
  | { type: 'tool_call'; tool_call_id: string; tool_name: string; arguments: JsonObject }
  | {
      type: 'tool_result'
      tool_call_id: string
      ok: boolean
      output: JsonValue | null
      error: AgentError | null
    }
  | {
      type: 'artifact_ref'
      artifact_id: ArtifactId
      revision_id: ArtifactRevisionId | null
    }

export interface StepMessage {
  message_id: string
  role: StepMessageRole
  content: StepMessageContent[]
  created_at: IsoTimestamp
  model: ModelBadge | null
  usage: TokenUsage | null
}

/** 架构铁律定义的不可变步骤节点。 */
export interface StepNode {
  step_id: StepId
  task_id: TaskId
  parent_step_id: StepId | null
  branch_id: BranchId
  /** 本分支从哪个历史 step 派生；根分支为 null。 */
  fork_from_step_id: StepId | null
  topology_node_id: NodeId | null
  kind: StepKind
  title: string
  status: StepStatus
  /** pending/running 阶段可以为 null；完成时必须写入快照哈希。 */
  state_snapshot_hash: SnapshotHash | null
  messages: StepMessage[]
  context: ContextPayload[]
  model: ModelBadge | null
  error: AgentError | null
  metrics: StepMetrics | null
  created_at: IsoTimestamp
  updated_at: IsoTimestamp
  started_at: IsoTimestamp | null
  completed_at: IsoTimestamp | null
  child_step_ids: StepId[]
}

export type BranchStatus = 'active' | 'idle' | 'archived' | 'failed'

export interface StepBranch {
  branch_id: BranchId
  task_id: TaskId
  name: string
  parent_branch_id: BranchId | null
  forked_from_step_id: StepId | null
  /** 并行分支共享同一个 parallel_group_id。 */
  parallel_group_id: string | null
  head_step_id: StepId
  status: BranchStatus
  created_reason: 'root' | 'retry' | 'branch' | 'parallel' | 'arena'
  note: string | null
  created_at: IsoTimestamp
}

export interface StepTree {
  task_id: TaskId
  root_step_id: StepId
  steps: Record<StepId, StepNode>
  branches: Record<BranchId, StepBranch>
  active_branch_id: BranchId
  active_step_id: StepId
  active_step_ids_by_branch: Record<BranchId, StepId>
  updated_at: IsoTimestamp
}

/** 点击历史 Step 进行“时间机器”预览时的完整只读状态。 */
export interface StepStatePreview {
  task_id: TaskId
  step_id: StepId
  branch_id: BranchId
  step: StepNode
  snapshot: StateSnapshot | null
  topology: TopologySnapshot
  artifacts: Artifact[]
  pending_approval: PendingPermission | null
  is_historical: boolean
  can_fork: boolean
}

export type ForkMode = 'retry' | 'branch' | 'parallel'

export interface ForkStepParams {
  task_id: TaskId
  from_step_id: StepId
  mode: ForkMode
  branch_name: string | null
  /** mode=parallel 时生效，建议 2-8。 */
  parallel_branch_count: number | null
  override_prompt: string | null
  override_context: ContextPayload[] | null
  override_model_route_id: string | null
  note: string | null
}

export interface ForkStepResult {
  task_id: TaskId
  source_step_id: StepId
  branches: StepBranch[]
  new_step_ids: StepId[]
  active_branch_id: BranchId
  active_step_id: StepId
}

export interface ResumeNodeParams {
  task_id: TaskId
  node_id: NodeId
  pause_id: PauseId
  action: NodeResumeAction
}

export interface ResumeNodeResult {
  accepted: boolean
  node: TopologyNode
  queued_step_id: StepId | null
}

export interface SetBreakpointParams {
  task_id: TaskId
  target: BreakpointTarget
  enabled: boolean
  note: string | null
}

/* ========================================================================== */
/* 11. 任务、会话与运行时                                                      */
/* ========================================================================== */

export type TaskStatus =
  | 'queued'
  | 'planning'
  | 'running'
  | 'paused'
  | 'waiting_approval'
  | 'completed'
  | 'failed'
  | 'cancelled'

export interface TaskBadges {
  pending_approvals: number
  open_review_comments: number
  running_nodes: number
  failed_nodes: number
  artifact_count: number
}

/** Task 即用户视角下的“任务/会话”，左侧多任务列表的列表项。 */
export interface TaskSummary {
  task_id: TaskId
  title: string
  status: TaskStatus
  workspace_root: string
  permission_policy: PermissionPolicy
  created_at: IsoTimestamp
  updated_at: IsoTimestamp
  active_branch_id: BranchId
  active_step_id: StepId
  branch_count: number
  active_model: ModelBadge | null
  engine: CoreEngineKind
  badges: TaskBadges
}

export interface TaskDetail {
  task: TaskSummary
  step_tree: StepTree
  topology: TopologySnapshot
  artifacts: Artifact[]
  pending_permissions: PendingPermission[]
  breakpoints: BreakpointConfig[]
  model_router_revision: number
}

export type MockApprovalMode = 'ask_all_writes' | 'ask_first_write' | 'never_ask'

/** Phase 1 MockEngine 的可调参数，供 UI 调试面板与自动化演示使用。 */
export interface MockEngineOptions {
  seed: number | null
  step_delay_ms: number
  approval_mode: MockApprovalMode
  failure_rate: number
  parallel_branch_count: number
}

export interface CreateTaskParams {
  title: string | null
  prompt: string
  workspace_root: string
  context: ContextPayload[] | null
  permission_policy: PermissionPolicy | null
  mock: Partial<MockEngineOptions> | null
  auto_start: boolean
}

export interface ListTasksParams {
  workspace_root: string | null
  status: TaskStatus[] | null
  limit: number | null
  cursor: string | null
}

export interface ListTasksResult {
  tasks: TaskSummary[]
  next_cursor: string | null
}

export interface InjectContextResult {
  task_id: TaskId
  step_id: StepId
  created_step: boolean
  injected_context_ids: ContextId[]
}

export interface TaskEventsReplayResult {
  events: TopologyEvent[]
  latest_sequence: number
  truncated: boolean
}

/**
 * 跨任务事件补发。前端刷新或 Core 重启后，用上次收到的 event_id 作为锚点增量拉取，
 * 无需重新拉取全部任务详情。
 */
export interface EventsReplayParams {
  /** 上次收到的事件 ID；null 表示从头开始。 */
  after_event_id: EventId | null
  /** 只补发某个任务的事件；null 表示全部任务。 */
  task_id: TaskId | null
  limit: number | null
}

export interface EventsReplayResult {
  events: TopologyEvent[]
  /** 本批最后一条事件的 ID，下次请求用它作 after_event_id。 */
  latest_event_id: EventId | null
  has_more: boolean
  /** false 表示锚点事件已不可用（被裁剪或不存在），客户端应整页刷新。 */
  anchor_found: boolean
}

/* ========================================================================== */
/* 11.1 工作区与文件（供前端文件树 / Diff 审查使用）                            */
/* ========================================================================== */

export interface WorkspaceInfo {
  root: string
  name: string
  exists: boolean
  is_git_repo: boolean
  /** 读取 .git/HEAD 得到的当前分支名；非 git 仓库为 null。 */
  git_branch: string | null
  captured_at: IsoTimestamp
}

export type WorkspaceEntryKind = 'file' | 'directory'

export interface WorkspaceTreeEntry {
  /** 相对工作区根目录的路径，统一使用正斜杠。 */
  path: string
  name: string
  kind: WorkspaceEntryKind
  depth: number
  /** 目录为 null。 */
  size: number | null
  /** 目录为已收录的子项数量；命中忽略规则时不展开。 */
  child_count: number | null
  /** true 表示命中忽略规则（node_modules、.git 等），前端可折叠展示。 */
  ignored: boolean
}

export interface WorkspaceTreeResult {
  root: string
  entries: WorkspaceTreeEntry[]
  truncated: boolean
  /** 实际遍历的目录项数量，便于前端判断是否需要缩小范围。 */
  scanned: number
}

export interface WorkspaceFileResult {
  root: string
  path: string
  size: number
  /** binary 时不返回 content，由前端提示无法预览。 */
  encoding: 'utf8' | 'binary'
  language: string | null
  content: string | null
  truncated: boolean
  modified_at: IsoTimestamp
}

/* ========================================================================== */
/* 11.2 会话线程（对话式界面的读模型）                                          */
/* ========================================================================== */

/**
 * 线程与任务是一对一关系：`thread_id` 恒等于 `task_id`。
 *
 * 对话只描述“怎么读一个任务”，不引入第二套执行状态：
 * 工具卡、Diff、审批仍然分别来自 `tool.call.*` 事件、`artifact.*` 与
 * `PendingPermission`，线程层不做任何 Mock 补写。
 */
export type ThreadId = TaskId

/** 左侧线程列表的运行状态点。 */
export type ThreadRunState = 'idle' | 'running' | 'waiting_approval' | 'failed'

export interface ThreadSummary {
  thread_id: ThreadId
  task_id: TaskId
  title: string
  workspace_root: string
  status: TaskStatus
  run_state: ThreadRunState
  message_count: number
  last_message_at: IsoTimestamp
  /** 最后一条可见消息的摘要，供列表预览。 */
  preview: string | null
  engine: CoreEngineKind
  model: ModelBadge | null
  /** 真实 Reasoner 的会话 ID，用于多轮续接；null 表示尚未建立会话。 */
  agent_session_id: string | null
  created_at: IsoTimestamp
  updated_at: IsoTimestamp
}

/** 单条工具调用卡：对应 `tool.call.requested/completed` 事件。 */
export interface ThreadToolItem {
  kind: 'tool_call'
  item_id: string
  step_id: StepId
  node_id: NodeId
  tool_call_id: string
  tool_name: string
  tool_kind: ToolKind
  command: string
  status: 'running' | 'completed' | 'failed'
  exit_code: number | null
  output: string | null
  requires_approval: boolean
  /** 该工具调用直接产出的 Diff 行数摘要；无 Diff 时为 null。 */
  diff_stats: DiffStats | null
  created_at: IsoTimestamp
}

/** 行内 Diff / 产物摘要卡，对应 `artifact.*`。 */
export interface ThreadArtifactItem {
  kind: 'artifact'
  item_id: string
  step_id: StepId
  artifact_id: ArtifactId
  title: string
  artifact_kind: ArtifactKind
  review_status: ArtifactReviewStatus
  diff_stats: DiffStats | null
  created_at: IsoTimestamp
}

/** 审批卡，对应 PendingPermission + rpc.resume_node。 */
export interface ThreadApprovalItem {
  kind: 'approval'
  item_id: string
  step_id: StepId
  node_id: NodeId
  approval_id: ApprovalId
  pause_id: PauseId
  action: PermissionAction
  created_at: IsoTimestamp
}

export interface ThreadMessageItem {
  kind: 'message'
  item_id: string
  step_id: StepId
  message_id: string
  role: 'user' | 'assistant'
  text: string
  model: ModelBadge | null
  created_at: IsoTimestamp
}

export type ThreadTimelineItem =
  | ThreadMessageItem
  | ThreadToolItem
  | ThreadArtifactItem
  | ThreadApprovalItem

export interface ThreadDetail {
  thread: ThreadSummary
  items: ThreadTimelineItem[]
  artifacts: Artifact[]
  pending_permissions: PendingPermission[]
}

export interface CreateThreadParams {
  title: string | null
  prompt: string
  workspace_root: string
  permission_policy: PermissionPolicy | null
  context: ContextPayload[] | null
  auto_start: boolean
}

export interface ListThreadsParams {
  workspace_root: string | null
  limit: number | null
}

export interface ListThreadsResult {
  threads: ThreadSummary[]
}

export interface SendThreadParams {
  thread_id: ThreadId
  text: string
  /** 本轮生效的权限策略；null 表示沿用线程当前策略。 */
  permission_policy: PermissionPolicy | null
}

export interface SendThreadResult {
  thread: ThreadSummary
  /** true 表示本轮已排队，后续通过事件流观察进展。 */
  queued: boolean
}

export interface InterruptThreadParams {
  thread_id: ThreadId
  reason: string | null
}

export interface InterruptThreadResult {
  thread: ThreadSummary
  interrupted: boolean
}

/* ========================================================================== */
/* 11.3 Provider 调度器监控（真实 Reasoner 节点池）                            */
/* ========================================================================== */

/** Provider 可承接的任务类型，语义对齐模型路由角色。 */
export type ProviderTaskKind = 'plan' | 'code' | 'review' | 'sub_agent' | 'chat'

/**
 * 节点健康状态：
 * - unknown：刚注册、尚未完成首次探测；
 * - healthy：最近一次探测或调用成功；
 * - degraded：连续失败但未达熔断阈值；
 * - unhealthy：达到阈值，冷却期内不参与调度。
 */
export type ProviderHealthState = 'unknown' | 'healthy' | 'degraded' | 'unhealthy'

export interface ProviderInstanceSnapshot {
  provider_id: string
  display_name: string
  capabilities: ProviderTaskKind[]
  /** 数值越大越优先，仅在同健康度下比较。 */
  priority: number
  weight: number
  max_concurrency: number
  inflight: number
  health: ProviderHealthState
  /** `describe()` 报告的可执行文件/后端是否可用。 */
  reasoner_available: boolean | null
  reasoner_version: string | null
  last_probe_at: IsoTimestamp | null
  last_error: AgentError | null
  consecutive_failures: number
  attempts: number
  successes: number
  failures: number
  failovers: number
  cancelled: number
  timeouts: number
  last_latency_ms: number | null
  avg_latency_ms: number
  p95_latency_ms: number
}

export interface ProviderSchedulerMetrics {
  /** 当前排队等待节点的任务数。 */
  queued: number
  /** 当前正在执行的尝试数（含重试）。 */
  running: number
  completed: number
  failed: number
  retried: number
  failed_over: number
  cancelled: number
  timed_out: number
  avg_wait_ms: number
  p95_wait_ms: number
  avg_run_ms: number
  p95_run_ms: number
}

export interface ProviderHealthCheckInfo {
  enabled: boolean
  interval_ms: number
  last_run_at: IsoTimestamp | null
}

/** `provider.list` 与 `provider.changed` 的统一载荷。 */
export interface ProviderSchedulerSnapshot {
  generated_at: IsoTimestamp
  providers: ProviderInstanceSnapshot[]
  metrics: ProviderSchedulerMetrics
  health_check: ProviderHealthCheckInfo
}

/* ========================================================================== */
/* 12. Core 握手、鉴权与运行时状态                                             */
/* ========================================================================== */

export interface AuthAuthenticateParams {
  /** Electron Main 注入的本地 Bearer Token；renderer 永远不接触该值。 */
  token: string
}

export interface AuthSessionInfo {
  authenticated: boolean
  session_id: string | null
  expires_at: IsoTimestamp | null
}

export interface AuthAuthenticateResult extends AuthSessionInfo {
  authenticated: true
}

export type CoreEngineKind = 'mock' | 'real'

export interface CoreCapabilities {
  snapshots: boolean
  forks: boolean
  parallel_branches: boolean
  breakpoints: boolean
  permission_gate: boolean
  artifacts: boolean
  review_comments: boolean
  model_router: boolean
  arena: boolean
  streaming: boolean
  plugins: boolean
  /** 0.2.0 新增：thread.* 会话线程读模型是否可用。 */
  threads: boolean
  /** 0.3.0 新增：provider.* 调度器监控是否可用。 */
  provider_scheduler: boolean
  /** 0.4.0 新增：MCP stdio Server 接入是否可用。 */
  mcp?: boolean
}

export interface CoreHandshake {
  protocol_version: string
  core_version: string
  engine: CoreEngineKind
  started_at: IsoTimestamp
  workspace_root: string
  capabilities: CoreCapabilities
}

export type RuntimeState = 'starting' | 'ready' | 'busy' | 'degraded' | 'shutting_down'

export interface RuntimeStatus {
  state: RuntimeState
  engine: CoreEngineKind
  protocol_version: string
  core_version: string
  uptime_ms: number
  active_task_ids: TaskId[]
  queued_tasks: number
  last_error: AgentError | null
}

export interface RuntimeLogEntry {
  log_id: string
  level: 'debug' | 'info' | 'warn' | 'error'
  scope: string | null
  message: string
  timestamp: IsoTimestamp
  data: JsonValue | null
}

export interface PingResult {
  pong: true
  now: IsoTimestamp
  protocol_version: string
  core_version: string
  engine: CoreEngineKind
}

/* ========================================================================== */
/* 13. 插件系统（dsh 兼容）                                                    */
/* ========================================================================== */

export type PluginId = string

/**
 * 插件来源。
 * - `dsh_package`：来自 dsh 包（package.json 的 `dsh` 清单）的宿主插件；
 * - `dsh_patch_row`：由 `cordis.patch.yml` 组合层插入的行；
 * - `local_module`：本地模块路径；
 * - `inline_generated`：运行时生成并注入的代码。
 */
export type PluginOrigin =
  | 'dsh_package'
  | 'dsh_patch_row'
  | 'local_module'
  | 'inline_generated'

/** 与 dsh PluginInfo 语义对齐的生命周期状态。 */
export type PluginLifecycleState =
  | 'registered'
  | 'loading'
  | 'active'
  | 'waiting_dependencies'
  | 'failed'
  | 'disabled'
  | 'unloading'

/** 隔离级别：进程内共享服务图 / 带预算与错误边界的受控隔离。 */
export type PluginIsolationLevel = 'in_process' | 'guarded'

export interface PluginDependencyRef {
  service: string
  satisfied: boolean
}

export interface PluginConfigField {
  key: string
  type: 'string' | 'number' | 'boolean' | 'object' | 'array' | 'unknown'
  required: boolean
  default: JsonValue | null
  description: string | null
  enum_values: string[] | null
}

/** 解析后的 dsh 包清单，未声明对应字段时为 null / 空数组。 */
export interface PluginManifestInfo {
  package_name: string | null
  version: string | null
  description: string | null
  entry: string
  bundle_patch: string | null
  profile_bundles: string[]
  client_platform: string | null
  client_inject: string[]
  engines_dsh: string | null
  compatible: boolean
}

export interface PluginDiagnostic {
  code: string
  severity: 'info' | 'warning' | 'error'
  message: string
  detail: JsonValue | null
}

export interface PluginMetrics {
  load_ms: number | null
  last_reload_ms: number | null
  reload_count: number
  invocations: number
  failures: number
  effect_count: number
  avg_invocation_ms: number | null
}

export interface PluginParameterDescriptor {
  name: string
  type: 'string' | 'number' | 'boolean' | 'object' | 'array' | 'unknown'
  required: boolean
  description: string | null
  enum_values: string[] | null
  default: JsonValue | null
}

/** 插件对外暴露的增强能力：自然语言触发与跨插件编排的最小单元。 */
export interface PluginCapabilityDescriptor {
  capability_id: string
  plugin_id: PluginId
  name: string
  summary: string
  triggers: string[]
  parameters: PluginParameterDescriptor[]
  tags: string[]
}

export interface PluginDescriptor {
  plugin_id: PluginId
  /** dsh 组合行或模块说明符，作为稳定的模块身份。 */
  module_id: string
  display_name: string
  version: string | null
  state: PluginLifecycleState
  enabled: boolean
  origin: PluginOrigin
  isolation: PluginIsolationLevel
  config: JsonObject
  dependencies: PluginDependencyRef[]
  provides: string[]
  capabilities: PluginCapabilityDescriptor[]
  manifest: PluginManifestInfo | null
  diagnostics: PluginDiagnostic[]
  metrics: PluginMetrics
  loaded_at: IsoTimestamp | null
}

export interface PluginLayerInfo {
  layer_id: string
  source: string
  row_id: string | null
  plugin_module: string
  applied: boolean
}

export interface PluginInvocationRequest {
  text: string
  plugin_id: PluginId | null
  parameters: JsonObject | null
  execute: boolean
}

export interface PluginInvocationMatch {
  plugin_id: PluginId
  capability_id: string
  confidence: number
  matched_terms: string[]
}

export interface PluginAdaptedArgument {
  name: string
  value: JsonValue
  adapted_from: string | null
  confidence: number
}

export interface PluginPlanStep {
  step_id: string
  plugin_id: PluginId
  capability_id: string
  arguments: JsonObject
  depends_on: string[]
  rationale: string
}

export interface PluginPlanStepResult {
  step_id: string
  plugin_id: PluginId
  capability_id: string
  arguments: JsonObject
  status: 'completed' | 'failed' | 'skipped'
  output: JsonValue | null
  error: AgentError | null
  duration_ms: number
}

export interface PluginInvocationResult {
  request_id: string
  intent: string
  confidence: number
  matched: PluginInvocationMatch[]
  adapted_arguments: PluginAdaptedArgument[]
  plan: PluginPlanStep[]
  executed_steps: PluginPlanStepResult[]
  error: AgentError | null
  duration_ms: number
}

export type PluginCodegenKind = 'plugin_skeleton' | 'capability' | 'hook'

export type PluginCodegenProvider = 'mock' | 'codex_cli'

export interface PluginCodegenParams {
  prompt: string
  kind: PluginCodegenKind
  plugin_id: PluginId | null
  inject: string[]
}

export interface PluginCodegenValidation {
  syntax_ok: boolean
  issues: string[]
}

export interface PluginCodegenResult {
  code: string
  kind: PluginCodegenKind
  generated_by: PluginCodegenProvider
  summary: string
  validation: PluginCodegenValidation
}

export interface PluginCompletionParams {
  prefix: string
  plugin_id: PluginId | null
  limit: number
}

export interface PluginCompletionItem {
  label: string
  kind: 'plugin' | 'capability' | 'argument' | 'snippet'
  detail: string
  insert_text: string
  plugin_id: PluginId | null
  capability_id: string | null
}

export interface PluginCompletionResult {
  items: PluginCompletionItem[]
  source: 'registry' | 'codex_cli'
}

export interface PluginRuntimeMetricsSnapshot {
  scheduler: {
    queued: number
    running: number
    completed: number
    failed: number
    avg_wait_ms: number
    avg_run_ms: number
    p95_run_ms: number
  }
  plugins: {
    total: number
    active: number
    waiting: number
    failed: number
    disabled: number
  }
  concurrency_limit: number
  generated_modules: number
}

export interface PluginBenchmarkCase {
  case_id: string
  label: string
  iterations: number
  total_ms: number
  p50_ms: number
  p95_ms: number
  throughput_per_sec: number
}

export interface PluginBenchmarkReport {
  generated_at: IsoTimestamp
  suite: string
  iterations: number
  cases: PluginBenchmarkCase[]
  baseline: { case_id: string; p50_ms: number }[]
  improvements: {
    metric: string
    baseline_value: number
    optimized_value: number
    improvement_pct: number
  }[]
  notes: string[]
}

/* ========================================================================== */
/* 14. JSON-RPC 2.0 方法定义                                                   */
/* ========================================================================== */

export interface RpcMethodMap {
  'auth.authenticate': {
    params: AuthAuthenticateParams
    result: AuthAuthenticateResult
  }
  'auth.status': {
    params: Record<string, never>
    result: AuthSessionInfo
  }
  /** 主动注销当前 stdio 会话；重复调用幂等。 */
  'auth.logout': {
    params: Record<string, never>
    result: AuthSessionInfo
  }

  'runtime.ping': {
    params: Record<string, never>
    result: PingResult
  }
  'runtime.status': {
    params: Record<string, never>
    result: RuntimeStatus
  }
  /** 查询当前 Core 会话的运行时日志（内存环形缓冲，最多 500 条）。 */
  'runtime.logs.list': {
    params: {
      limit: number | null
      level: RuntimeLogEntry['level'] | null
    }
    result: { logs: RuntimeLogEntry[] }
  }
  'runtime.shutdown': {
    params: { force: boolean }
    result: { accepted: true }
  }

  'task.create': {
    params: CreateTaskParams
    result: TaskDetail
  }
  /** 启动一个 auto_start=false 创建、仍处于 queued 的任务。 */
  'task.start': {
    params: { task_id: TaskId }
    result: TaskSummary
  }
  'task.list': {
    params: ListTasksParams
    result: ListTasksResult
  }
  'task.get': {
    params: { task_id: TaskId }
    result: TaskDetail
  }
  'task.rename': {
    params: { task_id: TaskId; title: string }
    result: TaskSummary
  }
  'task.cancel': {
    params: { task_id: TaskId; reason: string | null }
    result: TaskSummary
  }
  /** 暂停执行：当前节点跑完后挂起，直到 task.resume。 */
  'task.pause': {
    params: { task_id: TaskId; reason: string | null }
    result: TaskSummary
  }
  'task.resume': {
    params: { task_id: TaskId }
    result: TaskSummary
  }
  /**
   * 重跑：已结束（completed / failed / cancelled）的任务可重新执行。
   * 指定 from_step_id 时等价于从该节点分叉重跑，走新的 branch。
   */
  'task.retry': {
    params: { task_id: TaskId; from_step_id: StepId | null; prompt: string | null }
    result: TaskSummary
  }
  'task.delete': {
    params: { task_id: TaskId }
    result: { deleted: true }
  }
  'task.injectContext': {
    params: {
      task_id: TaskId
      step_id: StepId | null
      contexts: ContextPayload[]
    }
    result: InjectContextResult
  }
  'task.events.replay': {
    params: { task_id: TaskId; since_sequence: number; limit: number | null }
    result: TaskEventsReplayResult
  }
  /** 跨任务事件补发：刷新 / 重连后按最后收到的 event_id 增量拉取。 */
  'events.replay': {
    params: EventsReplayParams
    result: EventsReplayResult
  }

  /* 会话线程：对话式界面的唯一入口，底层仍是 task + 事件流。 */
  'thread.list': {
    params: ListThreadsParams
    result: ListThreadsResult
  }
  'thread.create': {
    params: CreateThreadParams
    result: ThreadDetail
  }
  'thread.get': {
    params: { thread_id: ThreadId }
    result: ThreadDetail
  }
  /** 追加一条用户消息并启动新一轮执行；上一轮未结束时返回 1009。 */
  'thread.send': {
    params: SendThreadParams
    result: SendThreadResult
  }
  /** 中断当前轮次：终止真实子进程并取消未完成节点。 */
  'thread.interrupt': {
    params: InterruptThreadParams
    result: InterruptThreadResult
  }

  /** 读取 Provider 节点池的健康状态、负载与调度指标。 */
  'provider.list': {
    params: Record<string, never>
    result: ProviderSchedulerSnapshot
  }

  'workspace.info': {
    params: Record<string, never>
    result: WorkspaceInfo
  }
  'workspace.tree': {
    params: {
      path: string | null
      depth: number | null
      limit: number | null
      include_files: boolean
    }
    result: WorkspaceTreeResult
  }
  'workspace.readFile': {
    params: { path: string; max_bytes: number | null }
    result: WorkspaceFileResult
  }

  'step.tree.get': {
    params: { task_id: TaskId }
    result: StepTree
  }
  'step.state.get': {
    params: { task_id: TaskId; step_id: StepId }
    result: StepStatePreview
  }
  'step.fork': {
    params: ForkStepParams
    result: ForkStepResult
  }
  /** 架构铁律中约定的 rpc.resume_node：批准 / 拒绝 / 修改参数后继续。 */
  'rpc.resume_node': {
    params: ResumeNodeParams
    result: ResumeNodeResult
  }

  'breakpoint.set': {
    params: SetBreakpointParams
    result: { breakpoint: BreakpointConfig | null }
  }
  'breakpoint.list': {
    params: { task_id: TaskId }
    result: { breakpoints: BreakpointConfig[] }
  }

  'permission.config.get': {
    params: { task_id: TaskId | null }
    result: PermissionConfig
  }
  'permission.config.update': {
    params: { task_id: TaskId | null; config: PermissionConfig }
    result: PermissionConfig
  }
  'permission.pending.list': {
    params: { task_id: TaskId | null }
    result: { pending: PendingPermission[]; history: ApprovalRecord[] }
  }

  /** 在文件详情页发起一条文件级审批单，可关联 Artifact Revision。 */
  'approval.file.request': {
    params: {
      task_id: TaskId
      file_path: string
      artifact_id: ArtifactId | null
      revision_id: ArtifactRevisionId | null
      action_type: PermissionActionType | null
      risk: PermissionRisk | null
      reason: string
    }
    result: FileApprovalRecord
  }
  'approval.file.list': {
    params: {
      task_id: TaskId | null
      file_path: string | null
      status: FileApprovalStatus | null
      limit: number | null
    }
    result: { approvals: FileApprovalRecord[] }
  }
  'approval.file.decide': {
    params: {
      approval_id: ApprovalId
      decision: 'approve' | 'reject'
      note: string | null
    }
    result: FileApprovalRecord
  }

  'artifact.list': {
    params: {
      task_id: TaskId
      branch_id: BranchId | null
      step_id: StepId | null
    }
    result: { artifacts: Artifact[] }
  }
  'artifact.get': {
    params: { artifact_id: ArtifactId; revision_id: ArtifactRevisionId | null }
    result: {
      artifact: Artifact
      revision: ArtifactRevision
      comments: ReviewComment[]
    }
  }
  'artifact.comment.create': {
    params: {
      artifact_id: ArtifactId
      revision_id: ArtifactRevisionId
      anchor: ReviewAnchor
      body: string
      severity: ReviewCommentSeverity
    }
    result: ReviewComment
  }
  'artifact.comment.reply': {
    params: { comment_id: CommentId; body: string }
    result: ReviewComment
  }
  'artifact.comment.update': {
    params: {
      comment_id: CommentId
      body?: string
      status?: ReviewCommentStatus
      severity?: ReviewCommentSeverity
    }
    result: ReviewComment
  }
  'artifact.comment.delete': {
    params: { comment_id: CommentId }
    result: { deleted: true }
  }
  'artifact.review.submit': {
    params: {
      task_id: TaskId
      artifact_id: ArtifactId
      revision_id: ArtifactRevisionId
      comment_ids: CommentId[] | null
      instruction: string | null
      intent: ArtifactRevisionIntent
    }
    result: {
      submission: ArtifactReviewSubmission
      queued_step_id: StepId
      queued_node_id: NodeId
    }
  }
  'artifact.review.decide': {
    params: {
      artifact_id: ArtifactId
      revision_id: ArtifactRevisionId
      decision: 'approve' | 'reject'
      note: string | null
    }
    result: { artifact: Artifact; revision: ArtifactRevision }
  }

  'model.config.get': {
    params: Record<string, never>
    result: ModelRouterConfig
  }
  'model.config.update': {
    params: { config: ModelRouterConfig; expected_revision: number | null }
    result: ModelRouterConfig
  }
  /** 查询 Mock 引擎产生的模型调用记录，可按任务过滤。 */
  'model.invocations.list': {
    params: { task_id: TaskId | null; limit: number | null }
    result: { invocations: ModelInvocationRecord[] }
  }
  /** 按任务/模型/供应商/路由/日期聚合 token 用量与费用。 */
  'model.usage.summary': {
    params: {
      task_id: TaskId | null
      group_by: ModelUsageGroupBy
      from: IsoTimestamp | null
      to: IsoTimestamp | null
      limit: number | null
    }
    result: ModelUsageSummary
  }
  /** 对指定 Provider 发起一次最小请求，验证 Key、端点与模型是否可用。 */
  'model.testConnection': {
    params: {
      provider_id: string
      model_id: string | null
      /** 传 null 时使用 Core 内存里已持有的密钥（先 set 再 test）。 */
      api_key: string | null
      timeout_ms: number | null
    }
    result: ModelConnectionTestResult
  }
  /** 把 API Key 交给 Core 内存持有；Core 不落盘，持久化由 Electron 钥匙串负责。 */
  'model.apiKey.set': {
    params: { provider_id: string; api_key: string }
    result: ModelApiKeyStatus
  }
  'model.apiKey.delete': {
    params: { provider_id: string }
    result: { deleted: boolean }
  }
  /** 查询密钥是否已配置；只返回掩码，永不回传明文。 */
  'model.apiKey.status': {
    params: { provider_id: string | null }
    result: { keys: ModelApiKeyStatus[]; configured_provider_ids: string[] }
  }

  'plugin.list': {
    params: {
      state: PluginLifecycleState[] | null
      include_disabled: boolean
    }
    result: { plugins: PluginDescriptor[] }
  }
  'plugin.inspect': {
    params: { plugin_id: PluginId }
    result: {
      plugin: PluginDescriptor
      config_fields: PluginConfigField[]
      layers: PluginLayerInfo[]
    }
  }
  'plugin.load': {
    params: {
      module_id: string
      plugin_id: PluginId | null
      config: JsonObject | null
      isolation: PluginIsolationLevel
    }
    result: PluginDescriptor
  }
  /** 加载 dsh 组合包：`package.json` 的 `dsh.bundle.patch` 会展开为组合行。 */
  'plugin.loadBundle': {
    params: { package_dir: string; layer_id: string | null }
    result: { plugins: PluginDescriptor[] }
  }
  'plugin.unload': {
    params: { plugin_id: PluginId }
    result: { unloaded: true }
  }
  'plugin.reload': {
    params: { plugin_id: PluginId; config: JsonObject | null }
    result: PluginDescriptor
  }
  'plugin.enable': {
    params: { plugin_id: PluginId; enabled: boolean }
    result: PluginDescriptor
  }
  'plugin.configure': {
    params: { plugin_id: PluginId; config: JsonObject }
    result: PluginDescriptor
  }
  'plugin.capabilities.list': {
    params: { plugin_id: PluginId | null }
    result: { capabilities: PluginCapabilityDescriptor[] }
  }
  /** 自然语言触发单个插件能力；execute=false 时只返回计划。 */
  'plugin.invoke': {
    params: PluginInvocationRequest
    result: PluginInvocationResult
  }
  /** 跨插件智能编排：拆解自然语言目标，生成依赖有序的执行计划。 */
  'plugin.orchestrate': {
    params: { text: string; max_steps: number; execute: boolean }
    result: PluginInvocationResult
  }
  'plugin.codegen': {
    params: PluginCodegenParams
    result: PluginCodegenResult
  }
  'plugin.completion': {
    params: PluginCompletionParams
    result: PluginCompletionResult
  }
  'plugin.metrics': {
    params: Record<string, never>
    result: PluginRuntimeMetricsSnapshot
  }
  'plugin.benchmark': {
    params: { iterations: number; plugin_count: number }
    result: PluginBenchmarkReport
  }

  /** MCP：读取注册表快照（含连接状态、工具清单、诊断尾部）。 */
  'mcp.server.list': {
    params: Record<string, never>
    result: McpServerListResult
  }
  /** MCP：新增或整体覆盖一个 Server 配置（不会自动连接）。 */
  'mcp.server.upsert': {
    params: { config: McpServerConfig }
    result: McpServerSnapshot
  }
  'mcp.server.remove': {
    params: { server_id: McpServerId }
    result: { removed: boolean }
  }
  /** MCP：建立 stdio 连接并完成 initialize + tools/list 握手。 */
  'mcp.server.connect': {
    params: { server_id: McpServerId }
    result: McpServerSnapshot
  }
  'mcp.server.disconnect': {
    params: { server_id: McpServerId }
    result: McpServerSnapshot
  }
  'mcp.tool.list': {
    params: { server_id: McpServerId }
    result: { server_id: McpServerId; tools: McpToolDescriptor[] }
  }
  /** MCP：真实发起 tools/call，并落一条审计记录。 */
  'mcp.tool.call': {
    params: McpToolCallRequest
    result: McpCallRecord
  }
  'mcp.calls.list': {
    params: { server_id: McpServerId | null; limit: number }
    result: { calls: McpCallRecord[] }
  }

  /** Arena：读取可用参赛路由与就绪状态。 */
  'arena.status': {
    params: Record<string, never>
    result: ArenaStatus
  }
  /** Arena：同一 prompt 并行跑多条路由，按评测令官选出胜出者。 */
  'arena.run': {
    params: ArenaRunRequest
    result: ArenaRunResult
  }
  'arena.runs.list': {
    params: { limit: number }
    result: { runs: ArenaRunResult[] }
  }
}

export type RpcMethod = keyof RpcMethodMap
export type RpcParams<M extends RpcMethod> = RpcMethodMap[M]['params']
export type RpcResultOf<M extends RpcMethod> = RpcMethodMap[M]['result']
export type RpcResult = RpcMethodMap[RpcMethod]['result']

/** Core -> UI 的通知方法。通知没有 id，不期待响应。 */
export interface NotificationMethodMap {
  'core.ready': CoreHandshake
  'event.topology': TopologyEvent
  'event.topology.batch': { events: TopologyEvent[]; latest_sequence: number }
  'task.changed': TaskSummary
  'runtime.status.changed': RuntimeStatus
  'runtime.log': RuntimeLogEntry
  'plugin.changed': PluginDescriptor
  /** 注册表或健康状态变化时推送完整快照，避免前端自行拼接增量。 */
  'provider.changed': ProviderSchedulerSnapshot
}

export type NotificationMethod = keyof NotificationMethodMap

export interface RpcErrorData {
  reason: string | null
  task_id: TaskId | null
  step_id: StepId | null
  node_id: NodeId | null
  detail: JsonValue | null
}

export interface RpcErrorObject {
  code: number
  message: string
  data?: RpcErrorData
}

export const RPC_ERROR_CODES = {
  parseError: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internalError: -32603,

  taskNotFound: 1001,
  stepNotFound: 1002,
  nodeNotFound: 1003,
  artifactNotFound: 1004,
  revisionNotFound: 1005,
  commentNotFound: 1006,
  approvalNotFound: 1007,
  pauseNotFound: 1008,
  invalidState: 1009,
  forkNotAllowed: 1010,
  revisionConflict: 1011,
  coreNotReady: 1012,
  unauthorized: 1013,
  engineError: 2001,

  pluginNotFound: 3001,
  pluginLoadFailed: 3002,
  pluginIncompatible: 3003,
  pluginInvocationFailed: 3004,
  pluginConflict: 3005,

  mcpServerNotFound: 4001,
  mcpServerUnavailable: 4002,
  mcpHandshakeFailed: 4003,
  mcpToolCallFailed: 4004,

  arenaDisabled: 5001,
  arenaRunFailed: 5002,
  arenaNoContestant: 5003
} as const

export type RpcErrorCode = (typeof RPC_ERROR_CODES)[keyof typeof RPC_ERROR_CODES]

export type JsonRpcId = string | number

export type RpcRequestOf<M extends RpcMethod> = {
  jsonrpc: '2.0'
  id: JsonRpcId
  method: M
  params: RpcMethodMap[M]['params']
}

export type RpcRequest = {
  [M in RpcMethod]: RpcRequestOf<M>
}[RpcMethod]

export type RpcNotificationOf<M extends NotificationMethod> = {
  jsonrpc: '2.0'
  method: M
  params: NotificationMethodMap[M]
}

export type RpcNotification = {
  [M in NotificationMethod]: RpcNotificationOf<M>
}[NotificationMethod]

export interface JsonRpcSuccess<T = RpcResult> {
  jsonrpc: '2.0'
  id: JsonRpcId
  result: T
}

export interface JsonRpcFailure {
  jsonrpc: '2.0'
  id: JsonRpcId | null
  error: RpcErrorObject
}

export type JsonRpcResponse<T = RpcResult> = JsonRpcSuccess<T> | JsonRpcFailure

export type JsonRpcMessage = RpcRequest | RpcNotification | JsonRpcResponse

/** 便于在 Core/UI 中安全窄化收到的 JSON-RPC 报文。 */
export function isRpcRequest(message: JsonRpcMessage): message is RpcRequest {
  return 'method' in message && 'id' in message
}

export function isRpcNotification(message: JsonRpcMessage): message is RpcNotification {
  return 'method' in message && !('id' in message)
}

export function isRpcFailure(message: JsonRpcMessage): message is JsonRpcFailure {
  return 'error' in message
}

/** 方法名常量，避免 Core/UI 两侧手写字符串产生拼写漂移。 */
export const RPC_METHODS = {
  authAuthenticate: 'auth.authenticate',
  authStatus: 'auth.status',
  authLogout: 'auth.logout',

  runtimePing: 'runtime.ping',
  runtimeStatus: 'runtime.status',
  runtimeLogsList: 'runtime.logs.list',
  runtimeShutdown: 'runtime.shutdown',

  taskCreate: 'task.create',
  taskStart: 'task.start',
  taskList: 'task.list',
  taskGet: 'task.get',
  taskRename: 'task.rename',
  taskCancel: 'task.cancel',
  taskPause: 'task.pause',
  taskResume: 'task.resume',
  taskRetry: 'task.retry',
  taskDelete: 'task.delete',
  taskInjectContext: 'task.injectContext',
  taskEventsReplay: 'task.events.replay',
  eventsReplay: 'events.replay',

  threadList: 'thread.list',
  threadCreate: 'thread.create',
  threadGet: 'thread.get',
  threadSend: 'thread.send',
  threadInterrupt: 'thread.interrupt',

  providerList: 'provider.list',

  workspaceInfo: 'workspace.info',
  workspaceTree: 'workspace.tree',
  workspaceReadFile: 'workspace.readFile',

  stepTreeGet: 'step.tree.get',
  stepStateGet: 'step.state.get',
  stepFork: 'step.fork',
  resumeNode: 'rpc.resume_node',

  breakpointSet: 'breakpoint.set',
  breakpointList: 'breakpoint.list',

  permissionConfigGet: 'permission.config.get',
  permissionConfigUpdate: 'permission.config.update',
  permissionPendingList: 'permission.pending.list',
  fileApprovalRequest: 'approval.file.request',
  fileApprovalList: 'approval.file.list',
  fileApprovalDecide: 'approval.file.decide',

  artifactList: 'artifact.list',
  artifactGet: 'artifact.get',
  artifactCommentCreate: 'artifact.comment.create',
  artifactCommentReply: 'artifact.comment.reply',
  artifactCommentUpdate: 'artifact.comment.update',
  artifactCommentDelete: 'artifact.comment.delete',
  artifactReviewSubmit: 'artifact.review.submit',
  artifactReviewDecide: 'artifact.review.decide',

  modelConfigGet: 'model.config.get',
  modelConfigUpdate: 'model.config.update',
  modelInvocationList: 'model.invocations.list',
  modelUsageSummary: 'model.usage.summary',
  modelTestConnection: 'model.testConnection',
  modelApiKeySet: 'model.apiKey.set',
  modelApiKeyDelete: 'model.apiKey.delete',
  modelApiKeyStatus: 'model.apiKey.status',

  mcpServerList: 'mcp.server.list',
  mcpServerUpsert: 'mcp.server.upsert',
  mcpServerRemove: 'mcp.server.remove',
  mcpServerConnect: 'mcp.server.connect',
  mcpServerDisconnect: 'mcp.server.disconnect',
  mcpToolList: 'mcp.tool.list',
  mcpToolCall: 'mcp.tool.call',
  mcpCallsList: 'mcp.calls.list',

  arenaStatus: 'arena.status',
  arenaRun: 'arena.run',
  arenaRunsList: 'arena.runs.list'
} as const satisfies Record<string, RpcMethod>

export const NOTIFICATION_METHODS = {
  coreReady: 'core.ready',
  eventTopology: 'event.topology',
  eventTopologyBatch: 'event.topology.batch',
  taskChanged: 'task.changed',
  runtimeStatusChanged: 'runtime.status.changed',
  runtimeLog: 'runtime.log',
  pluginChanged: 'plugin.changed',
  providerChanged: 'provider.changed'
} as const satisfies Record<string, NotificationMethod>

/* =====================================================================
 * MCP（Model Context Protocol）Server 接入
 *
 * 契约要点：
 * 1. 传输只支持 stdio：Core 以子进程方式拉起 Server，走 JSON-RPC 2.0 换行分帧；
 * 2. 配置持久化在 SQLite；连接、握手、工具发现都是显式动作，不在启动时静默连接；
 * 3. 每次 tools/call 都落一条 McpCallRecord，作为权限审计与 MCP 面板的数据源；
 * 4. 失败分类进 AgentError，避免把「配置错」和「对端崩了」混成一个错误。
 * ===================================================================== */
export type McpServerId = string

export type McpTransportKind = 'stdio'

export interface McpServerConfig {
  server_id: McpServerId
  display_name: string
  transport: McpTransportKind
  /** 可执行文件，例如 `npx`、`node`、`uvx`。 */
  command: string
  args: string[]
  /** 只透传显式声明的环境变量，避免整份 process.env 泄漏给对端。 */
  env: Record<string, string>
  cwd: string | null
  enabled: boolean
  /** 连接成功后是否自动 tools/list，便于面板直接出工具清单。 */
  auto_discover_tools: boolean
  request_timeout_ms: number
}

export type McpServerStatus = 'stopped' | 'starting' | 'ready' | 'error'

export interface McpToolDescriptor {
  name: string
  description: string | null
  /** 原样保留对端返回的 inputSchema，前端只做展示与最小校验。 */
  input_schema: JsonValue | null
}

export interface McpServerInfo {
  name: string
  version: string
}

export interface McpServerStats {
  calls: number
  failures: number
  avg_latency_ms: number | null
  last_call_at: IsoTimestamp | null
}

export interface McpServerSnapshot {
  config: McpServerConfig
  status: McpServerStatus
  /** 握手协商出的协议版本；未连接时为 null。 */
  protocol_version: string | null
  server_info: McpServerInfo | null
  tools: McpToolDescriptor[]
  last_error: AgentError | null
  connected_at: IsoTimestamp | null
  /** 对端 stderr 的尾部，用于排查 npx / uvx 启动失败。 */
  stderr_tail: string[]
  stats: McpServerStats
}

export interface McpServerListResult {
  servers: McpServerSnapshot[]
  generated_at: IsoTimestamp
}

export interface McpToolCallRequest {
  server_id: McpServerId
  tool_name: string
  arguments: JsonObject
  /** 关联任务时，审计记录可回溯到具体任务。 */
  task_id: TaskId | null
  timeout_ms: number | null
}

export interface McpCallRecord {
  call_id: string
  server_id: McpServerId
  tool_name: string
  arguments: JsonObject
  status: 'completed' | 'failed'
  task_id: TaskId | null
  started_at: IsoTimestamp
  completed_at: IsoTimestamp
  latency_ms: number
  /** 结果正文截断到前 800 字符，完整内容不进审计表。 */
  result_preview: string | null
  is_error: boolean
  error: AgentError | null
}

/* =====================================================================
 * Arena：多路由并行对比
 *
 * 契约要点：
 * 1. 同一 prompt 并行打同一批 route，互不共享上下文，避免相互污染；
 * 2. 每条参赛路由独立记录延迟、用量与费用，失败不影响其他选手；
 * 3. judge_route_id 为空时按「无错 → 延迟更低」排序给出候选胜者，不伪造评分。
 * ===================================================================== */
export interface ArenaContestantResult {
  route_id: string
  provider_id: string
  provider_kind: ModelProviderKind
  model_id: string
  status: 'completed' | 'failed'
  text: string
  latency_ms: number
  usage: TokenUsage | null
  cost_usd: number | null
  error: AgentError | null
}

export interface ArenaRunRequest {
  prompt: string
  route_ids: string[]
  judge_route_id: string | null
  max_output_tokens: number | null
  temperature: number | null
  task_id: TaskId | null
}

export interface ArenaRunResult {
  run_id: string
  mode: 'parallel'
  prompt: string
  started_at: IsoTimestamp
  completed_at: IsoTimestamp
  contestants: ArenaContestantResult[]
  winner_route_id: string | null
  /** 胜出依据，例如 `fastest_success` 或 `judge:<route_id>`。 */
  judge_note: string | null
}

export interface ArenaRouteAvailability {
  route_id: string
  display_name: string
  provider_id: string
  provider_kind: ModelProviderKind
  model_id: string
  /** 该路由能否真实发起请求：mock 恒 true；真实 Provider 需要已配置密钥。 */
  ready: boolean
  reason: string | null
}

export interface ArenaStatus {
  enabled: boolean
  ready: boolean
  routes: ArenaRouteAvailability[]
  reason: string | null
}
