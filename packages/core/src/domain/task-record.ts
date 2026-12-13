import type {
  ApprovalId,
  ApprovalRecord,
  Artifact,
  ArtifactId,
  ArtifactRevision,
  ArtifactRevisionId,
  ArtifactReviewSubmission,
  BreakpointConfig,
  CommentId,
  MockEngineOptions,
  ModelInvocationRecord,
  NodeResumeAction,
  NodeId,
  PauseId,
  PendingPermission,
  ReviewComment,
  SnapshotHash,
  StateSnapshot,
  StepBranch,
  StepId,
  StepNode,
  StepTree,
  SubmissionId,
  TaskSummary,
  TaskStatus,
  TopologyEdge,
  TopologyEvent,
  TopologyNode,
  TopologySnapshot
} from '@agent-demo/protocol'

export interface ActivePause {
  node_id: NodeId
  pause_id: PauseId
  resolve: (action: NodeResumeAction | null) => void
}

/**
 * Core 内存聚合根。SQLite 通过 TaskPersistence 对该聚合做写穿透，
 * 运行时仍以该对象为权威状态，避免在每次事件推送时做复杂查询。
 */
export interface TaskRecord {
  summary: TaskSummary
  /** 真实 Reasoner 的会话 ID；后续轮次用它续接同一个 CLI 会话。 */
  agentSessionId: string | null
  stepTree: StepTree
  nodes: Map<NodeId, TopologyNode>
  edges: TopologyEdge[]
  artifacts: Map<ArtifactId, Artifact>
  revisions: Map<ArtifactRevisionId, ArtifactRevision>
  comments: Map<CommentId, ReviewComment>
  submissions: Map<SubmissionId, ArtifactReviewSubmission>
  modelInvocations: Map<string, ModelInvocationRecord>
  pendingPermissions: Map<ApprovalId, PendingPermission>
  approvalHistory: ApprovalRecord[]
  breakpoints: Map<string, BreakpointConfig>
  snapshots: Map<SnapshotHash, StateSnapshot>
  stepTopology: Map<StepId, TopologySnapshot>
  stepArtifacts: Map<StepId, Artifact[]>
  events: TopologyEvent[]
  sequence: number
  snapshotRevision: number
  timers: Set<NodeJS.Timeout>
  cancelled: boolean
  /** 用户主动暂停标记；流程在每个检查点等待其清除。 */
  paused: boolean
  /** 暂停前的任务状态，resume 时恢复。 */
  pausedFrom: TaskStatus | null
  activePause: ActivePause | null
  options: MockEngineOptions
}
