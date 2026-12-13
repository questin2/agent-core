import { useEffect, useRef, type ReactElement } from 'react'
import type { LiveStreamState } from '../lib/live-stream'
import { useTypewriter } from '../lib/use-typewriter'

interface StreamingOutputProps {
  stream: LiveStreamState | null
}

/**
 * 实时输出面板：把 node.output.delta 的增量内容逐字渲染到 DOM。
 * 暂停/继续、跳过动画、停止等操作都落到 Typewriter 的生命周期上。
 */
export function StreamingOutput({
  stream
}: StreamingOutputProps): ReactElement | null {
  const typewriter = useTypewriter({ charDelayMs: 18, maxCharsPerFrame: 180 })
  const lastMessageRef = useRef<string | null>(null)
  const lastLengthRef = useRef(0)

  useEffect(() => {
    if (!stream) {
      return
    }
    if (lastMessageRef.current !== stream.messageId) {
      lastMessageRef.current = stream.messageId
      lastLengthRef.current = stream.text.length
      typewriter.reset()
      if (stream.text) {
        typewriter.feed(stream.text)
      }
      return
    }
    if (stream.text.length > lastLengthRef.current) {
      const appended = stream.text.slice(lastLengthRef.current)
      lastLengthRef.current = stream.text.length
      typewriter.feed(appended)
    }
  }, [stream, typewriter])

  if (!stream) {
    return null
  }

  const running = typewriter.status === 'running'
  const paused = typewriter.status === 'paused'
  const stopped =
    typewriter.status === 'completed' || typewriter.status === 'cancelled'

  return (
    <section className="stream-output" aria-label="实时输出">
      <header className="stream-output-head">
        <span className="stream-dot" data-status={typewriter.status} />
        <span>实时输出</span>
        <span className="stream-node mono">{stream.nodeId}</span>
        <span className="stream-count mono">{typewriter.charCount} 字符</span>
        {stream.done ? <span className="stream-done mono">done</span> : null}
        <span className="stream-spacer" />
        {running ? (
          <button
            type="button"
            className="button button-ghost button-small"
            onClick={() => typewriter.pause()}
          >
            暂停
          </button>
        ) : null}
        {paused ? (
          <button
            type="button"
            className="button button-ghost button-small"
            onClick={() => typewriter.resume()}
          >
            继续
          </button>
        ) : null}
        <button
          type="button"
          className="button button-ghost button-small"
          disabled={stopped}
          onClick={() => typewriter.finish()}
        >
          跳过动画
        </button>
        <button
          type="button"
          className="button button-ghost button-small"
          disabled={stopped}
          onClick={() => typewriter.cancel('user')}
        >
          停止
        </button>
      </header>
      <div className="stream-output-body">
        <span className="stream-output-text" ref={typewriter.attach} />
        {running ? <span className="stream-cursor" aria-hidden="true" /> : null}
      </div>
    </section>
  )
}
