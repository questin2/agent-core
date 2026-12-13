/**
 * 逐字流渲染引擎（框架无关）。
 *
 * 设计要点：
 * - 使用 requestAnimationFrame 做帧调度，按“时间预算 + 单帧上限”产出字符，
 *   既保持稳定的打字机节奏，又不会因为积压过多而阻塞主线程；
 * - 只直接写目标节点的 textContent，不触发 React 重渲染；
 * - 生命周期钩子 onStart / onChar / onComplete / onCancel 便于外部扩展；
 * - 支持暂停/恢复、动态终止、追加拼接、立即完成与快照恢复。
 */

export type TypewriterStatus =
  | 'idle'
  | 'running'
  | 'paused'
  | 'completed'
  | 'cancelled'

/** 只需要 textContent 的最小 DOM 接口，便于在无 DOM 环境测试。 */
export interface TypewriterTarget {
  textContent: string
}

export interface TypewriterSnapshot {
  status: TypewriterStatus
  rendered: string
  pending: string
}

export interface TypewriterOptions {
  /** 单字符输出间隔（毫秒），默认 24ms。 */
  charDelayMs?: number
  /** 单帧最多渲染的字符数，默认 160，防止长文本卡住主线程。 */
  maxCharsPerFrame?: number
  /**
   * 积压字符超过该阈值时进入追赶模式：本帧直接吃满单帧上限，
   * 避免长文本按 24ms/字 渲染过久。设为 0 关闭追赶。
   */
  burstThreshold?: number
  target?: TypewriterTarget | null
  onStart?: (initialText: string) => void
  onChar?: (char: string, rendered: string) => void
  onComplete?: (text: string) => void
  onCancel?: (reason: string, rendered: string) => void
  /** 可注入的帧调度，默认使用 requestAnimationFrame。 */
  requestFrame?: (callback: (timestamp: number) => void) => number
  cancelFrame?: (handle: number) => void
  /** 与帧时间戳同源的高精度时钟，默认 performance.now。 */
  now?: () => number
}

const DEFAULT_CHAR_DELAY_MS = 24
const DEFAULT_MAX_CHARS_PER_FRAME = 160
const DEFAULT_BURST_THRESHOLD = 4000

function defaultNow(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now()
  }
  return Date.now()
}

function defaultRequestFrame(callback: (timestamp: number) => void): number {
  if (typeof requestAnimationFrame === 'function') {
    return requestAnimationFrame(callback)
  }
  return Number(setTimeout(() => callback(defaultNow()), 16))
}

function defaultCancelFrame(handle: number): void {
  if (typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(handle)
    return
  }
  clearTimeout(handle)
}

export class Typewriter {
  private readonly charDelayMs: number
  private readonly maxCharsPerFrame: number
  private readonly burstThreshold: number
  private readonly requestFrame: (callback: (timestamp: number) => void) => number
  private readonly cancelFrame: (handle: number) => void
  private readonly now: () => number
  private readonly hooks: Pick<
    TypewriterOptions,
    'onStart' | 'onChar' | 'onComplete' | 'onCancel'
  >

  private target: TypewriterTarget | null
  private pending = ''
  private rendered = ''
  private statusValue: TypewriterStatus = 'idle'
  private frameHandle: number | null = null
  private lastFrameAt: number | null = null
  private carryMs = 0

  constructor(options: TypewriterOptions = {}) {
    this.charDelayMs = Math.max(0, options.charDelayMs ?? DEFAULT_CHAR_DELAY_MS)
    this.maxCharsPerFrame = Math.max(
      1,
      Math.floor(options.maxCharsPerFrame ?? DEFAULT_MAX_CHARS_PER_FRAME)
    )
    this.burstThreshold = Math.max(
      0,
      Math.floor(options.burstThreshold ?? DEFAULT_BURST_THRESHOLD)
    )
    this.target = options.target ?? null
    this.requestFrame = options.requestFrame ?? defaultRequestFrame
    this.cancelFrame = options.cancelFrame ?? defaultCancelFrame
    this.now = options.now ?? defaultNow
    this.hooks = {
      onStart: options.onStart,
      onChar: options.onChar,
      onComplete: options.onComplete,
      onCancel: options.onCancel
    }
  }

  get status(): TypewriterStatus {
    return this.statusValue
  }

  /** 当前已渲染的完整文本。 */
  get text(): string {
    return this.rendered
  }

  /** 尚未渲染的积压字符数。 */
  get backlog(): number {
    return this.pending.length
  }

  /** 挂载或切换渲染目标；挂载时会补写当前文本。 */
  attach(target: TypewriterTarget | null): void {
    this.target = target
    this.write()
  }

  /** 追加一段上游流式内容；空字符串会被忽略。 */
  feed(chunk: string): void {
    if (!chunk) {
      return
    }
    // completed / cancelled 后继续 feed 视为在同一文本上开启新一轮。
    if (this.statusValue === 'completed' || this.statusValue === 'cancelled') {
      this.statusValue = 'idle'
    }
    this.pending += chunk
    if (this.statusValue === 'idle') {
      this.begin()
    }
  }

  pause(): void {
    if (this.statusValue !== 'running') {
      return
    }
    this.stopFrame()
    this.statusValue = 'paused'
  }

  resume(): void {
    if (this.statusValue !== 'paused') {
      return
    }
    this.statusValue = 'running'
    this.lastFrameAt = null
    this.schedule()
  }

  /** 立即输出全部积压内容并结束（用于“跳过动画”）。 */
  finish(): void {
    this.stopFrame()
    if (this.pending) {
      this.rendered += this.pending
      this.pending = ''
      this.write()
    }
    if (
      this.statusValue === 'completed' ||
      this.statusValue === 'cancelled'
    ) {
      return
    }
    this.statusValue = 'completed'
    this.hooks.onComplete?.(this.rendered)
  }

  /**
   * 终止渲染。默认保留已输出文本，clear=true 时清空目标节点。
   * 只有处于运行/暂停态才会触发 onCancel。
   */
  cancel(reason = 'cancelled', options: { clear?: boolean } = {}): void {
    if (
      this.statusValue === 'completed' ||
      this.statusValue === 'cancelled'
    ) {
      return
    }
    const wasActive =
      this.statusValue === 'running' || this.statusValue === 'paused'
    this.stopFrame()
    this.pending = ''
    if (options.clear) {
      this.rendered = ''
      this.write()
    }
    this.statusValue = 'cancelled'
    if (wasActive) {
      this.hooks.onCancel?.(reason, this.rendered)
    }
  }

  /** 清空文本与状态，回到 idle（保留目标节点）。 */
  reset(text = ''): void {
    this.stopFrame()
    this.pending = ''
    this.rendered = text
    this.statusValue = 'idle'
    this.carryMs = 0
    this.lastFrameAt = null
    this.write()
  }

  snapshot(): TypewriterSnapshot {
    return {
      status: this.statusValue,
      rendered: this.rendered,
      pending: this.pending
    }
  }

  /** 从快照恢复；存在积压内容时自动继续渲染。 */
  restore(snapshot: TypewriterSnapshot): void {
    this.stopFrame()
    this.pending = snapshot.pending
    this.rendered = snapshot.rendered
    this.statusValue = 'idle'
    this.carryMs = 0
    this.lastFrameAt = null
    this.write()
    if (this.pending) {
      this.begin()
    } else if (snapshot.status === 'completed') {
      this.statusValue = 'completed'
      this.hooks.onComplete?.(this.rendered)
    }
  }

  /** 停止帧循环且不触发任何生命周期回调。 */
  destroy(): void {
    this.stopFrame()
    this.pending = ''
    this.statusValue = 'cancelled'
    this.target = null
  }

  private begin(): void {
    this.statusValue = 'running'
    this.lastFrameAt = null
    this.carryMs = 0
    this.hooks.onStart?.(this.rendered)
    this.schedule()
  }

  private schedule(): void {
    if (this.frameHandle !== null) {
      return
    }
    this.frameHandle = this.requestFrame(this.onFrame)
  }

  private stopFrame(): void {
    if (this.frameHandle !== null) {
      this.cancelFrame(this.frameHandle)
      this.frameHandle = null
    }
  }

  private readonly onFrame = (timestamp: number): void => {
    this.frameHandle = null
    if (this.statusValue !== 'running') {
      return
    }

    if (this.lastFrameAt === null) {
      // 首帧只对时，从下一帧开始按间隔产出字符。
      this.lastFrameAt = timestamp
      this.schedule()
      return
    }

    const elapsed = Math.max(0, timestamp - this.lastFrameAt)
    this.lastFrameAt = timestamp

    const count = this.computeCharCount(elapsed)
    if (count > 0) {
      this.emit(count)
    }

    if (this.pending.length > 0) {
      this.schedule()
      return
    }

    this.statusValue = 'completed'
    this.hooks.onComplete?.(this.rendered)
  }

  private computeCharCount(elapsed: number): number {
    const available = this.pending.length
    if (available === 0) {
      return 0
    }

    if (this.burstThreshold > 0 && available >= this.burstThreshold) {
      return Math.min(available, this.maxCharsPerFrame)
    }

    const interval = Math.max(1, this.charDelayMs)
    const budget = elapsed + this.carryMs
    const raw = Math.floor(budget / interval)
    this.carryMs = budget - raw * interval
    return Math.min(available, raw, this.maxCharsPerFrame)
  }

  private emit(count: number): void {
    const slice = this.pending.slice(0, count)
    this.pending = this.pending.slice(count)
    const base = this.rendered
    this.rendered += slice
    this.write()

    if (!this.hooks.onChar) {
      return
    }
    let progressive = base
    for (const char of slice) {
      progressive += char
      this.hooks.onChar(char, progressive)
    }
  }

  /** 每帧只写一次 DOM，避免逐字符触发重排。 */
  private write(): void {
    if (this.target) {
      this.target.textContent = this.rendered
    }
  }
}
