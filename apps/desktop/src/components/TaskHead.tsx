import type { ReactElement } from 'react'
import type {
  StepStatePreview,
  TaskDetail,
  ThreadDetail,
  TopologyNodeType
} from '@agent-demo/protocol'
import { statusLabel } from '../lib/view-model'

export type CenterView = 'thread' | 'topology'

interface TaskHeadProps {
  view: CenterView
  thread: ThreadDetail | null
  task: TaskDetail | null
  preview: StepStatePreview | null
  isHistorical: boolean
  taskTerminal: boolean
  enabledBreakpoints: number
  busy: boolean
  onViewChange: (view: CenterView) => void
  onToggleBreakpoint: (nodeType: TopologyNodeType) => Promise<void>
  onBackToLive: () => void
  onStart: () => void
  onCancel: () => void
  onRefresh: () => void
}

const BREAKPOINT_TYPES: ReadonlyArray<TopologyNodeType> = [
  'plan',
  'sub_agent',
  'tool',
  'review'
]

/**
 * 中心列头部：标题 + 视图切换 + 断点 + 任务级动作。
 *
 * 动作按钮全部按 `task` 是否存在与状态条件渲染，避免出现「看起来能点、
 * 点了没反应」的假按钮——这是审查清单里「交互反馈」一项的硬要求。
 */
export function TaskHead({
  view,
  thread,
  task,
  preview,
  isHistorical,
  taskTerminal,
  enabledBreakpoints,
  busy,
  onViewChange,
  onToggleBreakpoint,
  onBackToLive,
  onStart,
  onCancel,
  onRefresh
}: TaskHeadProps): ReactElement {
  return (
    <header className="main-head">
      <div className="main-head-text">
        <div className="main-title">
          {view === 'thread' ? (thread?.thread.title ?? '新线程') : '拓扑执行流'}
        </div>
        <div className="main-sub mono">
          {isHistorical && preview
            ? `历史快照 · ${preview.step.title}`
            : thread
              ? `${thread.thread.engine === 'real' ? 'Live' : 'Mock'} · ${statusLabel(thread.thread.status)}`
              : '等待线程'}
        </div>
      </div>
      <span className="main-head-spacer" />
      <div className="seg" role="group" aria-label="中心视图">
        <button
          type="button"
          aria-pressed={view === 'thread'}
          onClick={() => onViewChange('thread')}
        >
          对话
        </button>
        <button
          type="button"
          aria-pressed={view === 'topology'}
          onClick={() => onViewChange('topology')}
        >
          拓扑
        </button>
      </div>
      {task ? (
        <label className="breakpoint-quick" title="按节点类型设置断点">
          <span>断点</span>
          <select
            value=""
            onChange={(event) => {
              const value = event.target.value
              if (value) {
                void onToggleBreakpoint(value as TopologyNodeType)
              }
            }}
          >
            <option value="">设置…</option>
            {BREAKPOINT_TYPES.map((nodeType) => {
              const active = task.breakpoints.some(
                (breakpoint) =>
                  breakpoint.enabled &&
                  breakpoint.target.type === 'node_type' &&
                  breakpoint.target.node_type === nodeType
              )
              return (
                <option key={nodeType} value={nodeType}>
                  {active ? `取消 ${nodeType} 断点` : `在 ${nodeType} 暂停`}
                </option>
              )
            })}
          </select>
          {enabledBreakpoints > 0 ? (
            <span className="breakpoint-count mono">{enabledBreakpoints}</span>
          ) : null}
        </label>
      ) : null}
      {isHistorical ? (
        <button
          type="button"
          className="button button-ghost button-small"
          onClick={onBackToLive}
        >
          回到实时
        </button>
      ) : null}
      {task && task.task.status === 'queued' ? (
        <button
          type="button"
          className="button button-primary button-small"
          disabled={busy}
          onClick={onStart}
        >
          启动任务
        </button>
      ) : null}
      {task && !taskTerminal ? (
        <button
          type="button"
          className="button button-danger button-small"
          disabled={busy}
          onClick={onCancel}
        >
          取消
        </button>
      ) : null}
      {task ? (
        <button
          type="button"
          className="icon-btn"
          disabled={busy}
          onClick={onRefresh}
          aria-label="刷新任务状态"
          title="刷新任务状态"
        >
          ↻
        </button>
      ) : null}
    </header>
  )
}
