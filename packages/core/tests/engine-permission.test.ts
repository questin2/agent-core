import { describe, expect, it } from 'vitest'
import { AppDatabase } from '../src/db/database'
import { SqliteTaskPersistence } from '../src/db/repositories/sqlite-task-persistence'
import { MockEngine, type CoreNotifier } from '../src/engine/mock-engine'

async function waitForStatus(
  engine: MockEngine,
  taskId: string,
  status: string
): Promise<void> {
  const deadline = Date.now() + 10_000
  while (engine.getTask(taskId).task.status !== status) {
    if (Date.now() > deadline) {
      throw new Error(`Task ${taskId} did not reach status ${status} in time`)
    }
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

function createEngine(notify: CoreNotifier): {
  engine: MockEngine
  persistence: SqliteTaskPersistence
} {
  const db = new AppDatabase(':memory:')
  const persistence = new SqliteTaskPersistence(db)
  const engine = new MockEngine({
    notify,
    workspaceRoot: process.cwd(),
    coreVersion: 'test',
    persistence
  })
  return { engine, persistence }
}

describe('MockEngine permission gate', () => {
  it('completes auto_safe workspace writes without approval', async () => {
    const eventKinds: string[] = []
    const notify: CoreNotifier = (method, params) => {
      if (method === 'event.topology') {
        eventKinds.push((params as { kind: string }).kind)
      }
    }
    const { engine, persistence } = createEngine(notify)

    const detail = engine.createTask({
      title: 'Auto Safe',
      prompt: '修改 greet 函数',
      workspace_root: process.cwd(),
      context: null,
      permission_policy: 'auto_safe',
      mock: { step_delay_ms: 10, approval_mode: 'ask_all_writes' },
      auto_start: true
    })
    await waitForStatus(engine, detail.task.task_id, 'completed')

    expect(eventKinds).not.toContain('node.paused')
    const approvals = engine.listPendingPermissions(detail.task.task_id)
    expect(approvals.pending).toHaveLength(0)
    expect(approvals.history.some((record) => record.verdict === 'allow')).toBe(true)

    persistence.close()
  })

  it('fails readonly tasks with PERMISSION_DENIED even under never_ask', async () => {
    const notify: CoreNotifier = () => undefined
    const { engine, persistence } = createEngine(notify)

    const detail = engine.createTask({
      title: 'Readonly',
      prompt: '修改 greet 函数',
      workspace_root: process.cwd(),
      context: null,
      permission_policy: 'readonly',
      mock: { step_delay_ms: 10, approval_mode: 'never_ask' },
      auto_start: true
    })
    await waitForStatus(engine, detail.task.task_id, 'failed')

    const task = engine.getTask(detail.task.task_id)
    const toolNode = task.topology.nodes.find((node) => node.node_type === 'tool')
    expect(toolNode?.error?.code).toBe('PERMISSION_DENIED')

    persistence.close()
  })

  it('keeps ask mode paused until the approval is resolved', async () => {
    const notify: CoreNotifier = () => undefined
    const { engine, persistence } = createEngine(notify)

    const detail = engine.createTask({
      title: 'Ask',
      prompt: '修改 greet 函数',
      workspace_root: process.cwd(),
      context: null,
      permission_policy: 'ask',
      mock: { step_delay_ms: 10, approval_mode: 'ask_all_writes' },
      auto_start: true
    })
    const taskId = detail.task.task_id
    await waitForStatus(engine, taskId, 'waiting_approval')

    const pending = engine.listPendingPermissions(taskId).pending
    expect(pending).toHaveLength(1)
    const approval = pending[0]
    if (!approval) {
      throw new Error('pending approval missing')
    }

    engine.resumeNode({
      task_id: taskId,
      node_id: approval.node_id,
      pause_id: approval.pause_id,
      action: { type: 'approve', remember: null }
    })
    await waitForStatus(engine, taskId, 'completed')

    persistence.close()
  })
})
