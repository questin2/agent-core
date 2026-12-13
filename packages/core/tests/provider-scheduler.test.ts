import { describe, expect, it } from 'vitest'
import type { AgentError } from '@agent-demo/protocol'
import {
  ProviderScheduler,
  type ProviderScheduleRequest,
  type ProviderSchedulerEvent,
  type ProviderSpec
} from '../src/reasoner/provider-scheduler'
import type {
  Reasoner,
  ReasonerDescription,
  ReasonerEvent,
  ReasonerRequest
} from '../src/reasoner/types'

type EventFactory = (
  request: ReasonerRequest,
  runIndex: number
) => AsyncGenerator<ReasonerEvent, void, void>

class FakeReasoner implements Reasoner {
  readonly id: string
  readonly requests: ReasonerRequest[] = []
  available = true
  runCount = 0
  private readonly factory: EventFactory

  constructor(id: string, factory: EventFactory) {
    this.id = id
    this.factory = factory
  }

  async describe(): Promise<ReasonerDescription> {
    return {
      id: this.id,
      available: this.available,
      version: 'test',
      compat_version: null,
      detail: this.available ? null : 'not installed'
    }
  }

  async *run(
    request: ReasonerRequest
  ): AsyncGenerator<ReasonerEvent, void, void> {
    this.requests.push(request)
    this.runCount += 1
    yield* this.factory(request, this.runCount)
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => undefined
  const promise = new Promise<void>((inner) => {
    resolve = inner
  })
  return { promise, resolve }
}

function successFactory(text = 'done'): EventFactory {
  return async function* () {
    yield { type: 'turn.started' }
    yield { type: 'message.completed', text }
    yield { type: 'completed', text }
  }
}

function failingFactory(error: AgentError): EventFactory {
  return async function* () {
    yield { type: 'turn.started' }
    yield { type: 'failed', error }
  }
}

function spec(
  id: string,
  reasoner: Reasoner,
  overrides: Partial<ProviderSpec> = {}
): ProviderSpec {
  return {
    provider_id: id,
    display_name: id,
    reasoner,
    capabilities: ['code'],
    priority: 100,
    weight: 1,
    max_concurrency: 1,
    ...overrides
  }
}

function request(
  overrides: Partial<ProviderScheduleRequest> = {}
): ProviderScheduleRequest {
  return {
    task_id: 'task_test',
    kind: 'code',
    priority: 'normal',
    prompt: 'do work',
    cwd: process.cwd(),
    sandbox: 'read-only',
    model: null,
    session_id: null,
    timeout_ms: 5_000,
    signal: new AbortController().signal,
    ...overrides
  }
}

async function collect(
  generator: AsyncGenerator<ProviderSchedulerEvent, void, void>
): Promise<ProviderSchedulerEvent[]> {
  const events: ProviderSchedulerEvent[] = []
  for await (const event of generator) {
    events.push(event)
  }
  return events
}

function failedEvent(events: ProviderSchedulerEvent[]): AgentError | null {
  const failed = events.find((event) => event.type === 'failed')
  return failed && failed.type === 'failed' ? failed.error : null
}

function retryableError(code = 'provider.test_failure'): AgentError {
  return { code, message: 'boom', retryable: true, source: 'model' }
}

describe('ProviderScheduler 生命周期', () => {
  it('registers, discovers and unregisters providers without losing stats', async () => {
    const scheduler = new ProviderScheduler({ healthCheckEnabled: false })
    const alpha = new FakeReasoner('alpha', successFactory())
    scheduler.registerProvider(spec('alpha', alpha))

    expect(scheduler.listProviderIds()).toEqual(['alpha'])
    await scheduler.refreshHealth()
    expect(scheduler.getSnapshot().providers[0]?.health).toBe('healthy')

    await collect(scheduler.schedule(request()))
    const discovered = scheduler.discoverProviders([
      spec('alpha', alpha),
      spec('beta', new FakeReasoner('beta', successFactory()))
    ])
    expect(discovered.added).toEqual(['beta'])
    expect(discovered.updated).toEqual(['alpha'])
    expect(scheduler.getSnapshot().providers[0]?.successes).toBe(1)

    const removal = scheduler.discoverProviders([spec('beta', new FakeReasoner('beta', successFactory()))])
    expect(removal.removed).toEqual(['alpha'])
    expect(scheduler.unregisterProvider('beta')).toBe(true)
    expect(scheduler.unregisterProvider('beta')).toBe(false)
    scheduler.dispose()
  })

  it('reports an empty pool without inventing providers', () => {
    const scheduler = new ProviderScheduler({ healthCheckEnabled: false })
    const snapshot = scheduler.getSnapshot()
    expect(snapshot.providers).toEqual([])
    expect(snapshot.metrics.queued).toBe(0)
    scheduler.dispose()
  })
})

describe('ProviderScheduler 调度与负载', () => {
  it('serves critical priority before normal and background', async () => {
    const started: string[] = []
    const gate = deferred()
    const reasoner = new FakeReasoner('alpha', async function* (request) {
      started.push(request.prompt)
      if (request.prompt === 'first') {
        await gate.promise
      }
      yield { type: 'completed', text: 'ok' }
    })
    const scheduler = new ProviderScheduler({ healthCheckEnabled: false })
    scheduler.registerProvider(spec('alpha', reasoner))

    const first = collect(
      scheduler.schedule(request({ prompt: 'first', priority: 'normal' }))
    )
    await delay(10)
    const background = collect(
      scheduler.schedule(request({ prompt: 'background', priority: 'background' }))
    )
    const critical = collect(
      scheduler.schedule(request({ prompt: 'critical', priority: 'critical' }))
    )
    await delay(10)
    gate.resolve()
    await Promise.all([first, background, critical])

    expect(started).toEqual(['first', 'critical', 'background'])
    scheduler.dispose()
  })

  it('respects max_concurrency under high concurrency and drains the queue', async () => {
    let active = 0
    let maxActive = 0
    const reasoner = new FakeReasoner('alpha', async function* () {
      active += 1
      maxActive = Math.max(maxActive, active)
      await delay(5)
      active -= 1
      yield { type: 'completed', text: 'ok' }
    })
    const scheduler = new ProviderScheduler({ healthCheckEnabled: false })
    scheduler.registerProvider(spec('alpha', reasoner, { max_concurrency: 3 }))

    const results = await Promise.all(
      Array.from({ length: 50 }, (_item, index) =>
        collect(scheduler.schedule(request({ task_id: `task_${index}` })))
      )
    )

    expect(results.every((events) => failedEvent(events) === null)).toBe(true)
    expect(maxActive).toBeLessThanOrEqual(3)
    expect(reasoner.runCount).toBe(50)
    const snapshot = scheduler.getSnapshot()
    expect(snapshot.metrics.queued).toBe(0)
    expect(snapshot.metrics.running).toBe(0)
    expect(snapshot.metrics.completed).toBe(50)
    scheduler.dispose()
  })

  it('load-balances across equally healthy providers', async () => {
    const alpha = new FakeReasoner('alpha', async function* () {
      await delay(5)
      yield { type: 'completed', text: 'a' }
    })
    const beta = new FakeReasoner('beta', async function* () {
      await delay(5)
      yield { type: 'completed', text: 'b' }
    })
    const scheduler = new ProviderScheduler({ healthCheckEnabled: false })
    scheduler.registerProvider(spec('alpha', alpha, { priority: 100 }))
    scheduler.registerProvider(spec('beta', beta, { priority: 100 }))

    await Promise.all(
      Array.from({ length: 10 }, (_item, index) =>
        collect(scheduler.schedule(request({ task_id: `task_${index}` })))
      )
    )

    expect(alpha.runCount).toBeGreaterThan(0)
    expect(beta.runCount).toBeGreaterThan(0)
    expect(alpha.runCount + beta.runCount).toBe(10)
    scheduler.dispose()
  })
})

describe('ProviderScheduler 故障转移与重试', () => {
  it('fails over to a healthy node when the target fails before any output', async () => {
    const broken = new FakeReasoner('broken', failingFactory(retryableError()))
    const healthy = new FakeReasoner('healthy', successFactory('recovered'))
    const scheduler = new ProviderScheduler({
      healthCheckEnabled: false,
      retryBackoffMs: 0,
      defaultMaxAttempts: 2
    })
    scheduler.registerProvider(spec('broken', broken, { priority: 200 }))
    scheduler.registerProvider(spec('healthy', healthy, { priority: 100 }))

    const events = await collect(scheduler.schedule(request()))
    const selected = events.filter((event) => event.type === 'provider.selected')

    expect(selected).toHaveLength(2)
    expect(events.some((event) => event.type === 'provider.retry')).toBe(true)
    expect(failedEvent(events)).toBeNull()

    const snapshot = scheduler.getSnapshot()
    expect(snapshot.providers.find((item) => item.provider_id === 'broken')?.failures).toBe(1)
    expect(snapshot.providers.find((item) => item.provider_id === 'healthy')?.successes).toBe(1)
    expect(snapshot.metrics.failed_over).toBe(1)
    expect(snapshot.metrics.completed).toBe(1)
    scheduler.dispose()
  })

  it('retries the same node when it is the only candidate', async () => {
    const flaky = new FakeReasoner('flaky', async function* (_request, runIndex) {
      if (runIndex === 1) {
        yield { type: 'failed', error: retryableError() }
        return
      }
      yield { type: 'completed', text: 'second try' }
    })
    const scheduler = new ProviderScheduler({
      healthCheckEnabled: false,
      retryBackoffMs: 0,
      defaultMaxAttempts: 2
    })
    scheduler.registerProvider(spec('flaky', flaky))

    const events = await collect(scheduler.schedule(request()))
    const selected = events.filter(
      (event): event is Extract<ProviderSchedulerEvent, { type: 'provider.selected' }> =>
        event.type === 'provider.selected'
    )

    expect(selected.map((event) => event.reason)).toEqual(['primary', 'retry'])
    expect(failedEvent(events)).toBeNull()
    expect(flaky.runCount).toBe(2)
    expect(scheduler.getSnapshot().metrics.retried).toBe(1)
    scheduler.dispose()
  })

  it('does not fail over once visible output has been produced', async () => {
    const partial = new FakeReasoner('partial', async function* () {
      yield { type: 'message.delta', text: 'half an answer' }
      yield { type: 'failed', error: retryableError() }
    })
    const backup = new FakeReasoner('backup', successFactory())
    const scheduler = new ProviderScheduler({
      healthCheckEnabled: false,
      retryBackoffMs: 0,
      defaultMaxAttempts: 3
    })
    scheduler.registerProvider(spec('partial', partial, { priority: 200 }))
    scheduler.registerProvider(spec('backup', backup, { priority: 100 }))

    const events = await collect(scheduler.schedule(request()))

    expect(failedEvent(events)?.code).toBe('provider.test_failure')
    expect(backup.runCount).toBe(0)
    expect(partial.runCount).toBe(1)
    scheduler.dispose()
  })

  it('fails with a queue timeout instead of hanging forever', async () => {
    const gate = deferred()
    const busy = new FakeReasoner('busy', async function* () {
      await gate.promise
      yield { type: 'completed', text: 'slow' }
    })
    const scheduler = new ProviderScheduler({ healthCheckEnabled: false })
    scheduler.registerProvider(spec('busy', busy))

    const slow = collect(scheduler.schedule(request({ task_id: 'slow' })))
    await delay(5)
    const rejected = await collect(
      scheduler.schedule(request({ task_id: 'waiting', queue_timeout_ms: 10 }))
    )

    expect(failedEvent(rejected)?.code).toBe('provider.queue_timeout')
    gate.resolve()
    await slow
    scheduler.dispose()
  })

  it('skips nodes that report unavailable during health checks', async () => {
    const offline = new FakeReasoner('offline', successFactory())
    offline.available = false
    const online = new FakeReasoner('online', successFactory())
    const scheduler = new ProviderScheduler({ healthCheckEnabled: false })
    scheduler.registerProvider(spec('offline', offline, { priority: 300 }))
    scheduler.registerProvider(spec('online', online, { priority: 100 }))

    await scheduler.refreshHealth()
    const events = await collect(scheduler.schedule(request()))

    expect(failedEvent(events)).toBeNull()
    expect(offline.runCount).toBe(0)
    expect(online.runCount).toBe(1)
    const snapshot = scheduler.getSnapshot()
    expect(snapshot.providers.find((item) => item.provider_id === 'offline')?.health).toBe('unhealthy')
    scheduler.dispose()
  })

  it('does not offer providers for unsupported task kinds', async () => {
    const scheduler = new ProviderScheduler({ healthCheckEnabled: false })
    scheduler.registerProvider(spec('alpha', new FakeReasoner('alpha', successFactory())))
    const events = await collect(scheduler.schedule(request({ kind: 'review' })))

    expect(failedEvent(events)?.code).toBe('provider.unavailable')
    scheduler.dispose()
  })
})

describe('ProviderScheduler 取消与超时', () => {
  it('propagates cancellation to the running attempt', async () => {
    const controller = new AbortController()
    let aborted = false
    const reasoner = new FakeReasoner('alpha', async function* (runRequest) {
      await delay(20)
      aborted = runRequest.signal.aborted
      if (!runRequest.signal.aborted) {
        yield { type: 'completed', text: 'too late' }
      }
    })
    const scheduler = new ProviderScheduler({ healthCheckEnabled: false })
    scheduler.registerProvider(spec('alpha', reasoner))

    const iterator = scheduler
      .schedule(request({ signal: controller.signal }))[Symbol.asyncIterator]()
    const first = await iterator.next()
    expect(first.value?.type).toBe('provider.selected')

    controller.abort()
    await iterator.next()

    expect(aborted).toBe(true)
    expect(scheduler.getSnapshot().metrics.cancelled).toBe(1)
    scheduler.dispose()
  })

  it('times out a hung provider and counts the timeout', async () => {
    const reasoner = new FakeReasoner('slow', async function* (runRequest) {
      await delay(100)
      if (!runRequest.signal.aborted) {
        yield { type: 'completed', text: 'late' }
      }
    })
    const scheduler = new ProviderScheduler({
      healthCheckEnabled: false,
      retryBackoffMs: 0,
      defaultMaxAttempts: 1
    })
    scheduler.registerProvider(spec('slow', reasoner))

    const events = await collect(
      scheduler.schedule(request({ timeout_ms: 20, queue_timeout_ms: 1_000 }))
    )

    expect(failedEvent(events)?.code).toBe('provider.timeout')
    expect(scheduler.getSnapshot().metrics.timed_out).toBe(1)
    scheduler.dispose()
  })
})
