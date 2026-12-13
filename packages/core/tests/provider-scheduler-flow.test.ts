import { describe, expect, it } from 'vitest'
import type { AgentError } from '@agent-demo/protocol'
import { AppDatabase } from '../src/db/database'
import { SqliteTaskPersistence } from '../src/db/repositories/sqlite-task-persistence'
import { MockEngine, type CoreNotifier } from '../src/engine/mock-engine'
import { resolveReasonerProviderSpecs } from '../src/reasoner/discovery'
import { ProviderScheduler } from '../src/reasoner/provider-scheduler'
import type {
  Reasoner,
  ReasonerDescription,
  ReasonerEvent,
  ReasonerRequest
} from '../src/reasoner/types'

class ScriptedReasoner implements Reasoner {
  readonly id: string
  readonly requests: ReasonerRequest[] = []
  private readonly events: ReasonerEvent[]

  constructor(id: string, events: ReasonerEvent[]) {
    this.id = id
    this.events = events
  }

  async describe(): Promise<ReasonerDescription> {
    return {
      id: this.id,
      available: true,
      version: 'test',
      compat_version: null,
      detail: null
    }
  }

  async *run(request: ReasonerRequest): AsyncGenerator<ReasonerEvent, void, void> {
    this.requests.push(request)
    for (const event of this.events) {
      if (request.signal.aborted) {
        return
      }
      yield event
    }
  }
}

const FAILURE: AgentError = {
  code: 'transport_error',
  message: 'node unavailable',
  retryable: true,
  source: 'model'
}

function createEngine(
  scheduler: ProviderScheduler,
  reasoner: Reasoner
): { engine: MockEngine; persistence: SqliteTaskPersistence } {
  const db = new AppDatabase(':memory:')
  const persistence = new SqliteTaskPersistence(db)
  const notify: CoreNotifier = () => undefined
  const engine = new MockEngine({
    notify,
    workspaceRoot: process.cwd(),
    coreVersion: 'test',
    persistence,
    reasoner,
    providerScheduler: scheduler
  })
  return { engine, persistence }
}

async function waitForDone(engine: MockEngine, threadId: string): Promise<void> {
  const deadline = Date.now() + 10_000
  while (!['completed', 'failed', 'cancelled'].includes(engine.getThread(threadId).thread.status)) {
    if (Date.now() > deadline) {
      throw new Error('thread did not finish in time')
    }
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

describe('ProviderScheduler 与引擎的端到端链路', () => {
  it('fails over to the backup node and completes the task with real output', async () => {
    const primary = new ScriptedReasoner('primary', [
      { type: 'failed', error: FAILURE }
    ])
    const backup = new ScriptedReasoner('backup', [
      { type: 'session.started', session_id: 'session-backup' },
      { type: 'message.completed', text: 'backup node handled the task' },
      { type: 'completed', text: 'backup node handled the task' }
    ])
    const scheduler = new ProviderScheduler({
      healthCheckEnabled: false,
      retryBackoffMs: 0,
      defaultMaxAttempts: 2
    })
    scheduler.registerProvider({
      provider_id: 'primary',
      display_name: 'Primary',
      reasoner: primary,
      capabilities: ['code'],
      priority: 200,
      weight: 1,
      max_concurrency: 1
    })
    scheduler.registerProvider({
      provider_id: 'backup',
      display_name: 'Backup',
      reasoner: backup,
      capabilities: ['code'],
      priority: 100,
      weight: 1,
      max_concurrency: 1
    })

    const { engine, persistence } = createEngine(scheduler, primary)
    const created = engine.createThread({
      title: '故障转移',
      prompt: '生成一份总结',
      workspace_root: process.cwd(),
      permission_policy: 'readonly',
      context: null,
      auto_start: true
    })
    const threadId = created.thread.thread_id
    await waitForDone(engine, threadId)

    const detail = engine.getThread(threadId)
    expect(detail.thread.status).toBe('completed')
    expect(detail.items.some((item) => item.kind === 'artifact')).toBe(true)

    const report = detail.items.find((item) => item.kind === 'artifact')
    if (report?.kind !== 'artifact') {
      throw new Error('missing report artifact')
    }
    const artifact = engine.getArtifact({ artifact_id: report.artifact_id, revision_id: null })
    const revision = artifact.revision
    expect(
      revision.body.representation === 'document'
        ? revision.body.content.text
        : ''
    ).toContain('backup node handled the task')

    const snapshot = engine.listProviders()
    expect(primary.requests).toHaveLength(1)
    expect(backup.requests).toHaveLength(1)
    expect(snapshot.metrics.completed).toBe(1)
    expect(snapshot.metrics.failed_over).toBe(1)
    expect(
      snapshot.providers.find((item) => item.provider_id === 'backup')?.successes
    ).toBe(1)

    persistence.close()
    scheduler.dispose()
  })

  it('fails the task honestly when every node is down', async () => {
    const broken = new ScriptedReasoner('broken', [
      { type: 'failed', error: { ...FAILURE, retryable: false } }
    ])
    const scheduler = new ProviderScheduler({
      healthCheckEnabled: false,
      retryBackoffMs: 0
    })
    scheduler.registerProvider({
      provider_id: 'broken',
      display_name: 'Broken',
      reasoner: broken,
      capabilities: ['code'],
      priority: 100,
      weight: 1,
      max_concurrency: 1
    })

    const { engine, persistence } = createEngine(scheduler, broken)
    const created = engine.createThread({
      title: '失败必须失败',
      prompt: '执行任务',
      workspace_root: process.cwd(),
      permission_policy: 'readonly',
      context: null,
      auto_start: true
    })
    const threadId = created.thread.thread_id
    await waitForDone(engine, threadId)

    const detail = engine.getThread(threadId)
    expect(detail.thread.status).toBe('failed')
    expect(detail.items.some((item) => item.kind === 'artifact')).toBe(false)
    expect(engine.listProviders().metrics.failed).toBe(1)

    persistence.close()
    scheduler.dispose()
  })
})

describe('Provider 动态发现', () => {
  it('discovers the codex node only when the real engine is enabled', () => {
    expect(resolveReasonerProviderSpecs({ AGENT_CORE_ENGINE: 'mock' })).toEqual([])

    const specs = resolveReasonerProviderSpecs({
      AGENT_CORE_ENGINE: 'codex',
      AGENT_CORE_REASONER_CONCURRENCY: '3'
    })
    expect(specs).toHaveLength(1)
    expect(specs[0]?.provider_id).toBe('codex_cli')
    expect(specs[0]?.max_concurrency).toBe(3)
  })

  it('supports multiple discovered nodes with explicit capabilities', () => {
    const specs = resolveReasonerProviderSpecs({
      AGENT_CORE_ENGINE: 'real',
      AGENT_CORE_REASONER_PROVIDERS: JSON.stringify([
        { provider_id: 'codex_a', max_concurrency: 2, priority: 100 },
        {
          provider_id: 'codex_b',
          capabilities: ['review'],
          priority: 200,
          max_concurrency: 1
        }
      ])
    })

    expect(specs.map((spec) => spec.provider_id)).toEqual(['codex_a', 'codex_b'])
    expect(specs[1]?.capabilities).toEqual(['review'])
  })

  it('rejects malformed discovery payloads instead of silently degrading', () => {
    expect(() =>
      resolveReasonerProviderSpecs({
        AGENT_CORE_ENGINE: 'codex',
        AGENT_CORE_REASONER_PROVIDERS: 'not-json'
      })
    ).toThrow(/not valid JSON/)
  })
})
