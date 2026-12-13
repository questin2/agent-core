import { useCallback, useMemo, useRef, useState, type ReactElement } from 'react'
import type { TaskSummary, ThreadSummary, TaskDetail } from '@agent-demo/protocol'
import {
  buildStages,
  filterTasks,
  groupThreads,
  searchThreads,
  threadCountLabel,
  type LiveMetrics,
  type TaskFilter
} from '../lib/app-view'
import { formatRelativeTime, statusLabel } from '../lib/view-model'
import { Icon } from './icons'
import { StepTimeline } from './StepTimeline'

interface SidebarProps {
  /** 原始线程列表（未搜索），用于「已加载 / 总数」的分母。 */
  threads: ThreadSummary[]
  /** 内核任务列表（未筛选），用于空态判断与计数。 */
  tasks: TaskSummary[]
  task: TaskDetail | null
  metrics: LiveMetrics | null
  selectedStepId: string | null
  timelineLoading: boolean
  busy: boolean
  onNewThread: () => void
  onOpenTask: (taskId: string) => void
  onSelectStep: (stepId: string) => void
  onRenameTask: (taskId: string, title: string) => Promise<boolean>
  onDeleteTask: (taskId: string) => Promise<void>
}

const FILTERS: ReadonlyArray<readonly [TaskFilter, string]> = [
  ['all', '全部'],
  ['active', '进行中'],
  ['waiting', '待审批'],
  ['done', '已结束']
]

const DELETE_CONFIRM_MS = 3_000

/**
 * 左侧栏：会话线程 + 内核任务 + Step 时间轴。
 *
 * 这里刻意持有四组「纯视图状态」——搜索词、任务筛选、展开状态、重命名草稿。
 * 它们此前散落在 App 里，导致每敲一个字都会让整棵工作台重渲染；
 * 收到组件内部后，输入只影响侧栏自身，App 只接收已经发起意图的动作。
 */
export function Sidebar({
  threads,
  tasks,
  task,
  metrics,
  selectedStepId,
  timelineLoading,
  busy,
  onNewThread,
  onOpenTask,
  onSelectStep,
  onRenameTask,
  onDeleteTask
}: SidebarProps): ReactElement {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<TaskFilter>('all')
  const [kernelExpanded, setKernelExpanded] = useState(false)
  const [renamingTaskId, setRenamingTaskId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const confirmTimerRef = useRef<number | null>(null)

  const visibleThreads = useMemo(
    () => searchThreads(threads, query),
    [query, threads]
  )

  const threadById = useMemo(() => {
    const map = new Map<string, ThreadSummary>()
    for (const item of threads) {
      map.set(item.task_id, item)
    }
    return map
  }, [threads])

  const filteredTasks = useMemo(
    () => filterTasks(tasks, filter),
    [filter, tasks]
  )

  const groupedThreads = useMemo(
    () => groupThreads(visibleThreads),
    [visibleThreads]
  )

  const currentTaskId = task?.task.task_id ?? null

  const startRename = useCallback((summary: TaskSummary): void => {
    setRenamingTaskId(summary.task_id)
    setRenameDraft(summary.title)
    setConfirmDeleteId(null)
  }, [])

  const cancelRename = useCallback((): void => {
    setRenamingTaskId(null)
  }, [])

  const submitRename = useCallback((): void => {
    const taskId = renamingTaskId
    const title = renameDraft.trim()
    if (!taskId || !title) {
      return
    }
    void onRenameTask(taskId, title).then((ok) => {
      // 失败时保留输入框与草稿，用户可以直接改了再提交。
      if (ok) {
        setRenamingTaskId(null)
      }
    })
  }, [onRenameTask, renameDraft, renamingTaskId])

  const clearConfirmTimer = useCallback((): void => {
    if (confirmTimerRef.current !== null) {
      window.clearTimeout(confirmTimerRef.current)
      confirmTimerRef.current = null
    }
  }, [])

  /**
   * 删除是两段式：第一次点击只把按钮切成「确认」，3 秒内再点才真正删除。
   * 计时器放在组件内，离开侧栏或超时都会自动复位，不会留下悬空的确认态。
   */
  const requestDelete = useCallback(
    (taskId: string): void => {
      if (confirmDeleteId !== taskId) {
        clearConfirmTimer()
        setConfirmDeleteId(taskId)
        confirmTimerRef.current = window.setTimeout(() => {
          setConfirmDeleteId((current) => (current === taskId ? null : current))
          confirmTimerRef.current = null
        }, DELETE_CONFIRM_MS)
        return
      }
      clearConfirmTimer()
      setConfirmDeleteId(null)
      void onDeleteTask(taskId)
    },
    [clearConfirmTimer, confirmDeleteId, onDeleteTask]
  )

  return (
    <aside className="sidebar" aria-label="线程与内核任务">
      <div className="sidebar-head">
        <div>
          <div className="panel-title">会话线程</div>
          <div className="panel-subtitle mono">
            {threadCountLabel(visibleThreads.length, threads, tasks)}
          </div>
        </div>
        <button
          type="button"
          className="button button-primary button-small"
          onClick={onNewThread}
        >
          新建
        </button>
      </div>

      <input
        className="sidebar-search"
        type="search"
        value={query}
        placeholder="搜索线程与内核任务"
        aria-label="搜索线程与内核任务"
        onChange={(event) => setQuery(event.target.value)}
      />

      <div className="thread-list scroll-fade-y">
        {visibleThreads.length === 0 ? (
          <div className="empty-state compact">
            {threads.length === 0
              ? '还没有会话。新建一条线程后，任务与审批都会挂在这条线上。'
              : '没有匹配的线程。'}
          </div>
        ) : (
          groupedThreads.map((group) => (
            <div key={group.label} className="thread-group">
              <div className="thread-group-label mono">{group.label}</div>
              {group.items.map((item) => (
                <button
                  key={item.thread_id}
                  type="button"
                  className={`thread-item ${
                    item.task_id === currentTaskId ? 'thread-item-active' : ''
                  }`}
                  onClick={() => onOpenTask(item.task_id)}
                  title={item.title}
                >
                  <span
                    className={`thread-dot task-dot-${item.status}`}
                    data-run={item.run_state}
                    aria-hidden="true"
                  />
                  <span className="thread-item-body">
                    <span className="thread-item-title">{item.title}</span>
                    {item.preview ? (
                      <span className="thread-preview">{item.preview}</span>
                    ) : null}
                    <span className="thread-item-meta mono">
                      <span>{formatRelativeTime(item.last_message_at)}</span>
                      <span>{item.message_count} 条</span>
                      <span>{item.engine === 'real' ? 'Live' : 'Mock'}</span>
                    </span>
                  </span>
                </button>
              ))}
            </div>
          ))
        )}
      </div>

      <button
        type="button"
        className="section-toggle"
        aria-expanded={kernelExpanded}
        onClick={() => setKernelExpanded((current) => !current)}
      >
        <span className="section-caret" aria-hidden="true">
          ›
        </span>
        内核任务
        <span className="section-count mono">{tasks.length}</span>
        <span className="section-note mono">
          {kernelExpanded ? '收起' : '展开'}
        </span>
      </button>

      {kernelExpanded ? (
        <div className="kernel-panel scroll-fade-y">
          {task && metrics ? (
            <div className="focus-card">
              <div className="focus-top">
                <span className={`focus-pulse focus-${task.task.status}`} />
                <span className="focus-title" title={task.task.title}>
                  {task.task.title}
                </span>
                <span className={`status-text status-${task.task.status}`}>
                  {statusLabel(task.task.status)}
                </span>
              </div>
              <div className="focus-progress">
                <span className="progress-track">
                  <span
                    className="progress-fill"
                    style={{ transform: `scaleX(${metrics.stepPercent / 100})` }}
                  />
                </span>
                <span className="focus-progress-label mono">
                  {metrics.stepDone}/{metrics.stepTotal} 步骤
                </span>
              </div>
              <div className="focus-metrics">
                <span className="focus-metric">
                  <b>{metrics.elapsed}</b>
                  <span>耗时</span>
                </span>
                <span className="focus-metric">
                  <b>{metrics.toolCalls}</b>
                  <span>工具</span>
                </span>
                <span className="focus-metric">
                  <b>{metrics.pending}</b>
                  <span>待审</span>
                </span>
                <span className="focus-metric">
                  <b>{metrics.runningNodes}</b>
                  <span>运行中</span>
                </span>
              </div>
            </div>
          ) : null}

          <div className="task-filters">
            {FILTERS.map(([value, label]) => (
              <button
                key={value}
                type="button"
                className={`task-filter ${
                  filter === value ? 'task-filter-active' : ''
                }`}
                onClick={() => setFilter(value)}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="task-list">
            {filteredTasks.length === 0 ? (
              <div className="empty-state compact">
                {tasks.length === 0
                  ? '还没有内核任务。'
                  : '当前筛选条件下没有任务。'}
              </div>
            ) : (
              filteredTasks.map((summary) => (
                <div
                  key={summary.task_id}
                  className={`task-card ${
                    summary.task_id === currentTaskId ? 'task-card-active' : ''
                  }`}
                >
                  {renamingTaskId === summary.task_id ? (
                    <div className="task-rename">
                      <input
                        className="task-rename-input"
                        value={renameDraft}
                        autoFocus
                        onChange={(event) => setRenameDraft(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') {
                            submitRename()
                          }
                          if (event.key === 'Escape') {
                            cancelRename()
                          }
                        }}
                      />
                      <button
                        type="button"
                        className="button button-primary button-small"
                        disabled={busy || renameDraft.trim().length === 0}
                        onClick={submitRename}
                      >
                        保存
                      </button>
                      <button
                        type="button"
                        className="button button-ghost button-small"
                        onClick={cancelRename}
                      >
                        取消
                      </button>
                    </div>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="task-card-main"
                        onClick={() => onOpenTask(summary.task_id)}
                      >
                        <span className="task-card-top">
                          <span
                            className={`task-dot task-dot-${summary.status}`}
                            data-run={threadById.get(summary.task_id)?.run_state}
                          />
                          <span className="task-card-title">
                            {summary.title}
                          </span>
                          <span
                            className={`task-badge task-badge-${summary.status}`}
                          >
                            {statusLabel(summary.status)}
                          </span>
                        </span>
                        {threadById.get(summary.task_id)?.preview ? (
                          <span className="task-preview">
                            {threadById.get(summary.task_id)?.preview}
                          </span>
                        ) : null}
                        <span
                          className="task-stage"
                          role="img"
                          aria-label={`阶段：${statusLabel(summary.status)}`}
                        >
                          {buildStages(
                            summary.status,
                            summary.badges.pending_approvals
                          ).map((stage) => (
                            <i
                              key={stage.key}
                              data-state={stage.state}
                              data-stage={stage.key}
                            />
                          ))}
                        </span>
                        <span className="task-card-metrics mono">
                          <span className="task-metric">
                            <Icon name="clock" size={11} />
                            {formatRelativeTime(summary.updated_at)}
                          </span>
                          <span className="task-metric">
                            <Icon name="branch" size={11} />
                            {summary.branch_count}
                          </span>
                          <span className="task-metric">
                            <Icon name="layers" size={11} />
                            {summary.badges.artifact_count}
                          </span>
                          {summary.badges.pending_approvals > 0 ? (
                            <span className="task-metric task-metric-alert">
                              <Icon name="alert" size={11} />
                              {summary.badges.pending_approvals}
                            </span>
                          ) : null}
                        </span>
                      </button>
                      <div className="task-card-actions">
                        <button
                          type="button"
                          className="task-action"
                          title="重命名任务"
                          onClick={() => startRename(summary)}
                        >
                          改
                        </button>
                        <button
                          type="button"
                          className={`task-action ${
                            confirmDeleteId === summary.task_id
                              ? 'task-action-danger'
                              : ''
                          }`}
                          title="删除任务"
                          onClick={() => requestDelete(summary.task_id)}
                        >
                          {confirmDeleteId === summary.task_id ? '确认' : '删'}
                        </button>
                      </div>
                    </>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      ) : null}

      <div className="sidebar-section-head">
        <span>Step 时间轴</span>
        <span className="section-count mono">
          {task ? Object.keys(task.step_tree.steps).length : 0}
        </span>
      </div>
      <div className="timeline-scroll">
        <StepTimeline
          task={task}
          loading={timelineLoading}
          selectedStepId={selectedStepId}
          onSelectStep={onSelectStep}
        />
      </div>
    </aside>
  )
}
