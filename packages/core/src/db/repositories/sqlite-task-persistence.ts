import type { StatementSync } from 'node:sqlite'
import type {
  ApprovalRecord,
  Artifact,
  ArtifactRevision,
  ArtifactReviewSubmission,
  BreakpointConfig,
  CoreEngineKind,
  DiffStats,
  FileApprovalRecord,
  FileApprovalStatus,
  ModelBadge,
  ModelInvocationRecord,
  ModelRouterConfig,
  MockEngineOptions,
  PendingPermission,
  PermissionActionType,
  PermissionConfig,
  PermissionPolicy,
  PermissionRisk,
  ReviewComment,
  StateSnapshot,
  StepBranch,
  StepKind,
  StepMessage,
  StepNode,
  StepStatus,
  TaskStatus,
  TaskSummary,
  TopologyEdge,
  TopologyEvent,
  TopologyNode,
  TopologyNodeStatus,
  TopologyNodeType,
  TopologySnapshot,
  ContextPayload,
  StepMetrics,
  AgentError
} from '@agent-demo/protocol'
import type { TaskRecord } from '../../domain/task-record'
import type {
  LoadedCoreState,
  TaskPersistence
} from '../../domain/persistence'
import { DEFAULT_MOCK_OPTIONS } from '../../domain/defaults'
import { AppDatabase } from '../database'

type Row = Record<string, unknown>

const TASK_UPSERT = `
  INSERT INTO tasks (
    task_id, title, status, workspace_root, permission_policy,
    active_branch_id, active_step_id, root_step_id, active_model_json,
    engine, mock_options_json, snapshot_revision, created_at, updated_at,
    agent_session_id
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(task_id) DO UPDATE SET
    title = excluded.title,
    status = excluded.status,
    workspace_root = excluded.workspace_root,
    permission_policy = excluded.permission_policy,
    active_branch_id = excluded.active_branch_id,
    active_step_id = excluded.active_step_id,
    root_step_id = excluded.root_step_id,
    active_model_json = excluded.active_model_json,
    engine = excluded.engine,
    mock_options_json = excluded.mock_options_json,
    snapshot_revision = excluded.snapshot_revision,
    updated_at = excluded.updated_at,
    agent_session_id = excluded.agent_session_id
`

const BRANCH_UPSERT = `
  INSERT INTO task_branches (
    branch_id, task_id, name, parent_branch_id, forked_from_step_id,
    parallel_group_id, head_step_id, status, created_reason, note, created_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(branch_id) DO UPDATE SET
    name = excluded.name,
    parent_branch_id = excluded.parent_branch_id,
    forked_from_step_id = excluded.forked_from_step_id,
    parallel_group_id = excluded.parallel_group_id,
    head_step_id = excluded.head_step_id,
    status = excluded.status,
    created_reason = excluded.created_reason,
    note = excluded.note
`

const STEP_UPSERT = `
  INSERT INTO steps (
    step_id, task_id, parent_step_id, branch_id, fork_from_step_id,
    topology_node_id, kind, title, status, state_snapshot_hash,
    messages_json, context_json, model_json, error_json, metrics_json,
    topology_snapshot_json, step_artifacts_json, created_at, updated_at,
    started_at, completed_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(step_id) DO UPDATE SET
    parent_step_id = excluded.parent_step_id,
    branch_id = excluded.branch_id,
    fork_from_step_id = excluded.fork_from_step_id,
    topology_node_id = excluded.topology_node_id,
    kind = excluded.kind,
    title = excluded.title,
    status = excluded.status,
    state_snapshot_hash = excluded.state_snapshot_hash,
    messages_json = excluded.messages_json,
    context_json = excluded.context_json,
    model_json = excluded.model_json,
    error_json = excluded.error_json,
    metrics_json = excluded.metrics_json,
    topology_snapshot_json = excluded.topology_snapshot_json,
    step_artifacts_json = excluded.step_artifacts_json,
    updated_at = excluded.updated_at,
    started_at = excluded.started_at,
    completed_at = excluded.completed_at
`

const NODE_UPSERT = `
  INSERT INTO topology_nodes (
    node_id, task_id, branch_id, step_id, parent_node_id, node_type, status,
    title, summary, progress_json, pause_json, error_json, artifact_ids_json,
    agent_json, plan_json, tool_call_json, review_json, hook_json, model_json,
    created_at, updated_at, started_at, completed_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(node_id) DO UPDATE SET
    branch_id = excluded.branch_id,
    step_id = excluded.step_id,
    parent_node_id = excluded.parent_node_id,
    node_type = excluded.node_type,
    status = excluded.status,
    title = excluded.title,
    summary = excluded.summary,
    progress_json = excluded.progress_json,
    pause_json = excluded.pause_json,
    error_json = excluded.error_json,
    artifact_ids_json = excluded.artifact_ids_json,
    agent_json = excluded.agent_json,
    plan_json = excluded.plan_json,
    tool_call_json = excluded.tool_call_json,
    review_json = excluded.review_json,
    hook_json = excluded.hook_json,
    model_json = excluded.model_json,
    updated_at = excluded.updated_at,
    started_at = excluded.started_at,
    completed_at = excluded.completed_at
`

const EDGE_UPSERT = `
  INSERT INTO topology_edges (
    edge_id, task_id, from_node_id, to_node_id, kind, label
  ) VALUES (?, ?, ?, ?, ?, ?)
  ON CONFLICT(edge_id) DO UPDATE SET
    from_node_id = excluded.from_node_id,
    to_node_id = excluded.to_node_id,
    kind = excluded.kind,
    label = excluded.label
`

const ARTIFACT_UPSERT = `
  INSERT INTO artifacts (
    artifact_id, task_id, branch_id, step_id, node_id, kind, title,
    file_path, language, origin, review_status, current_revision_id,
    revision_ids_json, tags_json, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(artifact_id) DO UPDATE SET
    branch_id = excluded.branch_id,
    step_id = excluded.step_id,
    node_id = excluded.node_id,
    kind = excluded.kind,
    title = excluded.title,
    file_path = excluded.file_path,
    language = excluded.language,
    origin = excluded.origin,
    review_status = excluded.review_status,
    current_revision_id = excluded.current_revision_id,
    revision_ids_json = excluded.revision_ids_json,
    tags_json = excluded.tags_json,
    updated_at = excluded.updated_at
`

const REVISION_UPSERT = `
  INSERT INTO artifact_revisions (
    revision_id, artifact_id, revision_number, parent_revision_id,
    created_by_step_id, title, summary, body_json, review_json,
    model_json, created_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(revision_id) DO UPDATE SET
    revision_number = excluded.revision_number,
    parent_revision_id = excluded.parent_revision_id,
    created_by_step_id = excluded.created_by_step_id,
    title = excluded.title,
    summary = excluded.summary,
    body_json = excluded.body_json,
    review_json = excluded.review_json,
    model_json = excluded.model_json
`

const COMMENT_UPSERT = `
  INSERT INTO review_comments (
    comment_id, artifact_id, revision_id, anchor_json, body,
    author_json, status, severity, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(comment_id) DO UPDATE SET
    anchor_json = excluded.anchor_json,
    body = excluded.body,
    author_json = excluded.author_json,
    status = excluded.status,
    severity = excluded.severity,
    updated_at = excluded.updated_at
`

const REPLY_UPSERT = `
  INSERT INTO review_replies (
    reply_id, comment_id, body, author_json, created_at
  ) VALUES (?, ?, ?, ?, ?)
  ON CONFLICT(reply_id) DO UPDATE SET
    body = excluded.body,
    author_json = excluded.author_json
`

const SUBMISSION_UPSERT = `
  INSERT INTO artifact_submissions (
    submission_id, task_id, artifact_id, revision_id, intent,
    comment_ids_json, comments_json, instruction, status, created_at,
    resulting_step_id
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(submission_id) DO UPDATE SET
    intent = excluded.intent,
    comment_ids_json = excluded.comment_ids_json,
    comments_json = excluded.comments_json,
    instruction = excluded.instruction,
    status = excluded.status,
    resulting_step_id = excluded.resulting_step_id
`

const PENDING_UPSERT = `
  INSERT INTO pending_permissions (
    approval_id, task_id, step_id, node_id, pause_id, action_json,
    policy, proposed_verdict, reason, preview_json, requested_at, expires_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(approval_id) DO UPDATE SET
    step_id = excluded.step_id,
    node_id = excluded.node_id,
    pause_id = excluded.pause_id,
    action_json = excluded.action_json,
    policy = excluded.policy,
    proposed_verdict = excluded.proposed_verdict,
    reason = excluded.reason,
    preview_json = excluded.preview_json,
    requested_at = excluded.requested_at,
    expires_at = excluded.expires_at
`

const HISTORY_UPSERT = `
  INSERT INTO approval_history (
    approval_id, task_id, step_id, node_id, action_json, policy,
    verdict, decided_by, decided_at, modified_action_json, note
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(approval_id) DO UPDATE SET
    verdict = excluded.verdict,
    decided_by = excluded.decided_by,
    decided_at = excluded.decided_at,
    modified_action_json = excluded.modified_action_json,
    note = excluded.note
`

const BREAKPOINT_UPSERT = `
  INSERT INTO breakpoints (
    breakpoint_id, task_id, enabled, target_json, note, created_at
  ) VALUES (?, ?, ?, ?, ?, ?)
  ON CONFLICT(breakpoint_id) DO UPDATE SET
    enabled = excluded.enabled,
    target_json = excluded.target_json,
    note = excluded.note
`

const EVENT_INSERT = `
  INSERT OR REPLACE INTO topology_events (
    event_id, task_id, sequence, branch_id, step_id, node_id,
    parent_node_id, node_type, status, kind, payload_json, timestamp
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`

const INVOCATION_UPSERT = `
  INSERT INTO model_invocations (
    invocation_id, task_id, step_id, node_id, route_id, provider_id,
    model_id, status, started_at, completed_at, usage_json, error_json
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(invocation_id) DO UPDATE SET
    status = excluded.status,
    completed_at = excluded.completed_at,
    usage_json = excluded.usage_json,
    error_json = excluded.error_json
`

const SNAPSHOT_UPSERT = `
  INSERT OR REPLACE INTO state_snapshots (
    snapshot_hash, task_id, step_id, branch_id, created_at,
    workspace_root, strategy, file_count, total_bytes, files_json,
    artifact_ids_json, note
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`

export interface SqliteTaskPersistenceOptions {
  /** 每个任务保留的拓扑事件上限。 */
  eventRetentionLimit?: number
}

export class SqliteTaskPersistence implements TaskPersistence {
  private readonly db: AppDatabase
  private readonly statements = new Map<string, StatementSync>()
  private readonly eventRetentionLimit: number

  constructor(db: AppDatabase, options: SqliteTaskPersistenceOptions = {}) {
    this.db = db
    this.eventRetentionLimit = options.eventRetentionLimit ?? 10_000
  }

  loadAll(): LoadedCoreState {
    const tasksById = new Map<string, TaskRecord>()
    const taskRows = this.rows('SELECT * FROM tasks ORDER BY created_at ASC')

    for (const row of taskRows) {
      const taskId = str(row.task_id)
      const activeBranchId = str(row.active_branch_id)
      const activeStepId = str(row.active_step_id)
      const updatedAt = str(row.updated_at)

      const task: TaskRecord = {
        summary: {
          task_id: taskId,
          title: str(row.title),
          status: str(row.status) as TaskStatus,
          workspace_root: str(row.workspace_root),
          permission_policy: str(row.permission_policy) as PermissionPolicy,
          created_at: str(row.created_at),
          updated_at: updatedAt,
          active_branch_id: activeBranchId,
          active_step_id: activeStepId,
          branch_count: 0,
          active_model: parseJson<ModelBadge | null>(row.active_model_json, null),
          engine: str(row.engine) as CoreEngineKind,
          badges: emptyBadges()
        },
        agentSessionId:
          typeof row.agent_session_id === 'string' && row.agent_session_id.length > 0
            ? row.agent_session_id
            : null,
        stepTree: {
          task_id: taskId,
          root_step_id: str(row.root_step_id),
          steps: {},
          branches: {},
          active_branch_id: activeBranchId,
          active_step_id: activeStepId,
          active_step_ids_by_branch: {},
          updated_at: updatedAt
        },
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
        snapshots: new Map(),
        stepTopology: new Map(),
        stepArtifacts: new Map(),
        events: [],
        sequence: 0,
        snapshotRevision: num(row.snapshot_revision),
        timers: new Set(),
        cancelled: false,
        paused: false,
        pausedFrom: null,
        activePause: null,
        options: parseJson<MockEngineOptions>(
          row.mock_options_json,
          DEFAULT_MOCK_OPTIONS
        )
      }

      tasksById.set(taskId, task)
    }

    this.loadBranches(tasksById)
    this.loadSteps(tasksById)
    this.loadNodes(tasksById)
    this.loadEdges(tasksById)
    this.loadArtifacts(tasksById)
    this.loadRevisions(tasksById)
    this.loadComments(tasksById)
    this.loadReplies(tasksById)
    this.loadSubmissions(tasksById)
    this.loadModelInvocations(tasksById)
    this.loadPendingPermissions(tasksById)
    this.loadApprovalHistory(tasksById)
    this.loadBreakpoints(tasksById)
    this.loadSnapshots(tasksById)
    this.loadEvents(tasksById)

    for (const task of tasksById.values()) {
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

    const modelRouter = this.loadModelRouterConfig()
    const permission = this.loadPermissionConfig()
    const config =
      modelRouter || permission
        ? { modelRouter, permission }
        : null

    return {
      tasks: [...tasksById.values()],
      config
    }
  }

  saveTask(task: TaskRecord): void {
    this.db.transaction(() => {
      this.stmt(TASK_UPSERT).run(
        task.summary.task_id,
        task.summary.title,
        task.summary.status,
        task.summary.workspace_root,
        task.summary.permission_policy,
        task.summary.active_branch_id,
        task.summary.active_step_id,
        task.stepTree.root_step_id,
        toJsonOrNull(task.summary.active_model),
        task.summary.engine,
        toJson(task.options),
        task.snapshotRevision,
        task.summary.created_at,
        task.summary.updated_at,
        task.agentSessionId
      )

      this.saveBranches(task)
      this.saveSteps(task)
      this.saveNodes(task)
      this.saveEdges(task)
      this.saveArtifacts(task)
      this.saveRevisions(task)
      this.saveComments(task)
      this.saveSubmissions(task)
      this.saveModelInvocations(task)
      this.savePendingPermissions(task)
      this.saveApprovalHistory(task)
      this.saveBreakpoints(task)

      this.pruneMutableChildren(task)
      this.saveNewEvents(task)
      this.saveSnapshots(task)
    })
  }

  readEvents(
    taskId: string,
    sinceSequence: number,
    limit: number | null
  ): TopologyEvent[] {
    const rows =
      limit !== null && limit > 0
        ? (this.db.raw
            .prepare(
              `SELECT * FROM topology_events
               WHERE task_id = ? AND sequence > ?
               ORDER BY sequence ASC LIMIT ?`
            )
            .all(taskId, sinceSequence, limit) as Row[])
        : (this.db.raw
            .prepare(
              `SELECT * FROM topology_events
               WHERE task_id = ? AND sequence > ?
               ORDER BY sequence ASC`
            )
            .all(taskId, sinceSequence) as Row[])

    return rows.map((row) => this.mapEventRow(row))
  }

  readAllEvents(taskId: string | null, limit: number): TopologyEvent[] {
    const safeLimit = limit > 0 ? limit : 500
    const rows = (
      taskId
        ? this.db.raw
            .prepare(
              `SELECT * FROM topology_events
               WHERE task_id = ?
               ORDER BY rowid ASC LIMIT ?`
            )
            .all(taskId, safeLimit)
        : this.db.raw
            .prepare(
              `SELECT * FROM topology_events
               ORDER BY rowid ASC LIMIT ?`
            )
            .all(safeLimit)
    ) as Row[]

    return rows.map((row) => this.mapEventRow(row))
  }

  deleteTask(taskId: string): void {
    this.db.transaction(() => {
      this.stmt('DELETE FROM tasks WHERE task_id = ?').run(taskId)
    })
  }

  saveModelRouterConfig(config: ModelRouterConfig): void {
    this.db.transaction(() => {
      this.stmt(
        `INSERT INTO model_router_config (id, revision, config_json, updated_at)
         VALUES (1, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           revision = excluded.revision,
           config_json = excluded.config_json,
           updated_at = excluded.updated_at`
      ).run(config.revision, toJson(config), new Date().toISOString())
    })
  }

  savePermissionConfig(config: PermissionConfig): void {
    this.db.transaction(() => {
      this.stmt(
        `INSERT INTO permission_config (id, config_json, updated_at)
         VALUES (1, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           config_json = excluded.config_json,
           updated_at = excluded.updated_at`
      ).run(toJson(config), new Date().toISOString())
    })
  }

  loadFileApprovals(): FileApprovalRecord[] {
    const rows = this.rows(
      'SELECT * FROM file_approvals ORDER BY requested_at ASC'
    )
    return rows.map((row) => ({
      approval_id: str(row.approval_id),
      task_id: str(row.task_id),
      file_path: str(row.file_path),
      artifact_id: nullableStr(row.artifact_id),
      revision_id: nullableStr(row.revision_id),
      diff_stats: parseJson<DiffStats | null>(row.diff_stats_json, null),
      action_type: str(row.action_type) as PermissionActionType,
      risk: str(row.risk) as PermissionRisk,
      reason: str(row.reason),
      status: str(row.status) as FileApprovalStatus,
      requested_by: str(row.requested_by) as FileApprovalRecord['requested_by'],
      requested_at: str(row.requested_at),
      decided_at: nullableStr(row.decided_at),
      decided_by: nullableStr(row.decided_by) as FileApprovalRecord['decided_by'],
      decision_note: nullableStr(row.decision_note)
    }))
  }

  saveFileApproval(record: FileApprovalRecord): void {
    this.db.transaction(() => {
      this.stmt(
        `INSERT INTO file_approvals (
           approval_id, task_id, file_path, artifact_id, revision_id,
           diff_stats_json, action_type, risk, reason, status, requested_by,
           requested_at, decided_at, decided_by, decision_note
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(approval_id) DO UPDATE SET
           status = excluded.status,
           decided_at = excluded.decided_at,
           decided_by = excluded.decided_by,
           decision_note = excluded.decision_note`
      ).run(
        record.approval_id,
        record.task_id,
        record.file_path,
        record.artifact_id,
        record.revision_id,
        record.diff_stats ? toJson(record.diff_stats) : null,
        record.action_type,
        record.risk,
        record.reason,
        record.status,
        record.requested_by,
        record.requested_at,
        record.decided_at,
        record.decided_by,
        record.decision_note
      )
    })
  }

  close(): void {
    this.statements.clear()
    this.db.close()
  }

  /**
   * 删除内存聚合中已不存在的子实体，避免每次快照保存都做整表重建。
   */
  private pruneMutableChildren(task: TaskRecord): void {
    const taskId = task.summary.task_id

    this.pruneMissing(
      'review_replies',
      'reply_id',
      'comment_id IN (SELECT comment_id FROM review_comments WHERE artifact_id IN (' +
        'SELECT artifact_id FROM artifacts WHERE task_id = ?))',
      [taskId],
      [...task.comments.values()].flatMap((comment) =>
        comment.replies.map((reply) => reply.reply_id)
      )
    )
    this.pruneMissing(
      'review_comments',
      'comment_id',
      'artifact_id IN (SELECT artifact_id FROM artifacts WHERE task_id = ?)',
      [taskId],
      [...task.comments.keys()]
    )
    this.pruneMissing(
      'artifact_revisions',
      'revision_id',
      'artifact_id IN (SELECT artifact_id FROM artifacts WHERE task_id = ?)',
      [taskId],
      [...task.revisions.keys()]
    )
    this.pruneMissing(
      'artifact_submissions',
      'submission_id',
      'task_id = ?',
      [taskId],
      [...task.submissions.keys()]
    )
    this.pruneMissing(
      'model_invocations',
      'invocation_id',
      'task_id = ?',
      [taskId],
      [...task.modelInvocations.keys()]
    )
    this.pruneMissing(
      'artifacts',
      'artifact_id',
      'task_id = ?',
      [taskId],
      [...task.artifacts.keys()]
    )
    this.pruneMissing(
      'task_branches',
      'branch_id',
      'task_id = ?',
      [taskId],
      Object.keys(task.stepTree.branches)
    )
    this.pruneMissing(
      'steps',
      'step_id',
      'task_id = ?',
      [taskId],
      Object.keys(task.stepTree.steps)
    )
    this.pruneMissing(
      'topology_nodes',
      'node_id',
      'task_id = ?',
      [taskId],
      [...task.nodes.keys()]
    )
    this.pruneMissing(
      'topology_edges',
      'edge_id',
      'task_id = ?',
      [taskId],
      task.edges.map((edge) => edge.edge_id)
    )
    this.pruneMissing(
      'pending_permissions',
      'approval_id',
      'task_id = ?',
      [taskId],
      [...task.pendingPermissions.keys()]
    )
    this.pruneMissing(
      'approval_history',
      'approval_id',
      'task_id = ?',
      [taskId],
      task.approvalHistory.map((record) => record.approval_id)
    )
    this.pruneMissing(
      'breakpoints',
      'breakpoint_id',
      'task_id = ?',
      [taskId],
      [...task.breakpoints.keys()]
    )
  }

  private pruneMissing(
    table: string,
    idColumn: string,
    scope: string,
    scopeParams: string[],
    keepIds: string[]
  ): void {
    if (keepIds.length === 0) {
      this.stmt(`DELETE FROM ${table} WHERE ${scope}`).run(...scopeParams)
      return
    }

    const placeholders = keepIds.map(() => '?').join(', ')
    this.stmt(
      `DELETE FROM ${table} WHERE ${scope} AND ${idColumn} NOT IN (${placeholders})`
    ).run(...scopeParams, ...keepIds)
  }

  private saveBranches(task: TaskRecord): void {
    for (const branch of Object.values(task.stepTree.branches)) {
      this.stmt(BRANCH_UPSERT).run(
        branch.branch_id,
        branch.task_id,
        branch.name,
        branch.parent_branch_id,
        branch.forked_from_step_id,
        branch.parallel_group_id,
        branch.head_step_id,
        branch.status,
        branch.created_reason,
        branch.note,
        branch.created_at
      )
    }
  }

  private saveSteps(task: TaskRecord): void {
    for (const step of Object.values(task.stepTree.steps)) {
      this.stmt(STEP_UPSERT).run(
        step.step_id,
        step.task_id,
        step.parent_step_id,
        step.branch_id,
        step.fork_from_step_id,
        step.topology_node_id,
        step.kind,
        step.title,
        step.status,
        step.state_snapshot_hash,
        toJson(step.messages),
        toJson(step.context),
        toJsonOrNull(step.model),
        toJsonOrNull(step.error),
        toJsonOrNull(step.metrics),
        toJsonOrNull(task.stepTopology.get(step.step_id) ?? null),
        toJsonOrNull(task.stepArtifacts.get(step.step_id) ?? null),
        step.created_at,
        step.updated_at,
        step.started_at,
        step.completed_at
      )
    }
  }

  private saveNodes(task: TaskRecord): void {
    for (const node of task.nodes.values()) {
      this.stmt(NODE_UPSERT).run(
        node.node_id,
        node.task_id,
        node.branch_id,
        node.step_id,
        node.parent_node_id,
        node.node_type,
        node.status,
        node.title,
        node.summary,
        toJsonOrNull(node.progress),
        toJsonOrNull(node.pause),
        toJsonOrNull(node.error),
        toJson(node.artifact_ids),
        toJsonOrNull(node.agent),
        toJsonOrNull(node.plan),
        toJsonOrNull(node.tool_call),
        toJsonOrNull(node.review),
        toJsonOrNull(node.hook),
        toJsonOrNull(node.model),
        node.created_at,
        node.updated_at,
        node.started_at,
        node.completed_at
      )
    }
  }

  private saveEdges(task: TaskRecord): void {
    for (const edge of task.edges) {
      this.stmt(EDGE_UPSERT).run(
        edge.edge_id,
        task.summary.task_id,
        edge.from_node_id,
        edge.to_node_id,
        edge.kind,
        edge.label
      )
    }
  }

  private saveArtifacts(task: TaskRecord): void {
    for (const artifact of task.artifacts.values()) {
      this.stmt(ARTIFACT_UPSERT).run(
        artifact.artifact_id,
        artifact.task_id,
        artifact.branch_id,
        artifact.step_id,
        artifact.node_id,
        artifact.kind,
        artifact.title,
        artifact.file_path,
        artifact.language,
        artifact.origin,
        artifact.review_status,
        artifact.current_revision_id,
        toJson(artifact.revision_ids),
        toJson(artifact.tags),
        artifact.created_at,
        artifact.updated_at
      )
    }
  }

  private saveRevisions(task: TaskRecord): void {
    for (const revision of task.revisions.values()) {
      this.stmt(REVISION_UPSERT).run(
        revision.revision_id,
        revision.artifact_id,
        revision.revision_number,
        revision.parent_revision_id,
        revision.created_by_step_id,
        revision.title,
        revision.summary,
        toJson(revision.body),
        toJson(revision.review),
        toJsonOrNull(revision.model),
        revision.created_at
      )
    }
  }

  private saveComments(task: TaskRecord): void {
    for (const comment of task.comments.values()) {
      this.stmt(COMMENT_UPSERT).run(
        comment.comment_id,
        comment.artifact_id,
        comment.revision_id,
        toJson(comment.anchor),
        comment.body,
        toJson(comment.author),
        comment.status,
        comment.severity,
        comment.created_at,
        comment.updated_at
      )

      for (const reply of comment.replies) {
        this.stmt(REPLY_UPSERT).run(
          reply.reply_id,
          comment.comment_id,
          reply.body,
          toJson(reply.author),
          reply.created_at
        )
      }
    }
  }

  private saveSubmissions(task: TaskRecord): void {
    for (const submission of task.submissions.values()) {
      this.stmt(SUBMISSION_UPSERT).run(
        submission.submission_id,
        submission.task_id,
        submission.artifact_id,
        submission.revision_id,
        submission.intent,
        toJson(submission.comment_ids),
        toJson(submission.comments),
        submission.instruction,
        submission.status,
        submission.created_at,
        submission.resulting_step_id
      )
    }
  }

  private saveModelInvocations(task: TaskRecord): void {
    for (const invocation of task.modelInvocations.values()) {
      this.stmt(INVOCATION_UPSERT).run(
        invocation.invocation_id,
        invocation.task_id,
        invocation.step_id,
        invocation.node_id,
        invocation.route_id,
        invocation.provider_id,
        invocation.model_id,
        invocation.status,
        invocation.started_at,
        invocation.completed_at,
        toJsonOrNull(invocation.usage),
        toJsonOrNull(invocation.error)
      )
    }
  }

  private savePendingPermissions(task: TaskRecord): void {
    for (const permission of task.pendingPermissions.values()) {
      this.stmt(PENDING_UPSERT).run(
        permission.approval_id,
        permission.task_id,
        permission.step_id,
        permission.node_id,
        permission.pause_id,
        toJson(permission.action),
        permission.policy,
        permission.proposed_verdict,
        permission.reason,
        toJsonOrNull(permission.preview),
        permission.requested_at,
        permission.expires_at
      )
    }
  }

  private saveApprovalHistory(task: TaskRecord): void {
    for (const record of task.approvalHistory) {
      this.stmt(HISTORY_UPSERT).run(
        record.approval_id,
        record.task_id,
        record.step_id,
        record.node_id,
        toJson(record.action),
        record.policy,
        record.verdict,
        record.decided_by,
        record.decided_at,
        toJsonOrNull(record.modified_action),
        record.note
      )
    }
  }

  private saveBreakpoints(task: TaskRecord): void {
    for (const breakpoint of task.breakpoints.values()) {
      this.stmt(BREAKPOINT_UPSERT).run(
        breakpoint.breakpoint_id,
        breakpoint.task_id,
        breakpoint.enabled ? 1 : 0,
        toJson(breakpoint.target),
        breakpoint.note,
        breakpoint.created_at
      )
    }
  }

  private saveNewEvents(task: TaskRecord): void {
    const row = this.db.raw
      .prepare(
        'SELECT COALESCE(MAX(sequence), 0) AS max_sequence FROM topology_events WHERE task_id = ?'
      )
      .get(task.summary.task_id) as Row | undefined
    const maxSequence = num(row?.max_sequence)

    let appended = 0
    for (const event of task.events) {
      if (event.sequence <= maxSequence) {
        continue
      }
      this.stmt(EVENT_INSERT).run(
        event.event_id,
        event.task_id,
        event.sequence,
        event.branch_id,
        event.step_id,
        event.node_id,
        event.parent_node_id,
        event.node_type,
        event.status,
        event.kind,
        toJson(event.payload),
        event.timestamp
      )
      appended += 1
    }

    if (appended > 0) {
      this.pruneExpiredEvents(task.summary.task_id)
    }
  }

  /** 只保留最近 eventRetentionLimit 条事件，避免长期运行的任务无限膨胀。 */
  private pruneExpiredEvents(taskId: string): void {
    if (this.eventRetentionLimit <= 0) {
      return
    }
    this.stmt(
      `DELETE FROM topology_events
       WHERE task_id = ?
         AND sequence <= (
           SELECT MAX(sequence) FROM topology_events WHERE task_id = ?
         ) - ?`
    ).run(taskId, taskId, this.eventRetentionLimit)
  }

  private saveSnapshots(task: TaskRecord): void {
    for (const snapshot of task.snapshots.values()) {
      this.stmt(SNAPSHOT_UPSERT).run(
        snapshot.snapshot_hash,
        snapshot.task_id,
        snapshot.step_id,
        snapshot.branch_id,
        snapshot.created_at,
        snapshot.workspace_root,
        snapshot.strategy,
        snapshot.file_count,
        snapshot.total_bytes,
        toJson(snapshot.files),
        toJson(snapshot.artifact_ids),
        snapshot.note
      )
    }
  }

  private loadBranches(tasksById: Map<string, TaskRecord>): void {
    for (const row of this.rows('SELECT * FROM task_branches ORDER BY created_at ASC')) {
      const task = tasksById.get(str(row.task_id))
      if (!task) continue
      const branch: StepBranch = {
        branch_id: str(row.branch_id),
        task_id: str(row.task_id),
        name: str(row.name),
        parent_branch_id: nullableStr(row.parent_branch_id),
        forked_from_step_id: nullableStr(row.forked_from_step_id),
        parallel_group_id: nullableStr(row.parallel_group_id),
        head_step_id: str(row.head_step_id),
        status: str(row.status) as StepBranch['status'],
        created_reason: str(row.created_reason) as StepBranch['created_reason'],
        note: nullableStr(row.note),
        created_at: str(row.created_at)
      }
      task.stepTree.branches[branch.branch_id] = branch
      task.stepTree.active_step_ids_by_branch[branch.branch_id] = branch.head_step_id
    }
  }

  private loadSteps(tasksById: Map<string, TaskRecord>): void {
    for (const row of this.rows('SELECT * FROM steps ORDER BY created_at ASC')) {
      const task = tasksById.get(str(row.task_id))
      if (!task) continue

      const step: StepNode = {
        step_id: str(row.step_id),
        task_id: str(row.task_id),
        parent_step_id: nullableStr(row.parent_step_id),
        branch_id: str(row.branch_id),
        fork_from_step_id: nullableStr(row.fork_from_step_id),
        topology_node_id: nullableStr(row.topology_node_id),
        kind: str(row.kind) as StepKind,
        title: str(row.title),
        status: str(row.status) as StepStatus,
        state_snapshot_hash: nullableStr(row.state_snapshot_hash),
        messages: parseJson<StepMessage[]>(row.messages_json, []),
        context: parseJson<ContextPayload[]>(row.context_json, []),
        model: parseJson<ModelBadge | null>(row.model_json, null),
        error: parseJson<AgentError | null>(row.error_json, null),
        metrics: parseJson<StepMetrics | null>(row.metrics_json, null),
        created_at: str(row.created_at),
        updated_at: str(row.updated_at),
        started_at: nullableStr(row.started_at),
        completed_at: nullableStr(row.completed_at),
        child_step_ids: []
      }

      task.stepTree.steps[step.step_id] = step

      const topology = parseJson<TopologySnapshot | null>(
        row.topology_snapshot_json,
        null
      )
      if (topology) {
        task.stepTopology.set(step.step_id, topology)
      }
      const artifacts = parseJson<Artifact[] | null>(
        row.step_artifacts_json,
        null
      )
      if (artifacts) {
        task.stepArtifacts.set(step.step_id, artifacts)
      }
    }

    for (const task of tasksById.values()) {
      for (const step of Object.values(task.stepTree.steps)) {
        if (!step.parent_step_id) continue
        const parent = task.stepTree.steps[step.parent_step_id]
        if (parent) {
          parent.child_step_ids.push(step.step_id)
        }
      }
    }
  }

  private loadNodes(tasksById: Map<string, TaskRecord>): void {
    for (const row of this.rows('SELECT * FROM topology_nodes ORDER BY created_at ASC')) {
      const task = tasksById.get(str(row.task_id))
      if (!task) continue

      const node: TopologyNode = {
        node_id: str(row.node_id),
        parent_node_id: nullableStr(row.parent_node_id),
        task_id: str(row.task_id),
        branch_id: str(row.branch_id),
        step_id: str(row.step_id),
        node_type: str(row.node_type) as TopologyNodeType,
        status: str(row.status) as TopologyNodeStatus,
        title: str(row.title),
        summary: nullableStr(row.summary),
        progress: parseJson<TopologyNode['progress']>(row.progress_json, null),
        pause: parseJson<TopologyNode['pause']>(row.pause_json, null),
        error: parseJson<TopologyNode['error']>(row.error_json, null),
        artifact_ids: parseJson<string[]>(row.artifact_ids_json, []),
        agent: parseJson<TopologyNode['agent']>(row.agent_json, null),
        plan: parseJson<TopologyNode['plan']>(row.plan_json, null),
        tool_call: parseJson<TopologyNode['tool_call']>(row.tool_call_json, null),
        review: parseJson<TopologyNode['review']>(row.review_json, null),
        hook: parseJson<TopologyNode['hook']>(row.hook_json, null),
        model: parseJson<TopologyNode['model']>(row.model_json, null),
        created_at: str(row.created_at),
        updated_at: str(row.updated_at),
        started_at: nullableStr(row.started_at),
        completed_at: nullableStr(row.completed_at)
      }
      task.nodes.set(node.node_id, node)
    }
  }

  private loadEdges(tasksById: Map<string, TaskRecord>): void {
    for (const row of this.rows('SELECT * FROM topology_edges')) {
      const task = tasksById.get(str(row.task_id))
      if (!task) continue
      const edge: TopologyEdge = {
        edge_id: str(row.edge_id),
        from_node_id: str(row.from_node_id),
        to_node_id: str(row.to_node_id),
        kind: str(row.kind) as TopologyEdge['kind'],
        label: nullableStr(row.label)
      }
      task.edges.push(edge)
    }
  }

  private loadArtifacts(tasksById: Map<string, TaskRecord>): void {
    for (const row of this.rows('SELECT * FROM artifacts ORDER BY created_at ASC')) {
      const task = tasksById.get(str(row.task_id))
      if (!task) continue
      const artifact: Artifact = {
        artifact_id: str(row.artifact_id),
        task_id: str(row.task_id),
        branch_id: str(row.branch_id),
        step_id: str(row.step_id),
        node_id: str(row.node_id),
        kind: str(row.kind) as Artifact['kind'],
        title: str(row.title),
        file_path: nullableStr(row.file_path),
        language: nullableStr(row.language),
        origin: str(row.origin) as Artifact['origin'],
        review_status: str(row.review_status) as Artifact['review_status'],
        current_revision_id: str(row.current_revision_id),
        revision_ids: parseJson<string[]>(row.revision_ids_json, []),
        created_at: str(row.created_at),
        updated_at: str(row.updated_at),
        tags: parseJson<string[]>(row.tags_json, [])
      }
      task.artifacts.set(artifact.artifact_id, artifact)
    }
  }

  private loadRevisions(tasksById: Map<string, TaskRecord>): void {
    for (const row of this.rows(
      'SELECT * FROM artifact_revisions ORDER BY revision_number ASC'
    )) {
      const artifactId = str(row.artifact_id)
      const task = this.findTaskByArtifact(tasksById, artifactId)
      if (!task) continue
      const revision: ArtifactRevision = {
        revision_id: str(row.revision_id),
        artifact_id: artifactId,
        revision_number: num(row.revision_number),
        parent_revision_id: nullableStr(row.parent_revision_id),
        created_at: str(row.created_at),
        created_by_step_id: str(row.created_by_step_id),
        title: nullableStr(row.title),
        summary: nullableStr(row.summary),
        body: parseJson<ArtifactRevision['body']>(row.body_json, {
          representation: 'document',
          content: {
            format: 'plain_text',
            text: '',
            language: null,
            line_count: 0,
            content_hash: ''
          }
        }),
        review: parseJson<ArtifactRevision['review']>(row.review_json, {
          status: 'draft',
          open_comment_ids: [],
          resolved_comment_ids: [],
          reviewed_at: null,
          reviewed_by: null,
          decision_note: null
        }),
        model: parseJson<ModelBadge | null>(row.model_json, null)
      }
      task.revisions.set(revision.revision_id, revision)
    }
  }

  private loadComments(tasksById: Map<string, TaskRecord>): void {
    for (const row of this.rows('SELECT * FROM review_comments ORDER BY created_at ASC')) {
      const artifactId = str(row.artifact_id)
      const task = this.findTaskByArtifact(tasksById, artifactId)
      if (!task) continue
      const comment: ReviewComment = {
        comment_id: str(row.comment_id),
        artifact_id: artifactId,
        revision_id: str(row.revision_id),
        anchor: parseJson<ReviewComment['anchor']>(row.anchor_json, {
          target: 'file',
          file_path: null
        }),
        body: str(row.body),
        author: parseJson<ReviewComment['author']>(row.author_json, {
          kind: 'user',
          display_name: 'You',
          avatar_uri: null
        }),
        status: str(row.status) as ReviewComment['status'],
        severity: str(row.severity) as ReviewComment['severity'],
        created_at: str(row.created_at),
        updated_at: str(row.updated_at),
        replies: []
      }
      task.comments.set(comment.comment_id, comment)
    }
  }

  private loadReplies(tasksById: Map<string, TaskRecord>): void {
    for (const row of this.rows('SELECT * FROM review_replies ORDER BY created_at ASC')) {
      const commentId = str(row.comment_id)
      for (const task of tasksById.values()) {
        const comment = task.comments.get(commentId)
        if (!comment) continue
        comment.replies.push({
          reply_id: str(row.reply_id),
          body: str(row.body),
          author: parseJson<ReviewComment['author']>(row.author_json, {
            kind: 'user',
            display_name: 'You',
            avatar_uri: null
          }),
          created_at: str(row.created_at)
        })
        break
      }
    }
  }

  private loadSubmissions(tasksById: Map<string, TaskRecord>): void {
    for (const row of this.rows(
      'SELECT * FROM artifact_submissions ORDER BY created_at ASC'
    )) {
      const task = tasksById.get(str(row.task_id))
      if (!task) continue
      const submission: ArtifactReviewSubmission = {
        submission_id: str(row.submission_id),
        task_id: str(row.task_id),
        artifact_id: str(row.artifact_id),
        revision_id: str(row.revision_id),
        intent: str(row.intent) as ArtifactReviewSubmission['intent'],
        comment_ids: parseJson<string[]>(row.comment_ids_json, []),
        comments: parseJson<ArtifactReviewSubmission['comments']>(
          row.comments_json,
          []
        ),
        instruction: nullableStr(row.instruction),
        status: str(row.status) as ArtifactReviewSubmission['status'],
        created_at: str(row.created_at),
        resulting_step_id: nullableStr(row.resulting_step_id)
      }
      task.submissions.set(submission.submission_id, submission)
    }
  }

  private loadModelInvocations(tasksById: Map<string, TaskRecord>): void {
    for (const row of this.rows(
      'SELECT * FROM model_invocations ORDER BY started_at ASC'
    )) {
      const task = tasksById.get(str(row.task_id))
      if (!task) continue
      const invocation: ModelInvocationRecord = {
        invocation_id: str(row.invocation_id),
        task_id: str(row.task_id),
        step_id: str(row.step_id),
        node_id: str(row.node_id),
        route_id: str(row.route_id),
        provider_id: str(row.provider_id),
        model_id: str(row.model_id),
        status: str(row.status) as ModelInvocationRecord['status'],
        started_at: str(row.started_at),
        completed_at: nullableStr(row.completed_at),
        usage: parseJson<ModelInvocationRecord['usage']>(row.usage_json, null),
        error: parseJson<ModelInvocationRecord['error']>(row.error_json, null)
      }
      task.modelInvocations.set(invocation.invocation_id, invocation)
    }
  }

  private loadPendingPermissions(tasksById: Map<string, TaskRecord>): void {
    for (const row of this.rows('SELECT * FROM pending_permissions')) {
      const task = tasksById.get(str(row.task_id))
      if (!task) continue
      const permission: PendingPermission = {
        approval_id: str(row.approval_id),
        task_id: str(row.task_id),
        step_id: str(row.step_id),
        node_id: str(row.node_id),
        pause_id: str(row.pause_id),
        action: parseJson<PendingPermission['action']>(row.action_json, {
          action_type: 'file_write',
          target: '',
          arguments: null,
          cwd: null,
          risk: 'moderate',
          description: ''
        }),
        policy: str(row.policy) as PendingPermission['policy'],
        proposed_verdict: str(row.proposed_verdict) as PendingPermission['proposed_verdict'],
        reason: str(row.reason),
        preview: parseJson<PendingPermission['preview']>(row.preview_json, null),
        requested_at: str(row.requested_at),
        expires_at: nullableStr(row.expires_at)
      }
      task.pendingPermissions.set(permission.approval_id, permission)
    }
  }

  private loadApprovalHistory(tasksById: Map<string, TaskRecord>): void {
    for (const row of this.rows(
      'SELECT * FROM approval_history ORDER BY decided_at ASC'
    )) {
      const task = tasksById.get(str(row.task_id))
      if (!task) continue
      const record: ApprovalRecord = {
        approval_id: str(row.approval_id),
        task_id: str(row.task_id),
        step_id: str(row.step_id),
        node_id: str(row.node_id),
        action: parseJson<ApprovalRecord['action']>(row.action_json, {
          action_type: 'file_write',
          target: '',
          arguments: null,
          cwd: null,
          risk: 'moderate',
          description: ''
        }),
        policy: str(row.policy) as ApprovalRecord['policy'],
        verdict: str(row.verdict) as ApprovalRecord['verdict'],
        decided_by: str(row.decided_by) as ApprovalRecord['decided_by'],
        decided_at: str(row.decided_at),
        modified_action: parseJson<ApprovalRecord['modified_action']>(
          row.modified_action_json,
          null
        ),
        note: nullableStr(row.note)
      }
      task.approvalHistory.push(record)
    }
  }

  private loadBreakpoints(tasksById: Map<string, TaskRecord>): void {
    for (const row of this.rows('SELECT * FROM breakpoints ORDER BY created_at ASC')) {
      const task = tasksById.get(str(row.task_id))
      if (!task) continue
      const breakpoint: BreakpointConfig = {
        breakpoint_id: str(row.breakpoint_id),
        task_id: str(row.task_id),
        enabled: num(row.enabled) === 1,
        target: parseJson<BreakpointConfig['target']>(row.target_json, {
          type: 'node',
          node_id: null,
          node_type: null,
          step_id: null
        }),
        note: nullableStr(row.note),
        created_at: str(row.created_at)
      }
      task.breakpoints.set(breakpoint.breakpoint_id, breakpoint)
    }
  }

  private loadSnapshots(tasksById: Map<string, TaskRecord>): void {
    for (const row of this.rows(
      'SELECT * FROM state_snapshots ORDER BY created_at ASC'
    )) {
      const task = tasksById.get(str(row.task_id))
      if (!task) continue
      const snapshot: StateSnapshot = {
        snapshot_hash: str(row.snapshot_hash),
        task_id: str(row.task_id),
        step_id: str(row.step_id),
        branch_id: str(row.branch_id),
        created_at: str(row.created_at),
        workspace_root: str(row.workspace_root),
        strategy: str(row.strategy) as StateSnapshot['strategy'],
        file_count: num(row.file_count),
        total_bytes: num(row.total_bytes),
        files: parseJson<StateSnapshot['files']>(row.files_json, []),
        artifact_ids: parseJson<string[]>(row.artifact_ids_json, []),
        note: nullableStr(row.note)
      }
      task.snapshots.set(snapshot.snapshot_hash, snapshot)
    }
  }

  private loadEvents(tasksById: Map<string, TaskRecord>): void {
    for (const row of this.rows(
      'SELECT * FROM topology_events ORDER BY task_id ASC, sequence ASC'
    )) {
      const task = tasksById.get(str(row.task_id))
      if (!task) continue
      task.events.push(this.mapEventRow(row))
    }

    for (const task of tasksById.values()) {
      const lastEvent = task.events[task.events.length - 1]
      task.sequence = lastEvent?.sequence ?? 0
    }
  }

  private mapEventRow(row: Row): TopologyEvent {
    return {
      event_id: str(row.event_id),
      task_id: str(row.task_id),
      sequence: num(row.sequence),
      branch_id: str(row.branch_id),
      step_id: str(row.step_id),
      node_id: str(row.node_id),
      parent_node_id: nullableStr(row.parent_node_id),
      node_type: str(row.node_type) as TopologyNodeType,
      status: str(row.status) as TopologyNodeStatus,
      kind: str(row.kind),
      payload: parseJson<unknown>(row.payload_json, {}),
      timestamp: str(row.timestamp)
    } as TopologyEvent
  }

  private loadModelRouterConfig(): ModelRouterConfig | null {
    const row = this.db.raw
      .prepare('SELECT config_json FROM model_router_config WHERE id = 1')
      .get() as Row | undefined
    return row ? parseJson<ModelRouterConfig | null>(row.config_json, null) : null
  }

  private loadPermissionConfig(): PermissionConfig | null {
    const row = this.db.raw
      .prepare('SELECT config_json FROM permission_config WHERE id = 1')
      .get() as Row | undefined
    return row ? parseJson<PermissionConfig | null>(row.config_json, null) : null
  }

  private findTaskByArtifact(
    tasksById: Map<string, TaskRecord>,
    artifactId: string
  ): TaskRecord | null {
    for (const task of tasksById.values()) {
      if (task.artifacts.has(artifactId)) {
        return task
      }
    }
    return null
  }

  private rows(sql: string): Row[] {
    return this.db.raw.prepare(sql).all() as Row[]
  }

  private stmt(sql: string): StatementSync {
    const cached = this.statements.get(sql)
    if (cached) {
      return cached
    }
    const prepared = this.db.raw.prepare(sql)
    this.statements.set(sql, prepared)
    return prepared
  }
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : String(value ?? '')
}

function nullableStr(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

function num(value: unknown): number {
  return typeof value === 'number' ? value : Number(value ?? 0)
}

function toJson(value: unknown): string {
  return JSON.stringify(value)
}

function toJsonOrNull(value: unknown): string | null {
  return value === null || value === undefined ? null : JSON.stringify(value)
}

function parseJson<T>(value: unknown, fallback: T): T {
  if (typeof value !== 'string' || value.length === 0) {
    return fallback
  }
  try {
    return JSON.parse(value) as T
  } catch {
    return fallback
  }
}

function emptyBadges(): TaskSummary['badges'] {
  return {
    pending_approvals: 0,
    open_review_comments: 0,
    running_nodes: 0,
    failed_nodes: 0,
    artifact_count: 0
  }
}
