import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactElement
} from 'react'
import type {
  ArtifactKind,
  ArtifactReviewStatus,
  CoreEngineKind,
  PermissionPolicy,
  ThreadApprovalItem,
  ThreadDetail,
  ThreadTimelineItem
} from '@agent-demo/protocol'
import type { LiveStreamState } from '../lib/live-stream'
import { formatRelativeTime } from '../lib/view-model'
import { BootReadout } from './BootReadout'
import { Icon } from './icons'

export interface ThreadModelOption {
  route_id: string
  label: string
}

export interface ThreadLinkInfo {
  /** 桥接状态，来自 Main 的 status 事件 */
  state: string
  coreVersion: string | null
  workspaceRoot: string | null
  engine: string | null
  /** 最近一条运行时日志，连接期自检读数拿它作尾行 */
  lastLog: string | null
}

interface ThreadConversationProps {
  detail: ThreadDetail | null
  stream: LiveStreamState | null
  busy: boolean
  draft: string
  onDraftChange: (value: string) => void
  onSubmit: () => void
  onInterrupt: () => void
  permissionPolicy: PermissionPolicy
  onPermissionPolicyChange: (value: PermissionPolicy) => void
  engine: CoreEngineKind
  modelOptions: ThreadModelOption[]
  modelRouteId: string | null
  onModelRouteChange: (routeId: string) => void
  onApprove: (item: ThreadApprovalItem, decision: 'approve' | 'reject') => void
  onOpenArtifact: (artifactId: string) => void
  onOpenDiff?: () => void
  /** 未就绪时的握手事实，用于显示自检读数 */
  link?: ThreadLinkInfo
}

const TOOL_STATUS_LABEL: Record<'running' | 'completed' | 'failed', string> = {
  running: '执行中',
  completed: '完成',
  failed: '失败'
}

const ARTIFACT_KIND_LABEL: Record<ArtifactKind, string> = {
  code_diff: 'Diff',
  code_file: '代码',
  markdown_plan: '计划',
  review_report: '报告',
  terminal_output: '终端',
  image: '图片',
  other: '产物'
}

const REVIEW_STATUS_LABEL: Record<ArtifactReviewStatus, string> = {
  draft: '草稿',
  in_review: '待审查',
  changes_requested: '待修改',
  approved: '已通过',
  rejected: '已拒绝'
}

const ACTIVE_STATUSES = new Set([
  'queued',
  'planning',
  'running',
  'paused',
  'waiting_approval'
])

const SUGGESTIONS = [
  '把会话有效期改为可配置，并补一条作用域校验',
  '修复登录超时：先定位再改，不要动其他模块',
  '给 token 模块补单元测试，覆盖过期与越权'
]

/**
 * 对话时间线：完全由 thread.get 的真实时间线 + 实时事件驱动。
 * 工具卡、Diff 摘要、审批卡分别对应 tool.call.*、artifact.*、PendingPermission，
 * 组件自身不构造任何“看起来成功”的占位内容。
 *
 * 动效约定：
 * - 新消息用 `thread-enter` 做一次性上浮淡入（不重放历史条目）；
 * - 流式输出用 CSS 光标闪烁，不引入 JS 定时器；
 * - 展开/折叠走 grid-template-rows 过渡，避免 height:auto 的跳变。
 */
export function ThreadConversation(
  props: ThreadConversationProps
): ReactElement {
  const { detail, stream } = props
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const bottomRef = useRef<HTMLDivElement | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  // 贴底状态：只有用户本来就在底部时才自动跟随，否则流式输出会抢走阅读位置。
  const [pinned, setPinned] = useState(true)

  const items = detail?.items ?? []
  const running = detail ? ACTIVE_STATUSES.has(detail.thread.status) : false
  const streamText = stream && !stream.done ? stream.text : null

  useEffect(() => {
    if (!pinned) {
      return
    }
    bottomRef.current?.scrollIntoView({ block: 'end', behavior: 'smooth' })
  }, [items.length, streamText?.length, detail?.thread.thread_id, pinned])

  // 切到另一条线程时强制回到底部：新线程应当从最新处开始读。
  useEffect(() => {
    setPinned(true)
  }, [detail?.thread.thread_id])

  // 输入框自适应高度：上限 180px，超过后内部滚动，避免 composer 顶掉时间线。
  useEffect(() => {
    const element = textareaRef.current
    if (!element) {
      return
    }
    element.style.height = 'auto'
    element.style.height = `${Math.min(element.scrollHeight, 180)}px`
  }, [props.draft])

  const toggle = (itemId: string): void => {
    setExpanded((current) => {
      const next = new Set(current)
      if (next.has(itemId)) {
        next.delete(itemId)
      } else {
        next.add(itemId)
      }
      return next
    })
  }

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    props.onSubmit()
  }

  return (
    <div className="thread-view">
      <div className="thread-canvas">
      <div
        className="thread-scroll scroll-fade-y"
        onScroll={(event) => {
          const element = event.currentTarget
          const distance =
            element.scrollHeight - element.scrollTop - element.clientHeight
          // 96px ≈ 一行半：超过就认为用户在往上读历史
          const next = distance < 96
          // 同值直接返回，避免每次滚动事件都触发一次渲染
          setPinned((current) => (current === next ? current : next))
        }}
      >
        <div className="thread-stream">
          {!detail ? (
            <div className="thread-hero">
              {/* data-text 供 glitch 的两片伪元素复制显示 */}
              <span
                className="thread-hero-kicker mono glitch-mark"
                data-text="AGENT · CORE"
              >
                AGENT · CORE
              </span>
              <span className="thread-hero-title">今天要处理什么？</span>
              <span className="thread-hero-sub">
                每一步都可审计 · 写入前先问你
              </span>
              {props.link && props.link.state !== 'ready' ? (
                // Core 未就绪时把建议换成自检读数：此时发消息也发不出去，
                // 给建议是误导。读数只显示真实握手事实。
                <BootReadout
                  linkState={props.link.state}
                  coreVersion={props.link.coreVersion}
                  workspaceRoot={props.link.workspaceRoot}
                  engine={props.link.engine}
                  lastLog={props.link.lastLog}
                />
              ) : (
                <div className="thread-suggestions">
                  {SUGGESTIONS.map((text) => (
                    <button
                      key={text}
                      type="button"
                      className="suggestion"
                      onClick={() => {
                        props.onDraftChange(text)
                        textareaRef.current?.focus()
                      }}
                    >
                      {text}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : items.length === 0 && !streamText ? (
            <div className="empty-state thread-empty">
              <span className="thread-empty-mark">
                <Icon name="activity" size={18} />
              </span>
              <span className="empty-title">等待执行事件</span>
              <span className="empty-hint">
                消息、工具卡与产物都会在 Core 真实产生事件后出现。
              </span>
            </div>
          ) : (
            <>
              {items.map((item) => renderItem(item))}
              {streamText ? (
                <div className="thread-msg thread-msg-assistant thread-enter">
                  <div className="thread-msg-head">
                    <span className="thread-msg-role">Agent</span>
                    <span className="thread-msg-state mono">
                      <span className="thread-stream-dot" aria-hidden="true" />
                      流式输出中
                    </span>
                  </div>
                  <div className="thread-msg-body">
                    {streamText}
                    <span className="thread-cursor" aria-hidden="true" />
                  </div>
                </div>
              ) : null}
            </>
          )}
          <div ref={bottomRef} />
        </div>
      </div>

      {!pinned && detail ? (
        <button
          type="button"
          className="thread-jump"
          onClick={() => setPinned(true)}
          title="滚回最新内容"
        >
          <Icon name="chevron" size={11} />
          <span>回到最新</span>
        </button>
      ) : null}
      </div>

      <form className="composer" onSubmit={handleSubmit}>
        <div className="composer-box">
          <textarea
            ref={textareaRef}
            className="composer-input"
            rows={2}
            value={props.draft}
            onChange={(event) => props.onDraftChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault()
                props.onSubmit()
              }
            }}
            placeholder={
              detail ? '继续这条线程…' : '描述目标，Enter 发送，Shift+Enter 换行'
            }
            aria-label="任务描述"
          />
          <div className="composer-bar">
            <label className="composer-pill" title="权限策略决定危险操作是否挂起审批">
              <span className="composer-pill-key">权限</span>
              <select
                value={props.permissionPolicy}
                onChange={(event) =>
                  props.onPermissionPolicyChange(
                    event.target.value as PermissionPolicy
                  )
                }
                aria-label="权限策略"
              >
                <option value="ask">ask</option>
                <option value="auto_safe">auto_safe</option>
                <option value="readonly">readonly</option>
              </select>
            </label>
            <label
              className="composer-pill"
              title={
                props.engine === 'real'
                  ? '真实 Reasoner 的模型由 Codex CLI 当前会话决定'
                  : 'Mock 引擎的模型路由'
              }
            >
              <span className="composer-pill-key">路由</span>
              <select
                value={props.modelRouteId ?? ''}
                disabled={
                  props.engine === 'real' || props.modelOptions.length === 0
                }
                onChange={(event) =>
                  props.onModelRouteChange(event.target.value)
                }
                aria-label="模型路由"
              >
                {props.modelOptions.length === 0 ? (
                  <option value="">默认</option>
                ) : (
                  props.modelOptions.map((option) => (
                    <option key={option.route_id} value={option.route_id}>
                      {option.label}
                    </option>
                  ))
                )}
              </select>
            </label>
            {detail ? (
              <span className="composer-meta mono">
                {detail.thread.engine === 'real' ? 'Live' : 'Mock'} ·{' '}
                {detail.thread.status}
              </span>
            ) : null}
            <span className="composer-spacer" />
            {running ? (
              <button
                type="button"
                className="composer-stop"
                disabled={props.busy}
                onClick={props.onInterrupt}
                aria-label="停止当前轮次"
              >
                <span className="composer-stop-square" aria-hidden="true" />
              </button>
            ) : null}
            <button
              type="submit"
              className="composer-send"
              disabled={props.busy || props.draft.trim().length === 0}
              aria-label={detail ? '发送' : '新建会话'}
              title={detail ? '发送' : '新建会话'}
            >
              <span aria-hidden="true">↑</span>
            </button>
          </div>
        </div>
        <div className="composer-hint mono">
          {detail
            ? 'Enter 发送 · Shift+Enter 换行'
            : 'Enter 创建会话 · Shift+Enter 换行'}
          {props.busy ? ' · 正在同步 Core' : ''}
        </div>
      </form>
    </div>
  )

  function renderItem(item: ThreadTimelineItem): ReactElement {
    switch (item.kind) {
      case 'message':
        return (
          <div
            key={item.item_id}
            className={`thread-msg thread-msg-${item.role} thread-enter`}
          >
            {item.role !== 'user' ? (
              <div className="thread-msg-head">
                <span className="thread-msg-role">Agent</span>
                {item.model ? (
                  <span className="thread-msg-model mono">
                    {item.model.model_name}
                  </span>
                ) : null}
                <span className="thread-msg-time mono">
                  {formatRelativeTime(item.created_at)}
                </span>
              </div>
            ) : null}
            <div className="thread-msg-body">{item.text}</div>
            {item.role === 'user' ? (
              <span className="thread-msg-time mono thread-msg-time-user">
                {formatRelativeTime(item.created_at)}
              </span>
            ) : null}
          </div>
        )

      case 'tool_call': {
        const open = expanded.has(item.item_id)
        return (
          <div
            key={item.item_id}
            className={`thread-tool thread-tool-${item.status} thread-enter`}
          >
            <button
              type="button"
              className="thread-tool-head"
              onClick={() => toggle(item.item_id)}
              aria-expanded={open}
            >
              <span className="thread-tool-icon" aria-hidden="true">
                {item.status === 'running' ? (
                  <span className="spin" />
                ) : item.status === 'failed' ? (
                  <Icon name="close" size={11} />
                ) : (
                  <Icon name="check" size={11} />
                )}
              </span>
              <span className="thread-tool-name mono">{item.tool_name}</span>
              <span className="thread-tool-cmd mono">{item.command}</span>
              {item.diff_stats ? (
                <span className="thread-diff-stat mono">
                  <span className="diff-add">+{item.diff_stats.additions}</span>{' '}
                  <span className="diff-del">−{item.diff_stats.deletions}</span>
                </span>
              ) : null}
              <span className={`thread-tool-status status-${item.status}`}>
                {TOOL_STATUS_LABEL[item.status]}
              </span>
              <span className={`thread-tool-chevron ${open ? 'open' : ''}`}>
                <Icon name="chevron" size={11} />
              </span>
            </button>
            <div className={`thread-tool-fold ${open ? 'open' : ''}`}>
              <pre className="thread-tool-output">
                {item.output ?? '（该工具调用没有输出）'}
              </pre>
            </div>
          </div>
        )
      }

      case 'artifact':
        return (
          <button
            key={item.item_id}
            type="button"
            className="thread-artifact thread-enter"
            onClick={() => props.onOpenArtifact(item.artifact_id)}
          >
            <span className="thread-artifact-pm" aria-hidden="true">
              ±
            </span>
            <span className="thread-artifact-main">
              <span className="thread-artifact-title">{item.title}</span>
              <span className="thread-artifact-meta mono">
                {ARTIFACT_KIND_LABEL[item.artifact_kind]}
                {item.diff_stats
                  ? ` · +${item.diff_stats.additions} −${item.diff_stats.deletions}`
                  : ''}
              </span>
            </span>
            <span
              className={`thread-artifact-review review-${item.review_status}`}
            >
              {REVIEW_STATUS_LABEL[item.review_status]}
            </span>
          </button>
        )

      case 'approval':
        return (
          <div
            key={item.item_id}
            className={`thread-gate risk-${item.action.risk} thread-enter`}
          >
            <span className="thread-gate-kicker mono">
              PERMISSION · {item.action.risk.toUpperCase()} ·{' '}
              {item.action.action_type}
            </span>
            <span className="thread-gate-title">
              {item.action.description}
            </span>
            <span className="thread-gate-meta mono">{item.action.target}</span>
            <div className="thread-gate-actions">
              <button
                type="button"
                className="button button-primary button-small"
                disabled={props.busy}
                onClick={() => props.onApprove(item, 'approve')}
              >
                批准
              </button>
              <button
                type="button"
                className="button button-danger button-small"
                disabled={props.busy}
                onClick={() => props.onApprove(item, 'reject')}
              >
                拒绝
              </button>
              {props.onOpenDiff ? (
                <button
                  type="button"
                  className="button button-ghost button-small"
                  onClick={props.onOpenDiff}
                >
                  查看 Diff
                </button>
              ) : null}
            </div>
          </div>
        )

      default:
        // 未知 item kind：静默忽略，保证协议扩展时旧客户端不崩。
        return <span key={String(item)} />
    }
  }
}
