import type { ReactElement } from 'react'
import type { TaskDetail } from '@agent-demo/protocol'
import {
  branchColor,
  branchName,
  buildStepForest,
  formatClock,
  statusLabel,
  stepKindLabel,
  type StepForestNode
} from '../lib/view-model'
import { TimelineSkeleton } from './TimelineSkeleton'

interface StepTimelineProps {
  task: TaskDetail | null
  /** 任务详情加载中：展示与真实行等高的骨架屏。 */
  loading?: boolean
  selectedStepId: string | null
  onSelectStep: (stepId: string) => void
}

const STEP_GLYPH: Record<StepForestNode['step']['kind'], string> = {
  user_input: 'U',
  plan: 'P',
  agent: 'A',
  sub_agent: 'S',
  tool: 'T',
  hook: 'H',
  review: 'R',
  approval: '!',
  artifact_revision: 'D',
  checkpoint: 'C'
}

export function StepTimeline({
  task,
  loading = false,
  selectedStepId,
  onSelectStep
}: StepTimelineProps): ReactElement {
  if (loading) {
    return <TimelineSkeleton rows={5} />
  }

  if (!task) {
    return (
      <div className="empty-state compact">
        选择任务后显示 Step 时间轴树。
      </div>
    )
  }

  const forest = buildStepForest(task.step_tree)
  const activeBranchId = task.step_tree.active_branch_id

  const renderNode = (node: StepForestNode): ReactElement => {
    const { step } = node
    const branch = task.step_tree.branches[step.branch_id]
    const isSelected = selectedStepId === step.step_id
    const isHead =
      task.step_tree.active_step_ids_by_branch[step.branch_id] === step.step_id
    const isActiveBranch = step.branch_id === activeBranchId
    const forkSource = step.fork_from_step_id
      ? task.step_tree.steps[step.fork_from_step_id]
      : null

    return (
      <div key={step.step_id} className="timeline-node">
        <button
          type="button"
          className={`timeline-row ${isSelected ? 'timeline-row-selected' : ''} ${
            isActiveBranch ? 'timeline-row-active-branch' : 'timeline-row-muted'
          }`}
          onClick={() => onSelectStep(step.step_id)}
          title={step.title}
        >
          <span
            className="timeline-rail"
            style={{ background: branchColor(step.branch_id) }}
          />
          <span className={`timeline-glyph glyph-${step.status}`}>
            {STEP_GLYPH[step.kind] ?? '·'}
          </span>
          <span className="timeline-content">
            <span className="timeline-primary">
              <span className="timeline-title">{step.title}</span>
              {isHead ? <span className="chip chip-head">HEAD</span> : null}
              {step.fork_from_step_id ? (
                <span
                  className="chip chip-fork"
                  title={forkSource?.title ?? step.fork_from_step_id}
                >
                  分叉
                </span>
              ) : null}
            </span>
            <span className="timeline-secondary">
              <span className="timeline-kind">{stepKindLabel(step.kind)}</span>
              <span className={`timeline-status status-${step.status}`}>
                {statusLabel(step.status)}
              </span>
              <span className="timeline-time">{formatClock(step.created_at)}</span>
              {branch && step.fork_from_step_id ? (
                <span
                  className="timeline-branch"
                  style={{ color: branchColor(step.branch_id) }}
                >
                  {branchName(task.step_tree, branch.branch_id)}
                </span>
              ) : null}
            </span>
          </span>
          {step.status === 'running' ? <span className="pulse-dot" /> : null}
        </button>

        {node.children.length > 0 ? (
          <div className="timeline-children">
            {node.children.map((child) => renderNode(child))}
          </div>
        ) : null}
      </div>
    )
  }

  if (forest.length === 0) {
    return (
      <div className="empty-state compact">
        当前任务还没有 Step。启动任务后会逐步生成规划、子代理与工具节点。
      </div>
    )
  }

  return (
    <div className="timeline timeline-enter">
      {forest.map((node) => renderNode(node))}
    </div>
  )
}
