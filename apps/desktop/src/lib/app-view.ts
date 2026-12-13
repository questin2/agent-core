import type { TaskStatus, TaskSummary, ThreadSummary } from '@agent-demo/protocol'

/**
 * 工作台视图层的纯函数集合。
 *
 * 这些逻辑原先内联在 App.tsx 里：状态映射、分组、过滤、指标汇总。
 * 抽出来的目的不是「减少行数」，而是让它们能被 node 环境的单测覆盖——
 * 视图层此前零测试，任何一次布局重构都没有回归网。
 *
 * 约定：
 * - 不读全局时间，`now` 一律由调用方注入，测试才能稳定。
 * - 入参用结构化最小类型（泛型约束），避免为测试构造完整的协议对象。
 */

/** 主题偏好的存储键。读写在 App 与顶栏之间共享，字符串只允许出现这一处。 */
export const THEME_KEY = 'agent-demo.theme'

export type StageState = 'done' | 'active' | 'pending' | 'error'

export interface Stage {
  key: string
  label: string
  state: StageState
}

const STAGE_KEYS = ['queue', 'run', 'gate', 'done'] as const
const STAGE_LABELS = ['排队', '执行', '审批', '完成'] as const

/**
 * 任务状态 → 四段阶段链。任务卡片的分段进度与中央阶段条共用这份映射，
 * 保证同一状态在全界面呈现完全一致。
 */
export function buildStages(
  status: TaskStatus,
  pendingApprovals: number
): Stage[] {
  const states: StageState[] =
    status === 'completed'
      ? ['done', 'done', 'done', 'done']
      : status === 'failed' || status === 'cancelled'
        ? ['done', 'error', 'pending', 'pending']
        : status === 'waiting_approval' || status === 'paused'
          ? ['done', 'done', 'active', 'pending']
          : status === 'running' || status === 'planning'
            ? ['done', 'active', 'pending', 'pending']
            : ['active', 'pending', 'pending', 'pending']

  return STAGE_KEYS.map((key, index) => {
    const baseLabel = STAGE_LABELS[index] ?? key
    return {
      key,
      label:
        key === 'gate' && pendingApprovals > 0
          ? `${baseLabel} ${pendingApprovals}`
          : baseLabel,
      state: states[index] ?? 'pending'
    }
  })
}

/**
 * 侧栏分组：按最后消息时间切成今天 / 昨天 / 更早，
 * 与参考原型的「今天 / 更早」两段保持同一语义，只是多给了一档昨天。
 */
export function groupLabel(iso: string, now: Date = new Date()): string {
  const time = Date.parse(iso)
  if (Number.isNaN(time)) {
    return '更早'
  }
  const startOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate()
  ).getTime()
  if (time >= startOfToday) {
    return '今天'
  }
  if (time >= startOfToday - 24 * 60 * 60 * 1000) {
    return '昨天'
  }
  return '更早'
}

export interface ThreadGroup<T> {
  label: string
  items: T[]
}

/**
 * 线程分组。保持首次出现顺序，避免分组标签在列表里来回跳。
 */
export function groupThreads<T extends { last_message_at: string }>(
  threads: readonly T[],
  now: Date = new Date()
): Array<ThreadGroup<T>> {
  const groups: Array<ThreadGroup<T>> = []
  for (const item of threads) {
    const label = groupLabel(item.last_message_at, now)
    const group = groups.find((entry) => entry.label === label)
    if (group) {
      group.items.push(item)
    } else {
      groups.push({ label, items: [item] })
    }
  }
  return groups
}

export function formatElapsed(ms: number): string {
  if (ms < 1000) {
    return `${ms}ms`
  }
  const seconds = Math.floor(ms / 1000)
  if (seconds < 60) {
    return `${seconds}s`
  }
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) {
    return `${minutes}m ${String(seconds % 60).padStart(2, '0')}s`
  }
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`
}

/** 任务列表统一按更新时间倒序；不改原数组，避免和 React state 共用引用。 */
export function sortTasks<T extends { updated_at: string }>(
  list: readonly T[]
): T[] {
  return [...list].sort((left, right) =>
    right.updated_at.localeCompare(left.updated_at)
  )
}

export type TaskFilter = 'all' | 'active' | 'waiting' | 'done'

const ACTIVE_STATUSES: TaskStatus[] = ['queued', 'planning', 'running', 'paused']
const DONE_STATUSES: TaskStatus[] = ['completed', 'failed', 'cancelled']

export function filterTasks<T extends { status: TaskStatus }>(
  tasks: readonly T[],
  filter: TaskFilter
): T[] {
  switch (filter) {
    case 'active':
      return tasks.filter((task) => ACTIVE_STATUSES.includes(task.status))
    case 'waiting':
      return tasks.filter((task) => task.status === 'waiting_approval')
    case 'done':
      return tasks.filter((task) => DONE_STATUSES.includes(task.status))
    default:
      return [...tasks]
  }
}

/** 侧栏搜索只过滤已加载的线程，不发新 RPC，避免输入时打爆 IPC。 */
export function searchThreads<T extends { title: string; preview: string | null }>(
  threads: readonly T[],
  query: string
): T[] {
  const keyword = query.trim().toLowerCase()
  if (!keyword) {
    return [...threads]
  }
  return threads.filter(
    (item) =>
      item.title.toLowerCase().includes(keyword) ||
      (item.preview ?? '').toLowerCase().includes(keyword)
  )
}

/**
 * 指标汇总的结构化入参：只声明真正读到的字段。
 * 完整 TaskDetail 天然满足该形状，测试则可以用极小样例。
 */
export interface MetricsSource {
  task: {
    status: TaskStatus
    created_at: string
    updated_at: string
    badges: { pending_approvals: number }
  }
  step_tree: { steps: Record<string, { status: string }> }
  topology: {
    nodes: ReadonlyArray<{ status: string; node_type: string }>
  }
}

export interface LiveMetrics {
  stepDone: number
  stepTotal: number
  stepPercent: number
  nodeTotal: number
  runningNodes: number
  toolCalls: number
  pending: number
  elapsed: string
}

/**
 * 真实指标：执行进度、耗时、工具调用次数、待审数量，全部来自已有数据。
 * 未结束的任务用 `now` 作为终点，因此结果依赖调用时机，不做缓存。
 */
export function buildLiveMetrics(
  source: MetricsSource,
  now: number = Date.now()
): LiveMetrics {
  const steps = Object.values(source.step_tree.steps)
  const completedSteps = steps.filter((step) => step.status === 'completed').length
  const nodes = source.topology.nodes
  const runningNodes = nodes.filter((node) => node.status === 'running').length
  const toolCalls = nodes.filter((node) => node.node_type === 'tool').length
  const start = Date.parse(source.task.created_at)
  const finished =
    source.task.status === 'completed' ||
    source.task.status === 'failed' ||
    source.task.status === 'cancelled'
  const end = finished ? Date.parse(source.task.updated_at) : now
  const elapsedMs =
    Number.isNaN(start) || Number.isNaN(end) ? null : Math.max(0, end - start)

  return {
    stepDone: completedSteps,
    stepTotal: steps.length,
    stepPercent:
      steps.length === 0
        ? 0
        : Math.round((completedSteps / steps.length) * 100),
    nodeTotal: nodes.length,
    runningNodes,
    toolCalls,
    pending: source.task.badges.pending_approvals,
    elapsed: elapsedMs === null ? '—' : formatElapsed(elapsedMs)
  }
}

export function toMessage(caught: unknown): string {
  if (caught instanceof Error) {
    return caught.message
  }
  return String(caught)
}

/** 侧栏标题右侧的「已加载 / 总数」口径：没有线程时回落到内核任务数。 */
export function threadCountLabel(
  visible: number,
  threads: readonly ThreadSummary[],
  tasks: readonly TaskSummary[]
): string {
  return `${visible} / ${threads.length || tasks.length} 条`
}
