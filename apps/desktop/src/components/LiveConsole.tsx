import { useEffect, useRef, type ReactElement } from 'react'
import type { RuntimeLogEntry } from '@agent-demo/protocol'
import { formatClock } from '../lib/view-model'
import { Icon } from './icons'

interface LiveConsoleProps {
  logs: RuntimeLogEntry[]
  /** 当前是否有运行中的任务，用于控制台状态灯。 */
  live: boolean
  onExpand: () => void
  onClear: () => void
}

/**
 * 右侧常驻控制台：展示最近若干条运行时日志，完整日志仍在诊断抽屉中。
 * 目的不是替代抽屉，而是让产物区在无审查内容时也有真实的实时信息。
 */
export function LiveConsole({
  logs,
  live,
  onExpand,
  onClear
}: LiveConsoleProps): ReactElement {
  const listRef = useRef<HTMLDivElement | null>(null)
  const recent = logs.slice(-60)

  useEffect(() => {
    const element = listRef.current
    if (element) {
      element.scrollTop = element.scrollHeight
    }
  }, [logs.length])

  return (
    <section className="live-console" aria-label="实时日志">
      <header className="live-console-head">
        <span className={`console-dot ${live ? 'console-dot-live' : ''}`} />
        <span className="console-title">控制台</span>
        <span className="console-sub">实时输出</span>
        <span className="console-count mono">{logs.length}</span>
        <span className="console-spacer" />
        <button
          type="button"
          className="icon-button"
          title="打开完整日志"
          onClick={onExpand}
        >
          <Icon name="terminal" size={13} />
        </button>
        <button
          type="button"
          className="icon-button"
          title="清空控制台"
          onClick={onClear}
        >
          <Icon name="close" size={13} />
        </button>
      </header>

      {recent.length === 0 ? (
        <div className="console-empty">暂无日志。任务执行后，Core 的运行时会实时输出到这里。</div>
      ) : (
        <div className="console-list" ref={listRef}>
          {recent.map((entry) => (
            <div key={entry.log_id} className="console-row">
              <span className="console-time mono">
                {formatClock(entry.timestamp)}
              </span>
              <span className={`console-level console-level-${entry.level}`}>
                {entry.level}
              </span>
              <span className="console-msg">{entry.message}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
