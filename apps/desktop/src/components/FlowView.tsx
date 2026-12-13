import type { ReactElement } from 'react'
import type {
  NodeResumeAction,
  TaskDetail,
  TopologyNode,
  TopologyNodeType,
  TopologySnapshot
} from '@agent-demo/protocol'
import type { LiveMetrics, Stage } from '../lib/app-view'
import type { LiveStreamState } from '../lib/live-stream'
import { Icon } from './icons'
import { StreamingOutput } from './StreamingOutput'
import { TopologyFlow } from './TopologyFlow'

interface FlowViewProps {
  task: TaskDetail | null
  topology: TopologySnapshot | null
  stages: Stage[]
  metrics: LiveMetrics | null
  isHistorical: boolean
  busy: boolean
  collapsedNodeIds: Set<string>
  stream: LiveStreamState | null
  onToggleNode: (nodeId: string) => void
  onToggleBreakpoint: (nodeType: TopologyNodeType) => Promise<void>
  onResume: (node: TopologyNode, action: NodeResumeAction) => Promise<void>
  onInspectNode: (node: TopologyNode) => void
}

/**
 * 拓扑视图：阶段链 + 指标条 + 执行流 + 流式输出。
 *
 * 与对话视图共用同一份 task 数据，但只读——所有副作用动作
 * （断点、恢复、分叉）仍然由 App 统一发起，视图本身不碰 RPC。
 */
export function FlowView({
  task,
  topology,
  stages,
  metrics,
  isHistorical,
  busy,
  collapsedNodeIds,
  stream,
  onToggleNode,
  onToggleBreakpoint,
  onResume,
  onInspectNode
}: FlowViewProps): ReactElement {
  return (
    <div className="flow-view">
      {task && stages.length > 0 ? (
        <div className="flow-stages" aria-label="任务阶段链">
          {stages.map((stage, index) => (
            <span
              key={stage.key}
              className="flow-stage"
              data-state={stage.state}
              data-key={stage.key}
            >
              <span className="flow-stage-node">
                {stage.state === 'done' ? (
                  <Icon name="check" size={9} />
                ) : stage.state === 'error' ? (
                  <Icon name="close" size={9} />
                ) : (
                  <span className="flow-stage-dot" />
                )}
              </span>
              <span className="flow-stage-label">{stage.label}</span>
              {index < stages.length - 1 ? (
                <span className="flow-stage-line" aria-hidden="true" />
              ) : null}
            </span>
          ))}
        </div>
      ) : null}

      {isHistorical ? (
        <div className="mode-banner">
          正在查看历史 Step 的拓扑快照，执行流为只读。点击「回到实时」查看当前分支。
        </div>
      ) : null}

      {task && metrics ? (
        <div className="flow-metrics">
          <span className="flow-metric">
            <span className="metric-key">耗时</span>
            <span className="metric-val mono">{metrics.elapsed}</span>
          </span>
          <span className="flow-metric">
            <span className="metric-key">节点</span>
            <span className="metric-val mono">{metrics.nodeTotal}</span>
          </span>
          <span className="flow-metric">
            <span className="metric-key">运行中</span>
            <span className="metric-val mono">{metrics.runningNodes}</span>
          </span>
          <span className="flow-metric">
            <span className="metric-key">工具调用</span>
            <span className="metric-val mono">{metrics.toolCalls}</span>
          </span>
          <span className="flow-metric">
            <span className="metric-key">待审批</span>
            <span className="metric-val mono">{metrics.pending}</span>
          </span>
          <span className="flow-metric">
            <span className="metric-key">产物</span>
            <span className="metric-val mono">{task.artifacts.length}</span>
          </span>
        </div>
      ) : null}

      <div className="flow-scroll">
        {task && topology ? (
          <TopologyFlow
            topology={topology}
            artifacts={task.artifacts}
            breakpoints={task.breakpoints}
            isHistorical={isHistorical}
            busy={busy}
            collapsedNodeIds={collapsedNodeIds}
            onToggleNode={onToggleNode}
            onToggleBreakpoint={onToggleBreakpoint}
            onResume={onResume}
            onInspectNode={onInspectNode}
          />
        ) : (
          <div className="empty-state">
            <span className="empty-title">还没有可展示的执行流</span>
            <span className="empty-hint">
              创建或选择一个任务后，Plan → Sub-Agent → Tool Call
              的层级链路会按执行顺序出现在这里。
            </span>
          </div>
        )}
      </div>

      <StreamingOutput stream={stream} />
    </div>
  )
}
