import { describe, expect, it } from 'vitest'
import { AppDatabase } from '../src/db/database'
import { SqliteTaskPersistence } from '../src/db/repositories/sqlite-task-persistence'
import { MockEngine, type CoreNotifier } from '../src/engine/mock-engine'
import type {
  Reasoner,
  ReasonerDescription,
  ReasonerEvent,
  ReasonerRequest
} from '../src/reasoner/types'

/** 脚本化 Reasoner：验证线程多轮续接与中断语义，不触达真实 CLI。 */
class ScriptedReasoner implements Reasoner {
  readonly id = 'scripted'
  readonly requests: ReasonerRequest[] = []
  private readonly events: ReasonerEvent[]
  private readonly delayMs: number

  constructor(events: ReasonerEvent[], delayMs = 0) {
    this.events = events
    this.delayMs = delayMs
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
      if (this.delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, this.delayMs))
      }
      if (request.signal.aborted) {
        return
      }
      yield event
    }
  }
}

const SUCCESS_EVENTS: ReasonerEvent[] = [
  { type: 'session.started', session_id: 'session-1' },
  { type: 'turn.started' },
  { type: 'command.started', call_id: 'call-1', command: 'rg greet -n src' },
  {
    type: 'command.completed',
    call_id: 'call-1',
    command: 'rg greet -n src',
    exit_code: 0,
    output: 'src/app.ts:3:export function greet',
    ok: true
  },
  { type: 'message.completed', text: '已定位 greet，准备修改。' },
  { type: 'completed', text: '已定位 greet，准备修改。' }
]

function createEngine(reasoner: Reasoner): {
  engine: MockEngine
  persistence: SqliteTaskPersistence
} {
  const db = new AppDatabase(':memory:')
  const persistence = new SqliteTaskPersistence(db)
  const notify: CoreNotifier = () => undefined
  const engine = new MockEngine({
    notify,
    workspaceRoot: process.cwd(),
    coreVersion: 'test',
    persistence,
    reasoner
  })
  return { engine, persistence }
}

async function waitFor(
  engine: MockEngine,
  threadId: string,
  predicate: (status: string) => boolean
): Promise<void> {
  const deadline = Date.now() + 10_000
  while (!predicate(engine.getThread(threadId).thread.status)) {
    if (Date.now() > deadline) {
      throw new Error(`Thread ${threadId} did not reach expected status in time`)
    }
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

describe('thread flow', () => {
  it('creates a thread and exposes a timeline assembled from real events', async () => {
    const reasoner = new ScriptedReasoner(SUCCESS_EVENTS)
    const { engine, persistence } = createEngine(reasoner)

    const created = engine.createThread({
      title: '改 greet',
      prompt: '修改 greet 函数',
      workspace_root: process.cwd(),
      permission_policy: 'readonly',
      context: null,
      auto_start: true
    })
    const threadId = created.thread.thread_id
    expect(threadId).toBe(created.thread.task_id)

    await waitFor(engine, threadId, (status) => status === 'completed')

    const detail = engine.getThread(threadId)
    const kinds = detail.items.map((item) => item.kind)
    expect(kinds).toContain('message')
    expect(kinds).toContain('tool_call')
    expect(kinds).toContain('artifact')

    const userMessage = detail.items.find(
      (item) => item.kind === 'message' && item.role === 'user'
    )
    if (userMessage?.kind !== 'message') {
      throw new Error('missing user message in thread timeline')
    }
    expect(userMessage.text).toBe('修改 greet 函数')

    const tool = detail.items.find((item) => item.kind === 'tool_call')
    if (tool?.kind !== 'tool_call') {
      throw new Error('missing tool call in thread timeline')
    }
    expect(tool.command).toBe('rg greet -n src')
    expect(tool.status).toBe('completed')
    expect(tool.output).toContain('src/app.ts:3')

    // 会话 ID 必须落盘，供下一轮续接。
    expect(detail.thread.agent_session_id).toBe('session-1')
    const reloaded = persistence.loadAll().tasks[0]
    expect(reloaded?.agentSessionId).toBe('session-1')

    const listed = engine.listThreads({ workspace_root: null, limit: null })
    expect(listed.threads).toHaveLength(1)
    expect(listed.threads[0]?.run_state).toBe('idle')
    expect(listed.threads[0]?.message_count).toBeGreaterThan(0)

    persistence.close()
  })

  it('resumes the same reasoner session on the next user turn', async () => {
    const reasoner = new ScriptedReasoner(SUCCESS_EVENTS)
    const { engine, persistence } = createEngine(reasoner)

    const created = engine.createThread({
      title: '多轮',
      prompt: '第一轮：定位 greet',
      workspace_root: process.cwd(),
      permission_policy: 'readonly',
      context: null,
      auto_start: true
    })
    const threadId = created.thread.thread_id
    await waitFor(engine, threadId, (status) => status === 'completed')

    const sent = engine.sendThreadMessage({
      thread_id: threadId,
      text: '第二轮：把返回值改成大写',
      permission_policy: null
    })
    expect(sent.queued).toBe(true)
    await waitFor(engine, threadId, (status) => status === 'completed')

    expect(reasoner.requests).toHaveLength(2)
    expect(reasoner.requests[0]?.session_id).toBeNull()
    expect(reasoner.requests[1]?.session_id).toBe('session-1')
    expect(reasoner.requests[1]?.prompt).toBe('第二轮：把返回值改成大写')

    const userMessages = engine
      .getThread(threadId)
      .items.filter((item) => item.kind === 'message' && item.role === 'user')
    expect(userMessages.map((item) => (item.kind === 'message' ? item.text : ''))).toEqual([
      '第一轮：定位 greet',
      '第二轮：把返回值改成大写'
    ])

    persistence.close()
  })

  it('rejects a new turn while the thread is still running', async () => {
    const reasoner = new ScriptedReasoner(SUCCESS_EVENTS, 80)
    const { engine, persistence } = createEngine(reasoner)

    const created = engine.createThread({
      title: '并发保护',
      prompt: '长任务',
      workspace_root: process.cwd(),
      permission_policy: 'readonly',
      context: null,
      auto_start: true
    })
    const threadId = created.thread.thread_id

    const deadline = Date.now() + 5_000
    while (reasoner.requests.length === 0) {
      if (Date.now() > deadline) {
        throw new Error('reasoner never started')
      }
      await new Promise((resolve) => setTimeout(resolve, 20))
    }

    expect(() =>
      engine.sendThreadMessage({
        thread_id: threadId,
        text: '插队消息',
        permission_policy: null
      })
    ).toThrowError(/仍在执行/)

    engine.interruptThread({ thread_id: threadId, reason: 'test' })
    await waitFor(engine, threadId, (status) => status === 'cancelled')
    expect(reasoner.requests[0]?.signal.aborted).toBe(true)

    persistence.close()
  })

  it('interrupts an idle thread idempotently without faking execution', async () => {
    const reasoner = new ScriptedReasoner(SUCCESS_EVENTS)
    const { engine, persistence } = createEngine(reasoner)

    const created = engine.createThread({
      title: '已完成',
      prompt: '短任务',
      workspace_root: process.cwd(),
      permission_policy: 'readonly',
      context: null,
      auto_start: true
    })
    const threadId = created.thread.thread_id
    await waitFor(engine, threadId, (status) => status === 'completed')

    const result = engine.interruptThread({ thread_id: threadId, reason: null })
    expect(result.interrupted).toBe(false)
    expect(result.thread.status).toBe('completed')

    persistence.close()
  })
})
