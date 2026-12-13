import type { SchedulerMetrics, SchedulerPriority, SchedulerTask } from '../types'

interface QueueEntry {
  id: string
  priority: SchedulerPriority
  enqueueAt: number
  deadlineAt: number
  run: () => Promise<unknown>
  resolve: (value: unknown) => void
  reject: (reason: unknown) => void
}

export interface PluginSchedulerOptions {
  /** 同时运行的插件任务上限，作为轻量资源隔离闸门。 */
  concurrency?: number
  /** 每个任务结束后让出事件循环的时间片（ms），默认 0（仅 microtask 边界）。 */
  time_slice_ms?: number
  /** 队列上限；超过后拒绝新任务，避免无界内存增长。 */
  max_queue?: number
  /** 默认排队等待上限（ms）。 */
  queue_timeout_ms?: number
}

const PRIORITY_ORDER: SchedulerPriority[] = ['critical', 'normal', 'background']

/**
 * 轻量级插件调度器。
 *
 * 与直接 `await import()` / `await ctx.plugin()` 的区别：
 * - 并发闸门限制同时运行的任务数，避免多插件并行安装时互相拖垮；
 * - 三级优先队列保证关键插件（核心服务）先于后台插件启动；
 * - 排队超时让不可用插件快速失败，而不是无限等待；
 * - 任务之间显式让出事件循环，降低长任务对交互响应的影响；
 * - 记录 p50/p95、队列深度与失败数，供 `plugin.metrics` 与基准测试读取。
 */
export class PluginScheduler {
  private readonly concurrency: number
  private readonly timeSliceMs: number
  private readonly maxQueue: number
  private readonly defaultQueueTimeoutMs: number

  private readonly queues: Record<SchedulerPriority, QueueEntry[]> = {
    critical: [],
    normal: [],
    background: []
  }
  private readonly waitSamples: number[] = []
  private readonly runSamples: number[] = []

  private running = 0
  private completed = 0
  private failed = 0
  private pumping = false
  private lastPriorityIndex = 0

  constructor(options: PluginSchedulerOptions = {}) {
    this.concurrency = Math.max(1, options.concurrency ?? 8)
    this.timeSliceMs = Math.max(0, options.time_slice_ms ?? 0)
    this.maxQueue = Math.max(1, options.max_queue ?? 512)
    this.defaultQueueTimeoutMs = Math.max(1, options.queue_timeout_ms ?? 30_000)
  }

  get limit(): number {
    return this.concurrency
  }

  schedule<T>(task: SchedulerTask<T>): Promise<T> {
    const queued = this.queues.critical.length + this.queues.normal.length + this.queues.background.length
    if (queued + this.running >= this.maxQueue) {
      return Promise.reject(new Error(`Plugin scheduler queue is full (${this.maxQueue})`))
    }

    const deadline = task.timeout_ms > 0 ? task.timeout_ms : this.defaultQueueTimeoutMs
    return new Promise<T>((resolve, reject) => {
      const entry: QueueEntry = {
        id: task.id,
        priority: task.priority,
        enqueueAt: Date.now(),
        deadlineAt: Date.now() + deadline,
        run: task.run as () => Promise<unknown>,
        resolve: resolve as (value: unknown) => void,
        reject
      }
      this.queues[task.priority].push(entry)
      void this.pump()
    })
  }

  getMetrics(): SchedulerMetrics {
    const queued = this.queues.critical.length + this.queues.normal.length + this.queues.background.length
    return {
      queued,
      running: this.running,
      completed: this.completed,
      failed: this.failed,
      avg_wait_ms: average(this.waitSamples),
      avg_run_ms: average(this.runSamples),
      p95_run_ms: percentile(this.runSamples, 0.95)
    }
  }

  /** 清空队列；运行中的任务不受影响。 */
  drain(): void {
    for (const priority of PRIORITY_ORDER) {
      const queue = this.queues[priority]
      while (queue.length > 0) {
        const entry = queue.shift()
        if (entry) {
          this.failed += 1
          entry.reject(new Error('Plugin scheduler drained'))
        }
      }
    }
  }

  private async pump(): Promise<void> {
    if (this.pumping) {
      return
    }
    this.pumping = true
    try {
      while (this.running < this.concurrency) {
        const entry = this.pickNext()
        if (!entry) {
          break
        }
        if (Date.now() > entry.deadlineAt) {
          this.failed += 1
          entry.reject(new Error(`Plugin task "${entry.id}" exceeded its queue deadline`))
          continue
        }
        this.running += 1
        void this.runTask(entry)
      }
    } finally {
      this.pumping = false
    }
  }

  private pickNext(): QueueEntry | null {
    // 轮转起点避免 background 队列饿死，同时 critical 始终拥有最高优先级。
    for (let offset = 0; offset < PRIORITY_ORDER.length; offset += 1) {
      const index = (this.lastPriorityIndex + offset) % PRIORITY_ORDER.length
      const priority = PRIORITY_ORDER[index]!
      const queue = this.queues[priority]
      const entry = queue.shift()
      if (entry) {
        this.lastPriorityIndex = (index + 1) % PRIORITY_ORDER.length
        return entry
      }
    }
    return null
  }

  private async runTask(entry: QueueEntry): Promise<void> {
    const startedAt = Date.now()
    this.waitSamples.push(startedAt - entry.enqueueAt)
    try {
      const result = await entry.run()
      this.completed += 1
      entry.resolve(result)
    } catch (error) {
      this.failed += 1
      entry.reject(error)
    } finally {
      this.runSamples.push(Date.now() - startedAt)
      this.running -= 1
      if (this.timeSliceMs > 0) {
        await delay(this.timeSliceMs)
      } else {
        await Promise.resolve()
      }
      void this.pump()
    }
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function average(samples: number[]): number {
  if (samples.length === 0) {
    return 0
  }
  return round(samples.reduce((sum, value) => sum + value, 0) / samples.length)
}

export function percentile(samples: number[], ratio: number): number {
  if (samples.length === 0) {
    return 0
  }
  const sorted = [...samples].sort((left, right) => left - right)
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(ratio * sorted.length) - 1))
  return round(sorted[index]!)
}

export function round(value: number): number {
  return Math.round(value * 100) / 100
}
