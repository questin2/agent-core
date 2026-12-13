import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Typewriter,
  type TypewriterStatus,
  type TypewriterTarget
} from './typewriter'

export interface UseTypewriterOptions {
  charDelayMs?: number
  maxCharsPerFrame?: number
  burstThreshold?: number
}

export interface TypewriterController {
  status: TypewriterStatus
  charCount: number
  attach: (node: TypewriterTarget | null) => void
  feed: (chunk: string) => void
  reset: (text?: string) => void
  pause: () => void
  resume: () => void
  finish: () => void
  cancel: (reason?: string, options?: { clear?: boolean }) => void
}

/**
 * 把 Typewriter 绑定到 React 生命周期。
 *
 * 逐字内容直接写入目标 DOM，只有状态与字符计数走 React 状态，
 * 因此每帧不会触发整棵组件树重渲染。
 */
export function useTypewriter(
  options: UseTypewriterOptions = {}
): TypewriterController {
  const rendererRef = useRef<Typewriter | null>(null)
  const pendingCountRef = useRef(0)
  const progressTimerRef = useRef<number | null>(null)
  const [status, setStatus] = useState<TypewriterStatus>('idle')
  const [charCount, setCharCount] = useState(0)

  const flushProgress = useCallback(() => {
    if (progressTimerRef.current !== null) {
      window.clearTimeout(progressTimerRef.current)
      progressTimerRef.current = null
    }
    setCharCount(pendingCountRef.current)
  }, [])

  const scheduleProgress = useCallback(() => {
    if (progressTimerRef.current !== null) {
      return
    }
    // 字符计数最多 11 次/秒地刷新 UI，避免每字符一次 setState。
    progressTimerRef.current = window.setTimeout(() => {
      progressTimerRef.current = null
      setCharCount(pendingCountRef.current)
    }, 90)
  }, [])

  if (!rendererRef.current) {
    rendererRef.current = new Typewriter({
      charDelayMs: options.charDelayMs,
      maxCharsPerFrame: options.maxCharsPerFrame,
      burstThreshold: options.burstThreshold,
      onStart: () => {
        // 追加内容会在已有文本上开启新一轮，计数从当前长度继续而不是归零。
        pendingCountRef.current = rendererRef.current?.text.length ?? 0
        setCharCount(pendingCountRef.current)
        setStatus('running')
      },
      onChar: () => {
        pendingCountRef.current += 1
        scheduleProgress()
      },
      onComplete: () => {
        // finish() 会批量补字而不逐字回调，这里以最终文本长度为准修正计数。
        pendingCountRef.current =
          rendererRef.current?.text.length ?? pendingCountRef.current
        flushProgress()
        setStatus('completed')
      },
      onCancel: () => {
        pendingCountRef.current =
          rendererRef.current?.text.length ?? pendingCountRef.current
        flushProgress()
        setStatus('cancelled')
      }
    })
  }

  useEffect(() => {
    return () => {
      if (progressTimerRef.current !== null) {
        window.clearTimeout(progressTimerRef.current)
        progressTimerRef.current = null
      }
      // 只停止帧循环，保留内容，避免 StrictMode 二次挂载丢文本。
      rendererRef.current?.cancel('unmounted')
    }
  }, [])

  const attach = useCallback((node: TypewriterTarget | null) => {
    rendererRef.current?.attach(node)
  }, [])

  const feed = useCallback((chunk: string) => {
    rendererRef.current?.feed(chunk)
  }, [])

  const reset = useCallback((text = '') => {
    pendingCountRef.current = 0
    setCharCount(0)
    setStatus('idle')
    rendererRef.current?.reset(text)
  }, [])

  const pause = useCallback(() => {
    rendererRef.current?.pause()
  }, [])

  const resume = useCallback(() => {
    rendererRef.current?.resume()
  }, [])

  const finish = useCallback(() => {
    rendererRef.current?.finish()
  }, [])

  const cancel = useCallback(
    (reason = 'cancelled', cancelOptions?: { clear?: boolean }) => {
      rendererRef.current?.cancel(reason, cancelOptions)
    },
    []
  )

  return useMemo(
    () => ({
      status,
      charCount,
      attach,
      feed,
      reset,
      pause,
      resume,
      finish,
      cancel
    }),
    [status, charCount, attach, feed, reset, pause, resume, finish, cancel]
  )
}
