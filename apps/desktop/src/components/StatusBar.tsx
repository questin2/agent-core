import type { ReactElement } from 'react'
import type { PermissionPolicy, TaskDetail } from '@agent-demo/protocol'
import type { CoreBridgeStatus } from '../../shared/ipc'

interface StatusBarProps {
  status: CoreBridgeStatus | null
  task: TaskDetail | null
  modelRouteId: string | null
  permissionPolicy: PermissionPolicy
  busy: boolean
  workspaceRoot: string | null
  coreVersion: string | null
}

/**
 * 底部状态栏：一屏之内交代「核心连没连上、任务在哪个状态、用哪条路由、什么权限」。
 *
 * 这里是全局一致性的一处锚点：状态文案与中央阶段条、任务卡片同源，
 * 避免同一状态在三个位置出现三种说法。
 */
/**
 * 计数用 key 绑住数值：值一变 React 就换一个节点，CSS 动画随之重播；
 * 值不变时节点复用，动画不会反复自嗨。动画时长与曲线由 motion.css 统一给。
 */
function Count({ value }: { value: number }): ReactElement {
  return (
    <b key={value} className="sb-count">
      {value}
    </b>
  )
}

export function StatusBar({
  status,
  task,
  modelRouteId,
  permissionPolicy,
  busy,
  workspaceRoot,
  coreVersion
}: StatusBarProps): ReactElement {
  return (
    <footer className="statusbar">
      <span className="sb-item">
        <span className={`sb-dot sb-${status?.state ?? 'unknown'}`} />
        {status?.state ?? 'connecting'}
      </span>
      <span className="sb-item">
        任务 <b>{task?.task.status ?? '—'}</b>
      </span>
      <span className="sb-item">
        待审批 <Count value={task?.task.badges.pending_approvals ?? 0} />
      </span>
      <span className="sb-item">
        评论 <Count value={task?.task.badges.open_review_comments ?? 0} />
      </span>
      <span className="sb-item">
        产物 <Count value={task?.artifacts.length ?? 0} />
      </span>
      <span className="sb-item">
        路由 <b>{modelRouteId ?? '—'}</b>
      </span>
      <span className="sb-item">
        权限 <b>{permissionPolicy}</b>
      </span>
      <span className="sb-spacer" />
      {busy ? (
        <span className="sb-item sb-busy" role="status">
          <span className="spin" aria-hidden="true" />
          同步中
        </span>
      ) : null}
      <span className="sb-item sb-path mono">
        {workspaceRoot ?? '未连接工作区'}
      </span>
      <span className="sb-item mono">core {coreVersion ?? '—'}</span>
      <span className="sb-item sb-keys mono">
        Ctrl+, 设置 · Ctrl+B 侧栏 · Ctrl+J 面板
      </span>
    </footer>
  )
}
