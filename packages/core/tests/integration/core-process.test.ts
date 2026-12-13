import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { TaskDetail } from '@agent-demo/protocol'
import { TestCore } from '../helpers/test-core'

async function expectRpcError(promise: Promise<unknown>, code: number): Promise<void> {
  try {
    await promise
    throw new Error(`Expected JSON-RPC error ${code}, but request resolved`)
  } catch (error) {
    expect((error as { code?: number }).code).toBe(code)
  }
}

async function waitForPermissionPause(
  core: TestCore,
  taskId: string
): Promise<{ nodeId: string; pauseId: string }> {
  const event = (await core.waitFor((method, params) => {
    const value = params as {
      task_id?: string
      kind?: string
      payload?: { pause?: { reason?: string } }
    }
    return (
      method === 'event.topology' &&
      value.task_id === taskId &&
      value.kind === 'node.paused' &&
      value.payload?.pause?.reason === 'permission'
    )
  })) as {
    node_id: string
    payload: { pause: { pause_id: string } }
  }

  return {
    nodeId: event.node_id,
    pauseId: event.payload.pause.pause_id
  }
}

async function waitForArtifact(
  core: TestCore,
  taskId: string
): Promise<{ artifactId: string; revisionId: string }> {
  const event = (await core.waitFor((method, params) => {
    const value = params as {
      task_id?: string
      kind?: string
      payload?: { artifact?: { kind?: string } }
    }
    return (
      method === 'event.topology' &&
      value.task_id === taskId &&
      value.kind === 'artifact.published' &&
      value.payload?.artifact?.kind === 'code_diff'
    )
  })) as {
    payload: {
      artifact: { artifact_id: string }
      revision: { revision_id: string }
    }
  }

  return {
    artifactId: event.payload.artifact.artifact_id,
    revisionId: event.payload.revision.revision_id
  }
}

async function waitForTaskCompleted(
  core: TestCore,
  taskId: string
): Promise<void> {
  await core.waitFor((method, params) => {
    const value = params as { task_id?: string; status?: string }
    return (
      method === 'task.changed' &&
      value.task_id === taskId &&
      value.status === 'completed'
    )
  })
}

describe('Core process integration', () => {
  it('enforces auth/validation and persists task, artifact and comment across restart', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'agent-core-it-'))
    const workspaceRoot = join(dataDir, 'workspace')
    const token = randomBytes(32).toString('hex')

    let first: TestCore | null = null
    let second: TestCore | null = null

    try {
      first = await TestCore.start({ dataDir, token, workspaceRoot })
      await first.waitFor((method) => method === 'core.ready')

      await expectRpcError(
        first.connection.sendRequest('runtime.ping', {}),
        1013
      )

      const beforeAuth = (await first.connection.sendRequest(
        'auth.status',
        {}
      )) as { authenticated: boolean }
      expect(beforeAuth.authenticated).toBe(false)

      await first.authenticate()
      const ping = (await first.connection.sendRequest('runtime.ping', {})) as {
        pong: boolean
      }
      expect(ping.pong).toBe(true)

      await expectRpcError(
        first.connection.sendRequest('task.get', {}),
        -32602
      )

      const detail = (await first.connection.sendRequest('task.create', {
        title: 'Integration Task',
        prompt: '修改 greet 函数',
        workspace_root: workspaceRoot,
        context: null,
        permission_policy: 'ask',
        mock: { step_delay_ms: 20, approval_mode: 'ask_all_writes' },
        auto_start: true
      })) as TaskDetail
      const taskId = detail.task.task_id

      const pause = await waitForPermissionPause(first, taskId)
      await first.connection.sendRequest('rpc.resume_node', {
        task_id: taskId,
        node_id: pause.nodeId,
        pause_id: pause.pauseId,
        action: { type: 'approve', remember: null }
      })

      await waitForTaskCompleted(first, taskId)
      const artifact = await waitForArtifact(first, taskId)

      const completed = (await first.connection.sendRequest('task.get', {
        task_id: taskId
      })) as TaskDetail
      expect(completed.task.status).toBe('completed')
      expect(completed.artifacts.length).toBeGreaterThan(0)

      const comment = (await first.connection.sendRequest(
        'artifact.comment.create',
        {
          artifact_id: artifact.artifactId,
          revision_id: artifact.revisionId,
          anchor: {
            target: 'diff',
            file_path: 'src/app.ts',
            hunk_id: 'hunk-1',
            side: 'new',
            start_line: 2,
            end_line: 3,
            selected_text: null,
            line_ids: ['new:2', 'new:3']
          },
          body: '请补充空值保护',
          severity: 'issue'
        }
      )) as { comment_id: string }

      await first.stop()
      first = null

      second = await TestCore.start({ dataDir, token, workspaceRoot })
      await second.waitFor((method) => method === 'core.ready')
      await second.authenticate()

      const reloaded = (await second.connection.sendRequest('task.get', {
        task_id: taskId
      })) as TaskDetail
      expect(reloaded.task.status).toBe('completed')
      expect(reloaded.artifacts.length).toBeGreaterThan(0)

      const artifactDetail = (await second.connection.sendRequest('artifact.get', {
        artifact_id: artifact.artifactId,
        revision_id: artifact.revisionId
      })) as { comments: Array<{ comment_id: string }> }
      expect(
        artifactDetail.comments.some(
          (item) => item.comment_id === comment.comment_id
        )
      ).toBe(true)

      const list = (await second.connection.sendRequest('task.list', {
        workspace_root: workspaceRoot,
        status: null,
        limit: 10,
        cursor: null
      })) as { tasks: Array<{ task_id: string }> }
      expect(list.tasks.some((task) => task.task_id === taskId)).toBe(true)
    } finally {
      if (first) {
        await first.stop()
      }
      if (second) {
        await second.stop()
      }
      rmSync(dataDir, {
        recursive: true,
        force: true,
        maxRetries: 10,
        retryDelay: 100
      })
    }
  })

  it('marks interrupted tasks as failed after Core restart', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'agent-core-it-recovery-'))
    const workspaceRoot = join(dataDir, 'workspace')
    const token = randomBytes(32).toString('hex')

    let first: TestCore | null = null
    let second: TestCore | null = null

    try {
      first = await TestCore.start({ dataDir, token, workspaceRoot })
      await first.waitFor((method) => method === 'core.ready')
      await first.authenticate()

      const detail = (await first.connection.sendRequest('task.create', {
        title: 'Interrupted Task',
        prompt: '修改 greet 函数',
        workspace_root: workspaceRoot,
        context: null,
        permission_policy: 'ask',
        mock: { step_delay_ms: 20, approval_mode: 'ask_all_writes' },
        auto_start: true
      })) as TaskDetail
      const taskId = detail.task.task_id
      const pause = await waitForPermissionPause(first, taskId)

      await first.stop()
      first = null

      second = await TestCore.start({ dataDir, token, workspaceRoot })
      await second.waitFor((method) => method === 'core.ready')
      await second.authenticate()

      const reloaded = (await second.connection.sendRequest('task.get', {
        task_id: taskId
      })) as TaskDetail

      expect(reloaded.task.status).toBe('failed')
      expect(reloaded.pending_permissions).toHaveLength(0)
      const pausedNode = reloaded.topology.nodes.find(
        (node) => node.node_id === pause.nodeId
      )
      expect(pausedNode?.status).toBe('failed')
      expect(pausedNode?.error?.code).toBe('CORE_RESTARTED')
    } finally {
      if (first) {
        await first.stop()
      }
      if (second) {
        await second.stop()
      }
      rmSync(dataDir, {
        recursive: true,
        force: true,
        maxRetries: 10,
        retryDelay: 100
      })
    }
  })

  it('starts a queued task and replays persisted events after restart', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'agent-core-it-start-'))
    const workspaceRoot = join(dataDir, 'workspace')
    const token = randomBytes(32).toString('hex')

    let first: TestCore | null = null
    let second: TestCore | null = null

    try {
      first = await TestCore.start({ dataDir, token, workspaceRoot })
      await first.waitFor((method) => method === 'core.ready')
      await first.authenticate()

      const detail = (await first.connection.sendRequest('task.create', {
        title: 'Queued Task',
        prompt: '修改 greet 函数',
        workspace_root: workspaceRoot,
        context: null,
        permission_policy: 'ask',
        mock: { step_delay_ms: 10, approval_mode: 'never_ask' },
        auto_start: false
      })) as TaskDetail
      const taskId = detail.task.task_id
      expect(detail.task.status).toBe('queued')

      const started = (await first.connection.sendRequest('task.start', {
        task_id: taskId
      })) as { status: string }
      expect(started.status).toBe('planning')

      await expectRpcError(
        first.connection.sendRequest('task.start', { task_id: taskId }),
        1009
      )

      await waitForTaskCompleted(first, taskId)

      const logs = (await first.connection.sendRequest('runtime.logs.list', {
        limit: null,
        level: null
      })) as { logs: Array<{ message: string; scope: string }> }
      expect(
        logs.logs.some(
          (entry) => entry.scope === 'task' && entry.message === 'Task completed'
        )
      ).toBe(true)

      const invocations = (await first.connection.sendRequest(
        'model.invocations.list',
        { task_id: taskId, limit: null }
      )) as { invocations: Array<{ route_id: string }> }
      expect(invocations.invocations.length).toBeGreaterThan(0)

      const replayBefore = (await first.connection.sendRequest(
        'task.events.replay',
        { task_id: taskId, since_sequence: 0, limit: null }
      )) as { events: unknown[]; latest_sequence: number; truncated: boolean }
      expect(replayBefore.events.length).toBeGreaterThan(0)
      expect(replayBefore.truncated).toBe(false)

      const limited = (await first.connection.sendRequest('task.events.replay', {
        task_id: taskId,
        since_sequence: 0,
        limit: 2
      })) as { events: unknown[]; truncated: boolean }
      expect(limited.events).toHaveLength(2)
      expect(limited.truncated).toBe(true)

      await first.stop()
      first = null

      second = await TestCore.start({ dataDir, token, workspaceRoot })
      await second.waitFor((method) => method === 'core.ready')
      await second.authenticate()

      const replayAfter = (await second.connection.sendRequest(
        'task.events.replay',
        { task_id: taskId, since_sequence: 0, limit: null }
      )) as { events: unknown[]; latest_sequence: number; truncated: boolean }

      expect(replayAfter.latest_sequence).toBe(replayBefore.latest_sequence)
      expect(replayAfter.events).toHaveLength(replayBefore.events.length)
      expect(replayAfter.truncated).toBe(false)

      const invocationsAfter = (await second.connection.sendRequest(
        'model.invocations.list',
        { task_id: taskId, limit: null }
      )) as { invocations: unknown[] }
      expect(invocationsAfter.invocations).toHaveLength(
        invocations.invocations.length
      )
    } finally {
      if (first) {
        await first.stop()
      }
      if (second) {
        await second.stop()
      }
      rmSync(dataDir, {
        recursive: true,
        force: true,
        maxRetries: 10,
        retryDelay: 100
      })
    }
  })

  it('revokes the session on auth.logout and allows re-authentication', async () => {
    const core = await TestCore.start()
    try {
      await core.waitFor((method) => method === 'core.ready')
      await core.authenticate()

      const result = (await core.connection.sendRequest('auth.logout', {})) as {
        authenticated: boolean
        session_id: string | null
      }
      expect(result.authenticated).toBe(false)
      expect(result.session_id).toBeNull()

      await expectRpcError(
        core.connection.sendRequest('runtime.ping', {}),
        1013
      )

      await core.authenticate()
      const ping = (await core.connection.sendRequest('runtime.ping', {})) as {
        pong: boolean
      }
      expect(ping.pong).toBe(true)
    } finally {
      await core.stop()
      core.cleanup()
    }
  })

  it('rejects an invalid auth token', async () => {
    const core = await TestCore.start()
    try {
      await core.waitFor((method) => method === 'core.ready')
      await expectRpcError(
        core.connection.sendRequest('auth.authenticate', {
          token: 'f'.repeat(64)
        }),
        1013
      )

      const status = (await core.connection.sendRequest('auth.status', {})) as {
        authenticated: boolean
      }
      expect(status.authenticated).toBe(false)
    } finally {
      await core.stop()
      core.cleanup()
    }
  })
})
