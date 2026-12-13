import { describe, expect, it } from 'vitest'
import type { TopologyEvent } from '@agent-demo/protocol'
import { AppDatabase } from '../src/db/database'
import { SqliteTaskPersistence } from '../src/db/repositories/sqlite-task-persistence'
import { MockEngine, type CoreNotifier } from '../src/engine/mock-engine'
import type {
  Reasoner,
  ReasonerDescription,
  ReasonerEvent,
  ReasonerRequest
} from '../src/reasoner/types'

/** 用脚本化事件流替代真实 CLI，验证引擎侧事件映射与状态收口。 */
class ScriptedReasoner implements Reasoner {
  readonly id = 'scripted'
  readonly requests: ReasonerRequest[] = []
  readonly events: ReasonerEvent[]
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

async function waitFor(
  engine: MockEngine,
  taskId: string,
  predicate: (status: string) => boolean
): Promise<void> {
  const deadline = Date.now() + 10_000
  while (!predicate(engine.getTask(taskId).task.status)) {
    if (Date.now() > deadline) {
      throw new Error(`Task ${taskId} did not reach expected status in time`)
    }
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

function createEngine(
  reasoner: Reasoner,
  onEvent?: (event: TopologyEvent) => void
): { engine: MockEngine; persistence: SqliteTaskPersistence } {
  const db = new AppDatabase(':memory:')
  const persistence = new SqliteTaskPersistence(db)
  const notify: CoreNotifier = (method, params) => {
    if (method === 'event.topology') {
      onEvent?.(params as TopologyEvent)
    }
  }
  const engine = new MockEngine({
    notify,
    workspaceRoot: process.cwd(),
    coreVersion: 'test',
    persistence,
    reasoner
  })
  return { engine, persistence }
}

function startTask(engine: MockEngine): string {
  const detail = engine.createTask({
    title: '审阅仓库',
    prompt: '找出所有 TODO 并给出整改建议',
    workspace_root: process.cwd(),
    context: null,
    permission_policy: 'auto_safe',
    mock: { step_delay_ms: 0, approval_mode: 'ask_all_writes' },
    auto_start: true
  })
  return detail.task.task_id
}

describe('MockEngine real reasoner flow', () => {
  it('mirrors real CLI events into tool nodes and a real artifact', async () => {
    const events: TopologyEvent[] = []
    const reasoner = new ScriptedReasoner([
      { type: 'session.started', session_id: 'session-1' },
      { type: 'turn.started' },
      { type: 'command.started', call_id: 'call-1', command: 'rg TODO -n src' },
      {
        type: 'command.completed',
        call_id: 'call-1',
        command: 'rg TODO -n src',
        exit_code: 0,
        output: 'src/a.ts:3:TODO fix',
        ok: true
      },
      { type: 'message.completed', text: '共 1 处 TODO，建议补齐类型标注。' },
      { type: 'completed', text: '共 1 处 TODO，建议补齐类型标注。' }
    ])
    const { engine, persistence } = createEngine(reasoner, (event) => events.push(event))

    const taskId = startTask(engine)
    await waitFor(engine, taskId, (status) => status === 'completed')

    const detail = engine.getTask(taskId)
    expect(detail.task.engine).toBe('real')

    const kinds = events.map((event) => event.kind)
    expect(kinds).toContain('tool.call.requested')
    expect(kinds).toContain('tool.call.completed')

    const completed = events.find((event) => event.kind === 'tool.call.completed')
    if (completed?.kind !== 'tool.call.completed') {
      throw new Error('missing tool.call.completed')
    }
    expect(completed.payload.result.ok).toBe(true)
    expect(completed.payload.result.output).toMatchObject({
      command: 'rg TODO -n src',
      exit_code: 0,
      stdout: 'src/a.ts:3:TODO fix'
    })

    // 产物内容必须来自真实输出
    const artifacts = engine.listArtifacts({ task_id: taskId, branch_id: null, step_id: null }).artifacts
    expect(artifacts).toHaveLength(1)
    expect(artifacts[0]?.tags).toContain('reasoner')

    // 只读沙箱：第一阶段不允许写入
    expect(reasoner.requests[0]?.sandbox).toBe('read-only')

    persistence.close()
  })

  it('fails the task instead of reporting success when the reasoner fails', async () => {
    const reasoner = new ScriptedReasoner([
      { type: 'turn.started' },
      { type: 'notice', message: 'Reconnecting... 1/5', retryable: true },
      {
        type: 'failed',
        error: {
          code: 'REASONER_FAILED',
          message: 'Failed to refresh token: 400 Bad Request',
          retryable: true,
          source: 'model'
        }
      }
    ])
    const { engine, persistence } = createEngine(reasoner)

    const taskId = startTask(engine)
    await waitFor(engine, taskId, (status) => status === 'failed')

    const detail = engine.getTask(taskId)
    expect(detail.task.status).toBe('failed')
    expect(engine.listArtifacts({ task_id: taskId, branch_id: null, step_id: null }).artifacts).toHaveLength(0)
    expect(engine.getRuntimeStatus().last_error?.code).toBe('REASONER_FAILED')

    persistence.close()
  })

  it('aborts the reasoner when the task is cancelled', async () => {
    const reasoner = new ScriptedReasoner(
      [
        { type: 'turn.started' },
        { type: 'command.started', call_id: 'call-1', command: 'sleep 5' },
        {
          type: 'command.completed',
          call_id: 'call-1',
          command: 'sleep 5',
          exit_code: 0,
          output: '',
          ok: true
        },
        { type: 'completed', text: 'done' }
      ],
      50
    )
    const { engine, persistence } = createEngine(reasoner)

    const taskId = startTask(engine)
    await waitFor(engine, taskId, () => reasoner.requests.length > 0)
    engine.cancelTask({ task_id: taskId, reason: 'user abort' })
    await waitFor(engine, taskId, (status) => status === 'cancelled')

    expect(reasoner.requests[0]?.signal.aborted).toBe(true)

    persistence.close()
  })
})
