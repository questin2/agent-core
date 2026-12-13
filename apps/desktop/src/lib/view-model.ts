import type {
  ModelBadge,
  StepNode,
  StepTree,
  TaskStatus,
  TopologyNode,
  TopologyNodeStatus,
  TopologyNodeType
} from '@agent-demo/protocol'

export interface StepForestNode {
  step: StepNode
  children: StepForestNode[]
}

export interface TopologyForestNode {
  node: TopologyNode
  children: TopologyForestNode[]
}

const STEP_KIND_LABEL: Record<StepNode['kind'], string> = {
  user_input: '用户输入',
  plan: '规划',
  agent: '代理',
  sub_agent: '子代理',
  tool: '工具',
  hook: '钩子',
  review: '审查',
  approval: '审批',
  artifact_revision: '产物修订',
  checkpoint: '检查点'
}

const NODE_TYPE_LABEL: Record<TopologyNodeType, string> = {
  plan: '规划',
  agent: '编排代理',
  sub_agent: '子代理',
  tool: '工具调用',
  hook: '钩子',
  review: '审查'
}

const STATUS_LABEL: Record<string, string> = {
  queued: '排队中',
  planning: '规划中',
  running: '执行中',
  paused: '已暂停',
  waiting_approval: '待审批',
  completed: '已完成',
  failed: '失败',
  cancelled: '已取消',
  pending: '等待中',
  idle: '空闲'
}

const BRANCH_COLORS = [
  '#5eead4',
  '#38bdf8',
  '#a78bfa',
  '#f472b6',
  '#fbbf24',
  '#4ade80',
  '#fb923c'
]

export function stepKindLabel(kind: StepNode['kind']): string {
  return STEP_KIND_LABEL[kind] ?? kind
}

export function nodeTypeLabel(type: TopologyNodeType): string {
  return NODE_TYPE_LABEL[type] ?? type
}

export function statusLabel(status: TaskStatus | TopologyNodeStatus | string): string {
  return STATUS_LABEL[status] ?? status
}

export function branchName(taskTree: StepTree, branchId: string): string {
  return taskTree.branches[branchId]?.name ?? 'main'
}

export function branchColor(branchId: string): string {
  let hash = 0
  for (let index = 0; index < branchId.length; index += 1) {
    hash = (hash * 31 + branchId.charCodeAt(index)) >>> 0
  }
  const index = hash % BRANCH_COLORS.length
  return BRANCH_COLORS[index] ?? '#5eead4'
}

export function buildStepForest(tree: StepTree): StepForestNode[] {
  const steps = Object.values(tree.steps)
  const childrenByParent = new Map<string, StepNode[]>()

  for (const step of steps) {
    if (!step.parent_step_id || !tree.steps[step.parent_step_id]) {
      continue
    }
    const siblings = childrenByParent.get(step.parent_step_id) ?? []
    siblings.push(step)
    childrenByParent.set(step.parent_step_id, siblings)
  }

  const roots = steps
    .filter(
      (step) => !step.parent_step_id || !tree.steps[step.parent_step_id]
    )
    .sort((left, right) => left.created_at.localeCompare(right.created_at))

  const build = (step: StepNode): StepForestNode => ({
    step,
    children: (childrenByParent.get(step.step_id) ?? [])
      .sort((left, right) => left.created_at.localeCompare(right.created_at))
      .map(build)
  })

  return roots.map(build)
}

export function buildTopologyForest(
  nodes: TopologyNode[]
): TopologyForestNode[] {
  const byId = new Map(nodes.map((node) => [node.node_id, node]))
  const childrenByParent = new Map<string, TopologyNode[]>()

  for (const node of nodes) {
    if (!node.parent_node_id || !byId.has(node.parent_node_id)) {
      continue
    }
    const siblings = childrenByParent.get(node.parent_node_id) ?? []
    siblings.push(node)
    childrenByParent.set(node.parent_node_id, siblings)
  }

  const roots = nodes
    .filter((node) => !node.parent_node_id || !byId.has(node.parent_node_id))
    .sort((left, right) => left.created_at.localeCompare(right.created_at))

  const build = (node: TopologyNode): TopologyForestNode => ({
    node,
    children: (childrenByParent.get(node.node_id) ?? [])
      .sort((left, right) => left.created_at.localeCompare(right.created_at))
      .map(build)
  })

  return roots.map(build)
}

export function formatClock(iso: string | null): string {
  if (!iso) {
    return '—'
  }
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) {
    return iso
  }
  return date.toLocaleTimeString('zh-CN', { hour12: false })
}

export function formatRelativeTime(iso: string): string {
  const timestamp = Date.parse(iso)
  if (Number.isNaN(timestamp)) {
    return iso
  }
  const diffMs = Date.now() - timestamp
  if (diffMs < 45_000) {
    return '刚刚'
  }
  if (diffMs < 3_600_000) {
    return `${Math.floor(diffMs / 60_000)} 分钟前`
  }
  if (diffMs < 86_400_000) {
    return `${Math.floor(diffMs / 3_600_000)} 小时前`
  }
  return new Date(timestamp).toLocaleDateString('zh-CN')
}

export function formatDuration(node: TopologyNode): string {
  if (!node.started_at) {
    return ''
  }
  const start = Date.parse(node.started_at)
  const end = node.completed_at ? Date.parse(node.completed_at) : Date.now()
  if (Number.isNaN(start) || Number.isNaN(end)) {
    return ''
  }
  const durationMs = Math.max(0, end - start)
  if (durationMs < 1000) {
    return `${durationMs}ms`
  }
  return `${(durationMs / 1000).toFixed(1)}s`
}

export function modelBadgeText(badge: ModelBadge | null): string {
  if (!badge) {
    return '未指定模型'
  }
  return `${badge.provider_name} · ${badge.model_name}`
}

export function truncateId(id: string, length = 10): string {
  return id.length <= length ? id : `${id.slice(0, length)}…`
}
