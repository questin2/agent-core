import type { CSSProperties, ReactElement } from 'react'
import { useRef, useState } from 'react'
import type {
  NodeResumeAction,
  RuntimeLogEntry,
  StepStatePreview,
  TaskDetail
} from '@agent-demo/protocol'
import type { LiveStreamState } from '../lib/live-stream'
import { PANEL_WIDTH, clampPanelWidth } from '../lib/panel-width'
import { ArtifactReviewPanel } from './ArtifactReviewPanel'
import { DiffTab } from './DiffTab'
import { FileApprovalPanel } from './FileApprovalPanel'
import { LiveConsole } from './LiveConsole'
import { StepInspector } from './StepInspector'
import { StreamingOutput } from './StreamingOutput'
import { Icon } from './icons'

export type RightTab =
  | 'diff'
  | 'artifacts'
  | 'approvals'
  | 'step'
  | 'terminal'

/** 宽度常量与钳制住在 lib/panel-width，这里只做转发，避免调用方改 import 路径。 */
export { PANEL_WIDTH, clampPanelWidth }

interface RightPanelProps {
  task: TaskDetail | null
  tab: RightTab
  onTabChange: (tab: RightTab) => void
  busy: boolean
  preview: StepStatePreview | null
  logs: RuntimeLogEntry[]
  stream: LiveStreamState | null
  running: boolean
  onFork: (stepId: string, overridePrompt: string | null) => Promise<void>
  onBackToLive: () => void
  onTaskChanged: () => Promise<void>
  onExpandLogs: () => void
  onClearLogs: () => void
  onClose: () => void
  width: number
  onWidthChange: (width: number) => void
  onWidthCommit: (width: number) => void
}

/**
 * 右侧面板：Diff / 产物 / 审批 / Step / 终端 五视图共用一条纵向轨道。
 * 面板本身不持有业务状态，切换与关闭状态由 App 统一管理，
 * 这样快捷键（Ctrl+J）与按钮点击的行为保持一致。
 */
export function RightPanel({
  task,
  tab,
  onTabChange,
  busy,
  preview,
  logs,
  stream,
  running,
  onFork,
  onBackToLive,
  onTaskChanged,
  onExpandLogs,
  onClearLogs,
  onClose,
  width,
  onWidthChange,
  onWidthCommit
}: RightPanelProps): ReactElement {
  const artifactCount = task?.artifacts.length ?? 0
  const openComments = task?.task.badges.open_review_comments ?? 0
  const pendingApprovals = task?.task.badges.pending_approvals ?? 0

  // 拖拽改宽：拖动过程只更新内存宽度，松手才落 localStorage，
  // 避免每次 pointermove 都写盘（拖一次会触发上百次）。
  const dragRef = useRef<{
    startX: number
    startWidth: number
    lastWidth?: number
  } | null>(null)
  const [dragging, setDragging] = useState(false)

  const tabs: Array<{ id: RightTab; label: string; badge?: number }> = [
    { id: 'diff', label: 'Diff' },
    { id: 'artifacts', label: '产物', badge: artifactCount },
    { id: 'approvals', label: '审批', badge: pendingApprovals },
    { id: 'step', label: 'Step' },
    { id: 'terminal', label: '终端' }
  ]

  return (
    <aside
      className="right-panel"
      aria-label="变更与运行时"
      style={{ '--panel-w': `${width}px` } as CSSProperties}
      data-resizing={dragging ? 'true' : undefined}
    >
      <div
        className="panel-resizer"
        role="separator"
        aria-orientation="vertical"
        aria-label="拖动调整面板宽度"
        aria-valuenow={width}
        aria-valuemin={PANEL_WIDTH.min}
        aria-valuemax={PANEL_WIDTH.max}
        onPointerDown={(event) => {
          event.preventDefault()
          event.currentTarget.setPointerCapture(event.pointerId)
          dragRef.current = { startX: event.clientX, startWidth: width }
          setDragging(true)
        }}
        onPointerMove={(event) => {
          const drag = dragRef.current
          if (!drag) {
            return
          }
          drag.lastWidth = clampPanelWidth(
            drag.startWidth - (event.clientX - drag.startX)
          )
          onWidthChange(drag.lastWidth)
        }}
        onPointerUp={(event) => {
          const drag = dragRef.current
          if (!drag) {
            return
          }
          dragRef.current = null
          setDragging(false)
          event.currentTarget.releasePointerCapture(event.pointerId)
          onWidthCommit(clampPanelWidth(drag.lastWidth ?? width))
        }}
        onPointerCancel={() => {
          dragRef.current = null
          setDragging(false)
        }}
        onDoubleClick={() => onWidthCommit(PANEL_WIDTH.fallback)}
      />
      <div className="right-panel-head">
        <span className="right-panel-title mono">变更与运行时</span>
        <span className="right-panel-sub mono">
          {openComments > 0 ? `${openComments} 条未解决评论` : '实时同步'}
        </span>
        <span className="right-panel-spacer" />
        <button
          type="button"
          className="icon-btn"
          onClick={onClose}
          aria-label="关闭面板（Ctrl+J）"
          title="关闭面板（Ctrl+J）"
        >
          <Icon name="close" size={13} />
        </button>
      </div>

      <div className="right-tabs" role="tablist" aria-label="面板视图">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            className={`right-tab ${tab === item.id ? 'right-tab-active' : ''}`}
            onClick={() => onTabChange(item.id)}
          >
            {item.label}
            {item.badge !== undefined && item.badge > 0 ? (
              <span className="tab-badge">{item.badge}</span>
            ) : null}
          </button>
        ))}
      </div>

      {/* key 绑页签：换页时容器重挂载，淡入动画每页只播一次，不随父级重渲染空转。 */}
      <div className="right-tab-body" key={tab}>
        {tab === 'terminal' ? (
          <div className="terminal-view hud-frame">
            <LiveConsole
              logs={logs}
              live={running}
              onExpand={onExpandLogs}
              onClear={onClearLogs}
            />
            <StreamingOutput stream={stream} />
          </div>
        ) : !task ? (
          <div className="empty-state">
            <span className="empty-title">还没有选中线程</span>
            <span className="empty-hint">
              选中会话后，这里会显示 Diff、产物审查、文件审批与 Step 快照。
            </span>
          </div>
        ) : tab === 'diff' ? (
          <DiffTab
            task={task}
            onTaskChanged={onTaskChanged}
            onOpenArtifacts={() => onTabChange('artifacts')}
          />
        ) : tab === 'artifacts' ? (
          <ArtifactReviewPanel task={task} onTaskChanged={onTaskChanged} />
        ) : tab === 'approvals' ? (
          <FileApprovalPanel task={task} />
        ) : (
          <StepInspector
            task={task}
            preview={preview}
            busy={busy}
            onFork={onFork as (stepId: string, overridePrompt: string | null) => Promise<void>}
            onBackToLive={onBackToLive}
          />
        )}
      </div>
    </aside>
  )
}

export type { NodeResumeAction }
