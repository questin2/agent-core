import { useEffect, useRef, useState, type ReactElement } from 'react'
import type {
  Artifact,
  BreakpointConfig,
  JsonObject,
  NodeResumeAction,
  PendingPermission,
  TopologyNode,
  TopologyNodeType,
  TopologySnapshot
} from '@agent-demo/protocol'
import {
  buildTopologyForest,
  formatClock,
  formatDuration,
  modelBadgeText,
  nodeTypeLabel,
  statusLabel,
  truncateId,
  type TopologyForestNode
} from '../lib/view-model'

interface TopologyFlowProps {
  topology: TopologySnapshot
  artifacts: Artifact[]
  breakpoints: BreakpointConfig[]
  isHistorical: boolean
  busy: boolean
  collapsedNodeIds: Set<string>
  onToggleNode: (nodeId: string) => void
  onToggleBreakpoint: (nodeType: TopologyNodeType) => Promise<void>
  onResume: (node: TopologyNode, action: NodeResumeAction) => Promise<void>
  /** 点击「详情」时把右侧面板定位到该节点对应的 Step。 */
  onInspectNode: (node: TopologyNode) => void
}

const NODE_GLYPH: Record<TopologyNode['node_type'], string> = {
  plan: 'P',
  agent: 'A',
  sub_agent: 'S',
  tool: 'T',
  hook: 'H',
  review: 'R'
}

export function TopologyFlow({
  topology,
  artifacts,
  breakpoints,
  isHistorical,
  busy,
  collapsedNodeIds,
  onToggleNode,
  onToggleBreakpoint,
  onResume,
  onInspectNode
}: TopologyFlowProps): ReactElement {
  const forest = buildTopologyForest(topology.nodes)
  // 节点编号按执行顺序（前序遍历）分配，让执行流有可引用的序号。
  const indexByNodeId = new Map<string, number>()
  const assignIndex = (nodes: TopologyForestNode[]): void => {
    for (const item of nodes) {
      indexByNodeId.set(item.node.node_id, indexByNodeId.size + 1)
      assignIndex(item.children)
    }
  }
  assignIndex(forest)
  const artifactTitleById = new Map(
    artifacts.map((artifact) => [artifact.artifact_id, artifact.title])
  )
  const scrolledPauseRef = useRef<Set<string>>(new Set())

  useEffect(() => {
    if (isHistorical) {
      return
    }
    const paused = topology.nodes.find(
      (node) =>
        node.status === 'paused' &&
        node.pause &&
        !scrolledPauseRef.current.has(`${node.node_id}:${node.pause.pause_id}`)
    )
    if (!paused || !paused.pause) {
      return
    }
    scrolledPauseRef.current.add(`${paused.node_id}:${paused.pause.pause_id}`)
    window.requestAnimationFrame(() => {
      document
        .getElementById(`flow-node-${paused.node_id}`)
        ?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    })
  }, [isHistorical, topology.nodes])

  if (forest.length === 0) {
    return (
      <div className="empty-state">
        当前 Step 还没有拓扑节点。任务开始执行后，Plan / Sub-Agent / Tool
        节点会按层级出现在这里。
      </div>
    )
  }

  const renderNode = (treeNode: TopologyForestNode): ReactElement => {
    const { node } = treeNode
    const collapsed = collapsedNodeIds.has(node.node_id)
    const hasBreakpoint = breakpoints.some(
      (breakpoint) =>
        breakpoint.enabled &&
        ((breakpoint.target.type === 'node_type' &&
          breakpoint.target.node_type === node.node_type) ||
          (breakpoint.target.type === 'node' &&
            breakpoint.target.node_id === node.node_id))
    )

    const index = indexByNodeId.get(node.node_id) ?? 0
    const running = node.status === 'running'
    const progress = running ? node.progress : null
    const progressPercent =
      progress && progress.total && progress.total > 0
        ? Math.min(100, Math.round((progress.current / progress.total) * 100))
        : null

    return (
      <div
        key={node.node_id}
        id={`flow-node-${node.node_id}`}
        className={`flow-node flow-node-${node.status}`}
        data-state={node.status}
      >
        <div
          className={`flow-card flow-type-${node.node_type} flow-status-${node.status}`}
        >
          <div
            className="flow-head"
            role="button"
            tabIndex={0}
            onClick={() => onToggleNode(node.node_id)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                onToggleNode(node.node_id)
              }
            }}
            title={collapsed ? '展开节点' : '折叠节点'}
          >
            <span className="flow-chevron">{collapsed ? '▸' : '▾'}</span>
            <span className="flow-index" data-state={node.status}>
              {String(index).padStart(2, '0')}
            </span>
            <span className={`flow-icon icon-${node.node_type}`}>
              {NODE_GLYPH[node.node_type] ?? '·'}
            </span>
            <span className="flow-head-text">
              <span className="flow-title">
                {node.title}
                <span className="flow-type">{nodeTypeLabel(node.node_type)}</span>
              </span>
              <span className="flow-summary">
                {node.summary ?? nodeTypeLabel(node.node_type)}
              </span>
            </span>
            <span className="flow-meta">
              {node.model ? (
                <span className="flow-model" title={modelBadgeText(node.model)}>
                  {node.model.model_name}
                </span>
              ) : null}
              <span className="flow-duration mono">{formatDuration(node)}</span>
              <span className="flow-state">
                <span className="flow-state-dot" data-state={node.status} />
                <span className={`status-chip status-${node.status}`}>
                  {statusLabel(node.status)}
                </span>
              </span>
              <button
                type="button"
                className="flow-inspect"
                title="在右侧查看该节点的 Step 详情"
                onClick={(event) => {
                  event.stopPropagation()
                  onInspectNode(node)
                }}
              >
                详情
              </button>
              <button
                type="button"
                className={`breakpoint-chip ${
                  hasBreakpoint ? 'breakpoint-chip-on' : ''
                }`}
                title={
                  hasBreakpoint
                    ? `取消 ${node.node_type} 类型断点`
                    : `在 ${node.node_type} 类型节点暂停`
                }
                onClick={(event) => {
                  event.stopPropagation()
                  void onToggleBreakpoint(node.node_type)
                }}
              >
                {hasBreakpoint ? '断点已开' : '断点'}
              </button>
            </span>
          </div>

          {running ? (
            <div
              className={`flow-runbar ${
                progressPercent === null ? 'flow-runbar-indeterminate' : ''
              }`}
              aria-hidden="true"
            >
              <span
                className="flow-runbar-fill"
                style={
                  progressPercent === null
                    ? undefined
                    : { transform: `scaleX(${progressPercent / 100})` }
                }
              />
            </div>
          ) : null}

          {!collapsed ? (
            <div className="flow-body">
              {node.plan ? (
                <div className="plan-list">
                  {node.plan.items.map((item) => (
                    <div
                      key={item.item_id}
                      className={`plan-item plan-${item.status}`}
                    >
                      <span className="plan-dot" />
                      <span className="plan-text">
                        <span className="plan-title">{item.title}</span>
                        {item.detail ? (
                          <span className="plan-detail">{item.detail}</span>
                        ) : null}
                      </span>
                      <span className="plan-status">
                        {statusLabel(item.status)}
                      </span>
                    </div>
                  ))}
                </div>
              ) : null}

              {node.agent ? (
                <div className="agent-box">
                  <span className="agent-name">{node.agent.name}</span>
                  <span className="agent-role">{node.agent.role}</span>
                  {node.agent.goal ? (
                    <span className="agent-goal">{node.agent.goal}</span>
                  ) : null}
                </div>
              ) : null}

              {node.tool_call ? (
                <div className="tool-box">
                  <div className="tool-line">
                    <span className="tool-name">
                      {node.tool_call.tool_name}
                    </span>
                    <span className="tool-kind">{node.tool_call.kind}</span>
                    {node.tool_call.requires_approval ? (
                      <span className="chip chip-approval">需要审批</span>
                    ) : null}
                  </div>
                  <pre className="code-block">
                    {JSON.stringify(node.tool_call.arguments, null, 2)}
                  </pre>
                </div>
              ) : null}

              {node.review ? (
                <div className={`review-box verdict-${node.review.verdict}`}>
                  <div className="review-head">
                    <span className="review-verdict">
                      {node.review.verdict}
                    </span>
                    <span className="review-summary">
                      {node.review.summary}
                    </span>
                  </div>
                  {node.review.findings.length > 0 ? (
                    <div className="review-findings">
                      {node.review.findings.map((finding) => (
                        <div
                          key={finding.finding_id}
                          className={`review-finding finding-${finding.severity}`}
                        >
                          <span className="finding-title">
                            {finding.title}
                          </span>
                          {finding.detail ? (
                            <span className="finding-detail">
                              {finding.detail}
                            </span>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {node.hook ? (
                <pre className="code-block">
                  {JSON.stringify(node.hook, null, 2)}
                </pre>
              ) : null}

              {node.error ? (
                <div className="node-error">
                  <span className="node-error-code">{node.error.code}</span>
                  <span className="node-error-message">{node.error.message}</span>
                </div>
              ) : null}

              {node.pause ? (
                <div className="gate">
                  {node.pause.approval ? (
                    <ApprovalGate
                      node={node}
                      approval={node.pause.approval}
                      interactive={!isHistorical && node.status === 'paused'}
                      busy={busy}
                      onResume={onResume}
                    />
                  ) : (
                    <BreakpointGate
                      node={node}
                      interactive={!isHistorical && node.status === 'paused'}
                      busy={busy}
                      onResume={onResume}
                    />
                  )}
                </div>
              ) : null}

              {node.artifact_ids.length > 0 ? (
                <div className="node-artifacts">
                  <span className="node-artifacts-label">产物</span>
                  {node.artifact_ids.map((artifactId) => (
                    <span key={artifactId} className="chip chip-artifact">
                      {artifactTitleById.get(artifactId) ??
                        truncateId(artifactId)}
                    </span>
                  ))}
                </div>
              ) : null}

              <div className="flow-foot">
                <span>开始 {formatClock(node.started_at)}</span>
                <span>结束 {formatClock(node.completed_at)}</span>
                <span className="mono">{truncateId(node.node_id, 14)}</span>
              </div>
            </div>
          ) : null}
        </div>

        {!collapsed && treeNode.children.length > 0 ? (
          <div className="flow-children">
            {treeNode.children.map((child) => renderNode(child))}
          </div>
        ) : null}
      </div>
    )
  }

  return <div className="flow">{forest.map((node) => renderNode(node))}</div>
}

function ApprovalGate({
  node,
  approval,
  interactive,
  busy,
  onResume
}: {
  node: TopologyNode
  approval: PendingPermission
  interactive: boolean
  busy: boolean
  onResume: (node: TopologyNode, action: NodeResumeAction) => Promise<void>
}): ReactElement {
  const [modifyOpen, setModifyOpen] = useState(false)
  const [draft, setDraft] = useState(() =>
    JSON.stringify(approval.action.arguments ?? {}, null, 2)
  )
  const [localError, setLocalError] = useState<string | null>(null)

  const submitModify = async (): Promise<void> => {
    setLocalError(null)
    let parsed: JsonObject
    try {
      const value = draft.trim().length > 0 ? JSON.parse(draft) : {}
      if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new Error('参数必须是 JSON 对象')
      }
      parsed = value as JsonObject
    } catch (error) {
      setLocalError(error instanceof Error ? error.message : 'JSON 解析失败')
      return
    }

    await onResume(node, {
      type: 'modify',
      modified_params: parsed,
      modified_prompt: null,
      reason: '用户在拓扑流中修改参数后继续'
    })
  }

  return (
    <>
      <div className="gate-head">
        <span className="gate-title">
          {interactive ? '等待你的审批' : '审批节点'}
        </span>
        <span className={`gate-risk risk-${approval.action.risk}`}>
          {approval.action.risk}
        </span>
      </div>
      <div className="gate-grid">
        <span>动作</span>
        <span className="mono">{approval.action.action_type}</span>
        <span>目标</span>
        <span className="mono">{approval.action.target}</span>
        <span>策略</span>
        <span>{approval.policy}</span>
        <span>原因</span>
        <span>{approval.reason}</span>
      </div>

      {approval.preview?.diff ? (
        <div className="gate-diff">
          <span className="mono">{approval.preview.diff.file_path}</span>
          <span className="diff-add">
            +{approval.preview.diff.stats.additions}
          </span>
          <span className="diff-del">
            -{approval.preview.diff.stats.deletions}
          </span>
          <span>{approval.preview.diff.hunks.length} hunks</span>
        </div>
      ) : null}

      {interactive ? (
        <>
          <div className="gate-actions">
            <button
              type="button"
              className="button button-primary"
              disabled={busy}
              onClick={() =>
                void onResume(node, { type: 'approve', remember: null })
              }
            >
              批准
            </button>
            <button
              type="button"
              className="button button-danger"
              disabled={busy}
              onClick={() =>
                void onResume(node, {
                  type: 'reject',
                  reason: '用户在拓扑流中拒绝'
                })
              }
            >
              拒绝
            </button>
            <button
              type="button"
              className="button button-ghost"
              disabled={busy}
              onClick={() => setModifyOpen((open) => !open)}
            >
              {modifyOpen ? '收起参数' : '修改参数后继续'}
            </button>
          </div>

          {modifyOpen ? (
            <div className="gate-modify">
              <textarea
                className="textarea code-textarea"
                rows={5}
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                spellCheck={false}
              />
              {localError ? (
                <div className="gate-error">{localError}</div>
              ) : null}
              <div className="gate-actions">
                <button
                  type="button"
                  className="button button-primary"
                  disabled={busy}
                  onClick={() => void submitModify()}
                >
                  应用参数并继续
                </button>
              </div>
            </div>
          ) : null}
        </>
      ) : (
        <div className="gate-note">
          该审批位于历史快照或已结束，无法再次操作。
        </div>
      )}
    </>
  )
}

function BreakpointGate({
  node,
  interactive,
  busy,
  onResume
}: {
  node: TopologyNode
  interactive: boolean
  busy: boolean
  onResume: (node: TopologyNode, action: NodeResumeAction) => Promise<void>
}): ReactElement {
  return (
    <>
      <div className="gate-head">
        <span className="gate-title">
          {interactive ? '命中断点' : '断点节点'}
        </span>
        <span className="chip chip-approval">breakpoint</span>
      </div>
      <div className="gate-grid">
        <span>暂停</span>
        <span className="mono">{node.pause?.pause_id ?? '—'}</span>
        <span>消息</span>
        <span>{node.pause?.message ?? '—'}</span>
      </div>
      {interactive ? (
        <div className="gate-actions">
          <button
            type="button"
            className="button button-primary"
            disabled={busy}
            onClick={() => void onResume(node, { type: 'continue' })}
          >
            继续执行
          </button>
          <button
            type="button"
            className="button button-danger"
            disabled={busy}
            onClick={() =>
              void onResume(node, {
                type: 'reject',
                reason: '用户在断点处终止'
              })
            }
          >
            终止任务
          </button>
        </div>
      ) : (
        <div className="gate-note">该断点已结束。</div>
      )}
    </>
  )
}
