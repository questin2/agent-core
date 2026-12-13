export interface RefreshSchedulerOptions {
  /** 连续事件合并窗口。 */
  debounceMs?: number
  /** 首次待刷新事件的最长等待，避免流式输出期间一直被重置。 */
  maxWaitMs?: number
}

/**
 * 事件刷新合并器。
 *
 * Core 会以很高的频率推送 event.topology（流式分片），如果每个事件都立刻
 * `task.get` 会造成请求风暴；纯 debounce 又会在持续事件下永远不触发。
 * 这里采用「debounce + 最大等待」：两者取先到者。
 */
export class RefreshScheduler {
  private timer: ReturnType<typeof setTimeout> | null = null
  private firstScheduledAt: number | null = null
  private readonly run: () => void
  private readonly debounceMs: number
  private readonly maxWaitMs: number

  constructor(run: () => void, options: RefreshSchedulerOptions = {}) {
    this.run = run
    this.debounceMs = Math.max(0, options.debounceMs ?? 120)
    this.maxWaitMs = Math.max(this.debounceMs, options.maxWaitMs ?? 420)
  }

  schedule(now: number = Date.now()): void {
    if (this.firstScheduledAt === null) {
      this.firstScheduledAt = now
    }
    const elapsed = now - this.firstScheduledAt

    if (this.timer !== null) {
      clearTimeout(this.timer)
      this.timer = null
    }

    if (elapsed >= this.maxWaitMs) {
      this.flush()
      return
    }

    const delay = Math.min(this.debounceMs, this.maxWaitMs - elapsed)
    this.timer = setTimeout(() => this.flush(), delay)
  }

  cancel(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer)
    }
    this.timer = null
    this.firstScheduledAt = null
  }

  private flush(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer)
    }
    this.timer = null
    this.firstScheduledAt = null
    this.run()
  }
}
