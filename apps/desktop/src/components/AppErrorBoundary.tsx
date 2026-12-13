import {
  Component,
  useEffect,
  useRef,
  useState,
  type ErrorInfo,
  type ReactElement,
  type ReactNode
} from 'react'

/**
 * 渲染层最后一道兜底。
 *
 * 为什么必须有：Core 断线、preload 没注入（`window.agentApi` 为 undefined）、
 * 某个视图拿到意外的 null —— 任何一种都会在 React 渲染/副作用里同步抛错，
 * 而 React 18 的默认行为是卸载整棵树，用户看到的是一整屏纯黑（`--bg` #0a0c0d），
 * 既没有原因也没有出口，只能强杀进程重开。
 *
 * 这里给的出口有两个：重新加载（保留 Core 进程，任务不丢）与复制错误详情
 * （把栈贴给维护者）。崩溃屏本身不依赖任何业务状态、不读 RPC、不碰 IPC，
 * 所以它自己几乎不会再崩。
 */

type CrashKind = 'crash' | 'bridge'

interface CrashScreenProps {
  kind: CrashKind
  message: string
  /** 组件栈或额外上下文，默认收起。 */
  detail?: string | null
  onReload?: () => void
}

const COPY: Record<CrashKind, { tag: string; title: string; desc: string }> = {
  crash: {
    tag: 'RENDERER FAULT',
    title: '界面崩了，任务还在',
    desc: '渲染层抛出未捕获异常，界面已停止响应。Core 与任务数据在后台进程里，重新加载界面即可回到工作台，不会重跑任务。'
  },
  bridge: {
    tag: 'PRELOAD MISSING',
    title: '界面没拿到 preload 桥',
    desc: 'window.agentApi 不存在，说明 preload 脚本没注入成功。界面不会自己恢复——需要重新安装或重新构建桌面端。'
  }
}

export function CrashScreen({
  kind,
  message,
  detail,
  onReload
}: CrashScreenProps): ReactElement {
  const headingRef = useRef<HTMLHeadingElement | null>(null)
  const [copied, setCopied] = useState(false)
  const copy = COPY[kind]

  // 崩溃屏是整屏接管，焦点必须进来一次，否则读屏用户还停在已卸载的旧节点上。
  useEffect(() => {
    headingRef.current?.focus()
  }, [])

  const handleCopy = async (): Promise<void> => {
    const payload = [
      `[${copy.tag}] ${message}`,
      detail ? `\n${detail}` : '',
      `\nUA: ${navigator.userAgent}`
    ].join('')
    try {
      await navigator.clipboard.writeText(payload)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    } catch {
      // 剪贴板被拒（无权限/非安全上下文）时退化为选中文本，不抛第二层错。
      setCopied(false)
    }
  }

  return (
    <div className="crash-screen" role="alert" aria-live="assertive">
      <div className="crash-frame hud-frame">
        <div className="crash-tag mono">{copy.tag}</div>
        <h1 className="crash-title" ref={headingRef} tabIndex={-1}>
          {copy.title}
        </h1>
        <p className="crash-desc">{copy.desc}</p>

        <pre className="crash-reason mono" tabIndex={0}>
          {message}
        </pre>

        <div className="crash-actions">
          <button
            type="button"
            className="button button-primary"
            onClick={onReload ?? (() => window.location.reload())}
          >
            重新加载界面
          </button>
          <button type="button" className="button" onClick={() => void handleCopy()}>
            {copied ? '已复制' : '复制错误详情'}
          </button>
        </div>

        {detail ? (
          <details className="crash-stack">
            <summary>组件栈</summary>
            <pre className="mono">{detail}</pre>
          </details>
        ) : null}

        <p className="crash-foot mono">
          {kind === 'crash'
            ? '反复崩溃时：先看下方组件栈，再检查 Core 日志（Ctrl+J）。'
            : '自检：pnpm --filter @agent-demo/desktop build 会同时产出 preload/index.js。'}
        </p>
      </div>
    </div>
  )
}

interface AppErrorBoundaryProps {
  children: ReactNode
}

interface AppErrorBoundaryState {
  error: Error | null
  stack: string | null
}

export class AppErrorBoundary extends Component<
  AppErrorBoundaryProps,
  AppErrorBoundaryState
> {
  override state: AppErrorBoundaryState = { error: null, stack: null }

  static getDerivedStateFromError(error: Error): Partial<AppErrorBoundaryState> {
    return { error }
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    // 这是整个渲染层唯一该打日志的地方：吞掉它，线上就永远查不到白屏原因。
    console.error('[renderer] uncaught error', error, info.componentStack)
    this.setState({ stack: info.componentStack ?? null })
  }

  override render(): ReactNode {
    const { error, stack } = this.state
    if (error) {
      return (
        <CrashScreen
          kind="crash"
          message={`${error.name}: ${error.message}`}
          detail={stack}
        />
      )
    }
    return this.props.children
  }
}
