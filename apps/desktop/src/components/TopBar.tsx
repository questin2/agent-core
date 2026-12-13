import type { ReactElement } from 'react'
import type { CoreHandshake } from '@agent-demo/protocol'
import type { CoreBridgeStatus } from '../../shared/ipc'

interface TopBarProps {
  status: CoreBridgeStatus | null
  handshake: CoreHandshake | null
  lastPing: string | null
  busy: boolean
  logCount: number
  theme: 'dark' | 'light'
  settingsOpen: boolean
  panelOpen: boolean
  onToggleSidebar: () => void
  onPing: () => void
  onToggleLogs: () => void
  onToggleTheme: () => void
  onToggleSettings: () => void
  onTogglePanel: () => void
}

/**
 * 顶栏：品牌区 + 连接元信息 + 全局动作。
 *
 * 纯展示组件——所有状态由 App 持有，快捷键（Ctrl+, / Ctrl+B / Ctrl+J）
 * 与这里的按钮走同一组回调，两处入口的行为才可能保持一致。
 */
export function TopBar({
  status,
  handshake,
  lastPing,
  busy,
  logCount,
  theme,
  settingsOpen,
  panelOpen,
  onToggleSidebar,
  onPing,
  onToggleLogs,
  onToggleTheme,
  onToggleSettings,
  onTogglePanel
}: TopBarProps): ReactElement {
  return (
    <header className="topbar">
      <button
        type="button"
        className="icon-btn"
        onClick={onToggleSidebar}
        aria-label="切换侧栏（Ctrl+B）"
        title="侧栏（Ctrl+B）"
      >
        ☰
      </button>
      <div className="brand">
        <span className="brand-mark" aria-hidden="true" />
        <div className="brand-text">
          <span className="brand-title mono">AGENT·CORE</span>
          <span className="brand-subtitle mono">LOCAL AGENT CONSOLE</span>
        </div>
      </div>
      <span className="topbar-divider" aria-hidden="true" />
      <div className="topbar-meta">
        <span className={`status-pill status-${status?.state ?? 'unknown'}`}>
          <span className="status-dot" />
          {status?.state ?? 'connecting'}
        </span>
        {handshake ? (
          <>
            <span className="meta-item truncate mono">
              {handshake.workspace_root}
            </span>
            <span className="meta-item mono">
              protocol {handshake.protocol_version} · {handshake.engine}
            </span>
          </>
        ) : null}
        {lastPing ? (
          <span className="meta-item truncate mono">{lastPing}</span>
        ) : null}
      </div>
      <span className="topbar-spacer" />
      <div className="topbar-actions">
        {busy ? (
          <span className="topbar-busy" role="status">
            <span className="spin" aria-hidden="true" />
            同步中
          </span>
        ) : null}
        <button
          type="button"
          className="chip-btn"
          disabled={busy || status?.state !== 'ready'}
          onClick={onPing}
          title="向 Core 发一次 runtime.ping"
        >
          Ping
        </button>
        <button
          type="button"
          className="chip-btn"
          disabled={status?.state !== 'ready'}
          onClick={onToggleLogs}
          title="打开运行时日志与用量抽屉"
        >
          日志{logCount > 0 ? ` ${logCount}` : ''}
        </button>
        <button
          type="button"
          className="icon-btn"
          onClick={onToggleTheme}
          aria-label="切换深色与浅色主题"
          title={theme === 'dark' ? '切换浅色' : '切换深色'}
        >
          {theme === 'dark' ? '☾' : '☀'}
        </button>
        <button
          type="button"
          className={`icon-btn ${settingsOpen ? 'icon-btn-active' : ''}`}
          onClick={onToggleSettings}
          aria-pressed={settingsOpen}
          aria-label="设置（Ctrl+,）"
          title="设置（Ctrl+,）"
        >
          ⚙
        </button>
        <button
          type="button"
          className={`icon-btn ${panelOpen ? 'icon-btn-active' : ''}`}
          onClick={onTogglePanel}
          aria-pressed={panelOpen}
          aria-label="切换变更面板（Ctrl+J）"
          title="变更面板（Ctrl+J）"
        >
          ◨
        </button>
      </div>
    </header>
  )
}
