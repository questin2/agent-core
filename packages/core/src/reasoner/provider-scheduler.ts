import type {
  AgentError,
  JsonValue,
  ProviderHealthState,
  ProviderInstanceSnapshot,
  ProviderSchedulerMetrics,
  ProviderSchedulerSnapshot,
  ProviderTaskKind
} from '@agent-demo/protocol'
import { nowIso } from '../utils/id'
import type { Reasoner, ReasonerEvent, ReasonerSandbox } from './types'

/** 调度优先级：critical 先于 normal、background 出队。 */
export type ProviderTaskPriority = 'critical' | 'normal' | 'background'

const PRIORITY_RANK: Record<ProviderTaskPriority, number> = {
  critical: 0,
  normal: 1,
  background: 2
}

const ALL_TASK_KINDS: ProviderTaskKind[] = [
  'plan',
  'code',
  'review',
  'sub_agent',
  'chat'
]

/**
 * 一旦已经产出这些事件，就不能再换节点重跑：
 * 用户已经在界面上看到内容，重跑会造成重复消息与重复工具调用。
 */
const DURABLE_EVENT_TYPES = new Set<ReasonerEvent['type']>([
  'message.delta',
  'message.completed',
  'reasoning',
  'command.started',
  'command.completed',
  'file.change',
  'tool.item',
  'completed'
])

const LATENCY_WINDOW = 200

export interface ProviderSpec {
  provider_id: string
  display_name: string
  reasoner: Reasoner
  /** 空数组表示可承接全部任务类型。 */
  capabilities: ProviderTaskKind[]
  /** 越大越优先，只在同健康度内比较。 */
  priority: number
  /** 同优先级下的加权参考值。 */
  weight: number
  /** 该节点允许的并发尝试上限（至少 1）。 */
  max_concurrency: number
}

export interface ProviderScheduleRequest {
  task_id: string
  kind: ProviderTaskKind
  priority?: ProviderTaskPriority
  prompt: string
  cwd: string
  sandbox: ReasonerSandbox
  model: string | null
  session_id: string | null
  timeout_ms: number
  /** 总尝试次数，含首次；默认 2。 */
  max_attempts?: number
  /** 排队等待可用节点的上限，超时即失败；默认 60s。 */
  queue_timeout_ms?: number
  signal: AbortSignal
}

/** 调度器自身事件 + Reasoner 归一化事件。 */
export type ProviderSchedulerEvent =
  | {
      type: 'provider.selected'
      provider_id: string
      provider_name: string
      attempt: number
      total_attempts: number
      reason: 'primary' | 'retry' | 'failover'
    }
  | {
      type: 'provider.retry'
      provider_id: string
      attempt: number
      delay_ms: number
      error: AgentError
    }
  | ReasonerEvent

export function isProviderSchedulerEvent(
  event: ProviderSchedulerEvent
): event is Exclude<ProviderSchedulerEvent, ReasonerEvent> {
  return (
    event.type === 'provider.selected' || event.type === 'provider.retry'
  )
}

/** 携带结构化 AgentError 的调度失败，避免上层再猜错误语义。 */
export class ProviderScheduleError extends Error {
  readonly agentError: AgentError

  constructor(error: AgentError) {
    super(error.message)
    this.name = 'ProviderScheduleError'
    this.agentError = error
  }
}

export interface ProviderSchedulerOptions {
  defaultMaxAttempts?: number
  defaultQueueTimeoutMs?: number
  retryBackoffMs?: number
  /** 连续失败达到该值即熔断。 */
  failureThreshold?: number
  unhealthyCooldownMs?: number
  healthCheckEnabled?: boolean
  healthCheckIntervalMs?: number
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  onChange?: (snapshot: ProviderSchedulerSnapshot) => void
}

interface ProviderStats {
  attempts: number
  successes: number
  failures: number
  failovers: number
  cancelled: number
  timeouts: number
  lastLatencyMs: number | null
}

interface ProviderEntry {
  spec: ProviderSpec
  inflight: number
  health: ProviderHealthState
  available: boolean | null
  version: string | null
  lastProbeAt: string | null
  lastError: AgentError | null
  consecutiveFailures: number
  unhealthyUntil: number
  stats: ProviderStats
  latencies: number[]
}

interface QueueWaiter {
  id: number
  kind: ProviderTaskKind
  priority: ProviderTaskPriority
  exclude: Set<string>
  enqueuedAt: number
  resolve: (entry: ProviderEntry) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout | null
  signal: AbortSignal
  onAbort: (() => void) | null
}

function providerError(
  code: string,
  message: string,
  retryable: boolean,
  detail?: JsonValue
): AgentError {
  return {
    code,
    message,
    retryable,
    source: 'model',
    ...(detail === undefined ? {} : { detail })
  }
}

function cancelledError(taskId: string): AgentError {
  return providerError(
    'provider.cancelled',
    '调度已被取消',
    false,
    { task_id: taskId }
  )
}

function average(samples: number[]): number {
  if (samples.length === 0) {
    return 0
  }
  return Math.round(samples.reduce((sum, item) => sum + item, 0) / samples.length)
}

function percentile(samples: number[], ratio: number): number {
  if (samples.length === 0) {
    return 0
  }
  const sorted = [...samples].sort((left, right) => left - right)
  const index = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil(ratio * sorted.length) - 1)
  )
  return Math.round(sorted[index] ?? 0)
}

function pushSample(samples: number[], value: number): void {
  samples.push(value)
  if (samples.length > LATENCY_WINDOW) {
    samples.shift()
  }
}

/**
 * 真实 Reasoner 的 Provider 节点池与调度器。
 *
 * 职责边界：
 * - 只负责“选哪个节点、何时执行、失败后怎么办”，不理解任务语义；
 * - Reasoner 抽象保持原样，节点只是带配置的 Reasoner 实例；
 * - 不伪造成功：所有节点都失败时向上抛 `failed`，由引擎标记任务失败。
 */
export class ProviderScheduler {
  private readonly entries = new Map<string, ProviderEntry>()
  private readonly waiters = new Set<QueueWaiter>()
  private readonly counters = {
    completed: 0,
    failed: 0,
    retried: 0,
    failedOver: 0,
    cancelled: 0,
    timedOut: 0
  }
  private readonly waitSamples: number[] = []
  private readonly runSamples: number[] = []
  private readonly options: Required<
    Omit<ProviderSchedulerOptions, 'onChange' | 'now' | 'sleep'>
  >
  private readonly now: () => number
  private readonly sleepFn: (ms: number) => Promise<void>
  private onChange: ((snapshot: ProviderSchedulerSnapshot) => void) | null
  private waiterSequence = 0
  private healthTimer: NodeJS.Timeout | null = null
  private lastHealthRunAt: string | null = null

  constructor(options: ProviderSchedulerOptions = {}) {
    this.options = {
      defaultMaxAttempts: Math.max(1, options.defaultMaxAttempts ?? 2),
      defaultQueueTimeoutMs: Math.max(0, options.defaultQueueTimeoutMs ?? 60_000),
      retryBackoffMs: Math.max(0, options.retryBackoffMs ?? 250),
      failureThreshold: Math.max(1, options.failureThreshold ?? 2),
      unhealthyCooldownMs: Math.max(0, options.unhealthyCooldownMs ?? 30_000),
      healthCheckEnabled: options.healthCheckEnabled ?? true,
      healthCheckIntervalMs: Math.max(0, options.healthCheckIntervalMs ?? 30_000)
    }
    this.now = options.now ?? (() => Date.now())
    this.sleepFn =
      options.sleep ??
      ((ms) =>
        new Promise((resolve) => {
          setTimeout(resolve, ms)
        }))
    this.onChange = options.onChange ?? null
  }

  /* ------------------------------------------------------------------ */
  /* 生命周期：注册、注销、发现                                          */
  /* ------------------------------------------------------------------ */

  registerProvider(spec: ProviderSpec): void {
    this.validateSpec(spec)
    if (this.entries.has(spec.provider_id)) {
      throw new Error(`Provider ${spec.provider_id} is already registered`)
    }
    this.entries.set(spec.provider_id, this.createEntry(spec))
    this.emitChange()
    void this.probeProvider(spec.provider_id)
  }

  unregisterProvider(providerId: string): boolean {
    const existed = this.entries.delete(providerId)
    if (!existed) {
      return false
    }
    // 排队中的任务需要重新选节点；正在执行的尝试让其自然结束。
    this.pump()
    this.emitChange()
    return true
  }

  /**
   * 用一份“发现结果”对齐注册表：新增、更新、移除缺失节点。
   * 用于启动时按配置/环境发现节点，也用于运行期热更新。
   */
  discoverProviders(specs: ProviderSpec[]): {
    added: string[]
    updated: string[]
    removed: string[]
  } {
    const seen = new Set<string>()
    const added: string[] = []
    const updated: string[] = []

    for (const spec of specs) {
      this.validateSpec(spec)
      if (seen.has(spec.provider_id)) {
        throw new Error(`Duplicated provider in discovery result: ${spec.provider_id}`)
      }
      seen.add(spec.provider_id)

      const existing = this.entries.get(spec.provider_id)
      if (!existing) {
        this.entries.set(spec.provider_id, this.createEntry(spec))
        added.push(spec.provider_id)
        void this.probeProvider(spec.provider_id)
        continue
      }
      existing.spec = spec
      // 换了 Reasoner 实现就重新探测，避免沿用旧节点的健康结论。
      existing.health = 'unknown'
      existing.available = null
      existing.version = null
      existing.lastProbeAt = null
      updated.push(spec.provider_id)
      void this.probeProvider(spec.provider_id)
    }

    const removed: string[] = []
    for (const providerId of [...this.entries.keys()]) {
      if (!seen.has(providerId)) {
        this.entries.delete(providerId)
        removed.push(providerId)
      }
    }

    if (added.length || removed.length || updated.length) {
      this.pump()
      this.emitChange()
    }
    return { added, updated, removed }
  }

  listProviderIds(): string[] {
    return [...this.entries.keys()].sort()
  }

  /* ------------------------------------------------------------------ */
  /* 监控：健康检测与快照                                                */
  /* ------------------------------------------------------------------ */

  startHealthChecks(): void {
    if (
      !this.options.healthCheckEnabled ||
      this.options.healthCheckIntervalMs <= 0 ||
      this.healthTimer
    ) {
      return
    }
    this.healthTimer = setInterval(() => {
      void this.refreshHealth()
    }, this.options.healthCheckIntervalMs)
    this.healthTimer.unref?.()
  }

  stopHealthChecks(): void {
    if (this.healthTimer) {
      clearInterval(this.healthTimer)
      this.healthTimer = null
    }
  }

  /** 主动探测所有节点的可执行文件/后端是否可用。 */
  async refreshHealth(): Promise<ProviderSchedulerSnapshot> {
    await Promise.all(
      [...this.entries.keys()].map((providerId) => this.probeProvider(providerId))
    )
    this.lastHealthRunAt = nowIso()
    this.pump()
    const snapshot = this.getSnapshot()
    this.emitChange()
    return snapshot
  }

  getSnapshot(): ProviderSchedulerSnapshot {
    const providers = [...this.entries.values()]
      .map((entry) => this.toInstanceSnapshot(entry))
      .sort((left, right) => left.provider_id.localeCompare(right.provider_id))
    const running = [...this.entries.values()].reduce(
      (sum, entry) => sum + entry.inflight,
      0
    )

    const metrics: ProviderSchedulerMetrics = {
      queued: this.waiters.size,
      running,
      completed: this.counters.completed,
      failed: this.counters.failed,
      retried: this.counters.retried,
      failed_over: this.counters.failedOver,
      cancelled: this.counters.cancelled,
      timed_out: this.counters.timedOut,
      avg_wait_ms: average(this.waitSamples),
      p95_wait_ms: percentile(this.waitSamples, 0.95),
      avg_run_ms: average(this.runSamples),
      p95_run_ms: percentile(this.runSamples, 0.95)
    }

    return {
      generated_at: nowIso(),
      providers,
      metrics,
      health_check: {
        enabled: this.options.healthCheckEnabled,
        interval_ms: this.options.healthCheckIntervalMs,
        last_run_at: this.lastHealthRunAt
      }
    }
  }

  /* ------------------------------------------------------------------ */
  /* 调度主流程                                                          */
  /* ------------------------------------------------------------------ */

  /**
   * 按优先级排队 → 选节点 → 执行 → 重试/故障转移。
   * 失败以 `failed` 事件收尾，不抛异常，保持与 Reasoner.run 的消费方式一致。
   */
  async *schedule(
    request: ProviderScheduleRequest
  ): AsyncGenerator<ProviderSchedulerEvent, void, void> {
    const attemptsLimit = Math.max(
      1,
      request.max_attempts ?? this.options.defaultMaxAttempts
    )
    const deadline =
      this.now() + Math.max(0, request.queue_timeout_ms ?? this.options.defaultQueueTimeoutMs)
    const exclude = new Set<string>()
    let lastError: AgentError | null = null
    let finished = false
    let attempt = 0

    try {
      while (attempt < attemptsLimit) {
        attempt += 1
        if (request.signal.aborted) {
          return
        }

        let entry: ProviderEntry
        try {
          entry = await this.acquireProvider(request, exclude, deadline)
        } catch (error) {
          const agentError =
            error instanceof ProviderScheduleError
              ? error.agentError
              : providerError(
                  'provider.acquire_failed',
                  error instanceof Error ? error.message : String(error),
                  false
                )
          if (agentError.code === 'provider.cancelled') {
            return
          }
          this.counters.failed += 1
          finished = true
          yield { type: 'failed', error: agentError }
          return
        }

        const attemptStart = this.now()
        const attemptController = new AbortController()
        const onExternalAbort = (): void => attemptController.abort()
        request.signal.addEventListener('abort', onExternalAbort, { once: true })
        let timedOut = false
        const timeoutTimer =
          request.timeout_ms > 0
            ? setTimeout(() => {
                timedOut = true
                attemptController.abort()
              }, request.timeout_ms)
            : null
        timeoutTimer?.unref?.()

        let attemptDurable = false
        let attemptError: AgentError | null = null

        try {
          yield {
            type: 'provider.selected',
            provider_id: entry.spec.provider_id,
            provider_name: entry.spec.display_name,
            attempt,
            total_attempts: attemptsLimit,
            reason:
              attempt === 1
                ? 'primary'
                : exclude.has(entry.spec.provider_id)
                  ? 'failover'
                  : 'retry'
          }

          const events = entry.spec.reasoner.run({
            task_id: request.task_id,
            prompt: request.prompt,
            cwd: request.cwd,
            sandbox: request.sandbox,
            model: request.model,
            session_id: request.session_id,
            timeout_ms: request.timeout_ms,
            signal: attemptController.signal
          })

          for await (const event of events) {
            if (attemptController.signal.aborted) {
              break
            }
            if (event.type === 'failed') {
              attemptError = event.error
              break
            }
            if (DURABLE_EVENT_TYPES.has(event.type)) {
              attemptDurable = true
            }
            yield event
          }

          if (!attemptError && timedOut) {
            attemptError = providerError(
              'provider.timeout',
              `Provider ${entry.spec.provider_id} 在 ${request.timeout_ms}ms 内未完成`,
              true,
              { provider_id: entry.spec.provider_id, timeout_ms: request.timeout_ms }
            )
            entry.stats.timeouts += 1
            this.counters.timedOut += 1
          }
          if (!attemptError && request.signal.aborted) {
            attemptError = cancelledError(request.task_id)
          }

          if (!attemptError) {
            const latency = this.now() - attemptStart
            this.markSuccess(entry, latency)
            this.counters.completed += 1
            finished = true
            return
          }
        } catch (error) {
          attemptError = this.normalizeAttemptError(
            error,
            timedOut,
            request.signal.aborted,
            entry.spec.provider_id,
            request.timeout_ms
          )
        } finally {
          request.signal.removeEventListener('abort', onExternalAbort)
          if (timeoutTimer) {
            clearTimeout(timeoutTimer)
          }
          entry.inflight = Math.max(0, entry.inflight - 1)
          this.pump()
        }

        const latency = this.now() - attemptStart
        pushSample(this.runSamples, latency)
        entry.stats.lastLatencyMs = latency
        lastError = attemptError

        if (attemptError.code === 'provider.cancelled' || request.signal.aborted) {
          entry.stats.cancelled += 1
          return
        }

        this.markFailure(entry, attemptError)

        const hasAlternative = this.findCandidate(
          request.kind,
          new Set([...exclude, entry.spec.provider_id])
        )
        if (hasAlternative) {
          exclude.add(entry.spec.provider_id)
          entry.stats.failovers += 1
          this.counters.failedOver += 1
        } else {
          // 单节点场景允许原地重试，否则冷却会把唯一节点排除掉。
          entry.unhealthyUntil = 0
          this.counters.retried += 1
        }

        const canRetry =
          attemptError.retryable && !attemptDurable && attempt < attemptsLimit
        if (!canRetry) {
          this.counters.failed += 1
          finished = true
          yield { type: 'failed', error: attemptError }
          return
        }

        const delay = this.options.retryBackoffMs * 2 ** (attempt - 1)
        yield {
          type: 'provider.retry',
          provider_id: entry.spec.provider_id,
          attempt,
          delay_ms: delay,
          error: attemptError
        }
        if (delay > 0) {
          await this.sleepFn(delay)
        }
      }

      const error =
        lastError ??
        providerError('provider.no_attempt', '没有可用的 Provider 尝试', false)
      this.counters.failed += 1
      finished = true
      yield { type: 'failed', error }
    } finally {
      if (!finished && request.signal.aborted) {
        this.counters.cancelled += 1
      }
    }
  }

  /* ------------------------------------------------------------------ */
  /* 内部实现                                                            */
  /* ------------------------------------------------------------------ */

  private validateSpec(spec: ProviderSpec): void {
    if (!spec.provider_id.trim()) {
      throw new Error('Provider provider_id must not be empty')
    }
    if (!Number.isFinite(spec.max_concurrency) || spec.max_concurrency < 1) {
      throw new Error(
        `Provider ${spec.provider_id} max_concurrency must be >= 1`
      )
    }
    if (spec.capabilities.some((kind) => !ALL_TASK_KINDS.includes(kind))) {
      throw new Error(`Provider ${spec.provider_id} declares unknown capability`)
    }
  }

  private createEntry(spec: ProviderSpec): ProviderEntry {
    return {
      spec: { ...spec, capabilities: [...spec.capabilities] },
      inflight: 0,
      health: 'unknown',
      available: null,
      version: null,
      lastProbeAt: null,
      lastError: null,
      consecutiveFailures: 0,
      unhealthyUntil: 0,
      stats: {
        attempts: 0,
        successes: 0,
        failures: 0,
        failovers: 0,
        cancelled: 0,
        timeouts: 0,
        lastLatencyMs: null
      },
      latencies: []
    }
  }

  private supports(entry: ProviderEntry, kind: ProviderTaskKind): boolean {
    return (
      entry.spec.capabilities.length === 0 ||
      entry.spec.capabilities.includes(kind)
    )
  }

  private healthAllows(entry: ProviderEntry, now: number): boolean {
    if (entry.available === false) {
      return false
    }
    if (entry.health === 'unhealthy' && now < entry.unhealthyUntil) {
      return false
    }
    return true
  }

  private score(entry: ProviderEntry): number {
    const healthScore =
      entry.health === 'healthy' ? 2 : entry.health === 'unknown' ? 1.5 : entry.health === 'degraded' ? 1 : 0
    const capacity =
      (entry.spec.max_concurrency - entry.inflight) / entry.spec.max_concurrency
    return (
      healthScore * 1000 +
      entry.spec.priority * 10 +
      capacity * 10 +
      Math.min(entry.spec.weight, 10) * 0.1
    )
  }

  /** 选出“能马上开工”的最优节点；没有空位则返回 null。 */
  private findCandidate(
    kind: ProviderTaskKind,
    exclude: Set<string>
  ): ProviderEntry | null {
    const now = this.now()
    const candidates = [...this.entries.values()].filter(
      (entry) =>
        !exclude.has(entry.spec.provider_id) &&
        this.supports(entry, kind) &&
        entry.inflight < entry.spec.max_concurrency &&
        this.healthAllows(entry, now)
    )
    if (candidates.length === 0) {
      return null
    }
    candidates.sort((left, right) => {
      const byScore = this.score(right) - this.score(left)
      if (byScore !== 0) {
        return byScore
      }
      const byLoad = left.inflight - right.inflight
      if (byLoad !== 0) {
        return byLoad
      }
      return left.spec.provider_id.localeCompare(right.spec.provider_id)
    })
    return candidates[0] ?? null
  }

  private supportsAny(kind: ProviderTaskKind): boolean {
    return [...this.entries.values()].some((entry) => this.supports(entry, kind))
  }

  private acquireProvider(
    request: ProviderScheduleRequest,
    exclude: Set<string>,
    deadline: number
  ): Promise<ProviderEntry> {
    if (request.signal.aborted) {
      return Promise.reject(
        new ProviderScheduleError(cancelledError(request.task_id))
      )
    }
    if (!this.supportsAny(request.kind)) {
      return Promise.reject(
        new ProviderScheduleError(
          providerError(
            'provider.unavailable',
            `没有可承接 ${request.kind} 任务的 Provider`,
            false,
            { kind: request.kind }
          )
        )
      )
    }

    return new Promise<ProviderEntry>((resolve, reject) => {
      const waiter: QueueWaiter = {
        id: (this.waiterSequence += 1),
        kind: request.kind,
        priority: request.priority ?? 'normal',
        exclude,
        enqueuedAt: this.now(),
        resolve,
        reject,
        timer: null,
        signal: request.signal,
        onAbort: null
      }

      const remaining = deadline - this.now()
      waiter.timer = setTimeout(() => {
        this.failWaiter(
          waiter,
          new ProviderScheduleError(
            providerError(
              'provider.queue_timeout',
              `排队等待 Provider 超过 ${remaining}ms`,
              true,
              { kind: request.kind, task_id: request.task_id }
            )
          )
        )
      }, Math.max(0, remaining))
      waiter.timer.unref?.()

      waiter.onAbort = () => {
        this.failWaiter(
          waiter,
          new ProviderScheduleError(cancelledError(request.task_id))
        )
      }
      request.signal.addEventListener('abort', waiter.onAbort, { once: true })

      this.waiters.add(waiter)
      this.pump()
    })
  }

  private failWaiter(waiter: QueueWaiter, error: ProviderScheduleError): void {
    if (!this.waiters.delete(waiter)) {
      return
    }
    this.cleanupWaiter(waiter)
    waiter.reject(error)
  }

  private cleanupWaiter(waiter: QueueWaiter): void {
    if (waiter.timer) {
      clearTimeout(waiter.timer)
      waiter.timer = null
    }
    if (waiter.onAbort) {
      waiter.signal.removeEventListener('abort', waiter.onAbort)
      waiter.onAbort = null
    }
  }

  /** 按优先级把排队任务分配给有空位的节点。 */
  private pump(): void {
    if (this.waiters.size === 0) {
      return
    }
    const ordered = [...this.waiters].sort(
      (left, right) =>
        PRIORITY_RANK[left.priority] - PRIORITY_RANK[right.priority] ||
        left.enqueuedAt - right.enqueuedAt ||
        left.id - right.id
    )

    for (const waiter of ordered) {
      const entry = this.findCandidate(waiter.kind, waiter.exclude)
      if (!entry) {
        continue
      }
      this.waiters.delete(waiter)
      this.cleanupWaiter(waiter)
      entry.inflight += 1
      entry.stats.attempts += 1
      pushSample(this.waitSamples, this.now() - waiter.enqueuedAt)
      waiter.resolve(entry)
    }
  }

  private markSuccess(entry: ProviderEntry, latency: number): void {
    entry.stats.successes += 1
    entry.consecutiveFailures = 0
    entry.lastError = null
    entry.health = 'healthy'
    entry.stats.lastLatencyMs = latency
    pushSample(entry.latencies, latency)
  }

  private markFailure(entry: ProviderEntry, error: AgentError): void {
    entry.stats.failures += 1
    entry.consecutiveFailures += 1
    entry.lastError = error

    const threshold = error.retryable ? this.options.failureThreshold : 1
    if (!error.retryable || entry.consecutiveFailures >= threshold) {
      entry.health = 'unhealthy'
      entry.unhealthyUntil =
        this.now() +
        this.options.unhealthyCooldownMs * (error.retryable ? 1 : 5)
    } else {
      entry.health = 'degraded'
    }
  }

  private normalizeAttemptError(
    error: unknown,
    timedOut: boolean,
    aborted: boolean,
    providerId: string,
    timeoutMs: number
  ): AgentError {
    if (aborted) {
      return providerError('provider.cancelled', '调度已被取消', false, {
        provider_id: providerId
      })
    }
    if (timedOut) {
      return providerError(
        'provider.timeout',
        `Provider ${providerId} 在 ${timeoutMs}ms 内未完成`,
        true,
        { provider_id: providerId, timeout_ms: timeoutMs }
      )
    }
    if (error instanceof ProviderScheduleError) {
      return error.agentError
    }
    return providerError(
      'provider.attempt_failed',
      `Provider ${providerId} 执行失败：${
        error instanceof Error ? error.message : String(error)
      }`,
      true,
      { provider_id: providerId }
    )
  }

  private async probeProvider(providerId: string): Promise<void> {
    const entry = this.entries.get(providerId)
    if (!entry) {
      return
    }
    try {
      const description = await entry.spec.reasoner.describe()
      const current = this.entries.get(providerId)
      if (!current) {
        return
      }
      current.available = description.available
      current.version = description.version
      current.lastProbeAt = nowIso()
      if (!description.available) {
        current.health = 'unhealthy'
        current.unhealthyUntil = this.now() + this.options.unhealthyCooldownMs
        current.lastError = providerError(
          'provider.unavailable',
          description.detail ?? `Provider ${providerId} 不可用`,
          false,
          { provider_id: providerId }
        )
      } else if (current.health === 'unknown' || current.health === 'unhealthy') {
        current.health = 'healthy'
        current.consecutiveFailures = 0
        current.unhealthyUntil = 0
      }
    } catch (error) {
      const current = this.entries.get(providerId)
      if (!current) {
        return
      }
      current.available = false
      current.health = 'unhealthy'
      current.unhealthyUntil = this.now() + this.options.unhealthyCooldownMs
      current.lastProbeAt = nowIso()
      current.lastError = providerError(
        'provider.probe_failed',
        `Provider ${providerId} 探测失败：${
          error instanceof Error ? error.message : String(error)
        }`,
        true,
        { provider_id: providerId }
      )
    }
  }

  private toInstanceSnapshot(entry: ProviderEntry): ProviderInstanceSnapshot {
    return {
      provider_id: entry.spec.provider_id,
      display_name: entry.spec.display_name,
      capabilities: [...entry.spec.capabilities],
      priority: entry.spec.priority,
      weight: entry.spec.weight,
      max_concurrency: entry.spec.max_concurrency,
      inflight: entry.inflight,
      health: entry.health,
      reasoner_available: entry.available,
      reasoner_version: entry.version,
      last_probe_at: entry.lastProbeAt,
      last_error: entry.lastError,
      consecutive_failures: entry.consecutiveFailures,
      attempts: entry.stats.attempts,
      successes: entry.stats.successes,
      failures: entry.stats.failures,
      failovers: entry.stats.failovers,
      cancelled: entry.stats.cancelled,
      timeouts: entry.stats.timeouts,
      last_latency_ms: entry.stats.lastLatencyMs,
      avg_latency_ms: average(entry.latencies),
      p95_latency_ms: percentile(entry.latencies, 0.95)
    }
  }

  private emitChange(): void {
    if (!this.onChange) {
      return
    }
    this.onChange(this.getSnapshot())
  }

  setChangeListener(
    listener: ((snapshot: ProviderSchedulerSnapshot) => void) | null
  ): void {
    this.onChange = listener
  }

  dispose(): void {
    this.stopHealthChecks()
    for (const waiter of [...this.waiters]) {
      this.failWaiter(
        waiter,
        new ProviderScheduleError(
          providerError('provider.cancelled', '调度器已关闭', false)
        )
      )
    }
    this.entries.clear()
    this.onChange = null
  }
}
