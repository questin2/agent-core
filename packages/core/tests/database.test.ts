import { describe, expect, it } from 'vitest'
import { RPC_ERROR_CODES } from '@agent-demo/protocol'
import type { CoreNotifier } from '../src/engine/mock-engine'
import { AppDatabase } from '../src/db/database'
import { SqliteTaskPersistence } from '../src/db/repositories/sqlite-task-persistence'
import { MockEngine } from '../src/engine/mock-engine'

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

describe('SQLite persistence layer', () => {
  it('migrates schema and round-trips a task aggregate', () => {
    const db = new AppDatabase(':memory:')
    expect(db.getSchemaVersion()).toBe(5)

    // v5 新增 MCP / Arena 三张表；迁移必须可重复执行且不破坏旧表。
    const tables = db.raw
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .all() as Array<{ name: string }>
    const names = tables.map((row) => row.name)
    expect(names).toEqual(
      expect.arrayContaining(['mcp_servers', 'mcp_calls', 'arena_runs'])
    )

    const persistence = new SqliteTaskPersistence(db)
    const notify: CoreNotifier = () => undefined
    const engine = new MockEngine({
      notify,
      workspaceRoot: process.cwd(),
      coreVersion: 'test',
      persistence
    })

    const detail = engine.createTask({
      title: 'Persistence Unit',
      prompt: '修改 greet 函数',
      workspace_root: process.cwd(),
      context: null,
      permission_policy: 'ask',
      mock: null,
      auto_start: false
    })

    const loaded = persistence.loadAll()
    expect(loaded.tasks).toHaveLength(1)

    const task = loaded.tasks[0]
    expect(task).toBeDefined()
    if (!task) {
      throw new Error('task missing after load')
    }

    expect(task.summary.task_id).toBe(detail.task.task_id)
    expect(task.summary.status).toBe('queued')
    expect(task.stepTree.root_step_id).toBe(detail.step_tree.root_step_id)
    expect(Object.keys(task.stepTree.steps)).toHaveLength(1)
    expect(Object.keys(task.stepTree.branches)).toHaveLength(1)
    expect(task.snapshots.size).toBeGreaterThan(0)
    expect(task.summary.branch_count).toBe(1)

    persistence.deleteTask(task.summary.task_id)
    expect(persistence.loadAll().tasks).toHaveLength(0)

    persistence.close()
  })

  it('saves incrementally without duplicating children and replays events from SQLite', async () => {
    const db = new AppDatabase(':memory:')
    const persistence = new SqliteTaskPersistence(db)
    const notify: CoreNotifier = () => undefined
    const engine = new MockEngine({
      notify,
      workspaceRoot: process.cwd(),
      coreVersion: 'test',
      persistence
    })

    const detail = engine.createTask({
      title: 'Incremental Persistence',
      prompt: '修改 greet 函数',
      workspace_root: process.cwd(),
      context: null,
      permission_policy: 'ask',
      mock: { step_delay_ms: 10, approval_mode: 'never_ask' },
      auto_start: true
    })
    const taskId = detail.task.task_id

    const deadline = Date.now() + 10_000
    while (engine.getTask(taskId).task.status !== 'completed') {
      if (Date.now() > deadline) {
        throw new Error('Mock task did not complete in time')
      }
      await new Promise((resolve) => setTimeout(resolve, 20))
    }

    const artifacts = engine.getTask(taskId).artifacts
    expect(artifacts).toHaveLength(2)
    expect(artifacts.filter((item) => item.kind === 'markdown_plan')).toHaveLength(1)
    const artifact = artifacts.find((item) => item.kind === 'code_diff')
    if (!artifact) {
      throw new Error('code diff artifact missing after task completion')
    }

    const view = engine.getArtifact({
      artifact_id: artifact.artifact_id,
      revision_id: null
    })
    engine.createComment({
      artifact_id: artifact.artifact_id,
      revision_id: view.revision.revision_id,
      anchor: { target: 'file', file_path: 'src/app.ts' },
      body: '增量保存不应产生重复评论',
      severity: 'note'
    })

    // 多次 saveTask 走 upsert + 缺失清理，不应复制子实体。
    engine.renameTask({ task_id: taskId, title: 'Renamed once' })
    engine.renameTask({ task_id: taskId, title: 'Renamed twice' })

    const reloaded = persistence.loadAll().tasks.find(
      (task) => task.summary.task_id === taskId
    )
    if (!reloaded) {
      throw new Error('task missing after reload')
    }
    expect(reloaded.summary.title).toBe('Renamed twice')
    expect(reloaded.artifacts.size).toBe(2)
    expect(reloaded.revisions.size).toBe(2)
    expect(reloaded.comments.size).toBe(1)
    expect(reloaded.comments.values().next().value?.replies).toHaveLength(0)

    const persistedEvents = persistence.readEvents(taskId, 0, null)
    expect(persistedEvents.length).toBeGreaterThan(0)
    expect(persistedEvents[0]?.sequence).toBe(1)

    const firstBatch = persistence.readEvents(taskId, 0, 2)
    expect(firstBatch.map((event) => event.sequence)).toEqual([1, 2])

    // 模拟 Core 重启：新引擎从 SQLite 恢复任务与事件。
    const restarted = new MockEngine({
      notify,
      workspaceRoot: process.cwd(),
      coreVersion: 'test',
      persistence
    })
    const replay = restarted.replayEvents({
      task_id: taskId,
      since_sequence: 0,
      limit: null
    })
    expect(replay.events).toHaveLength(persistedEvents.length)
    expect(replay.latest_sequence).toBe(persistedEvents.length)
    expect(replay.truncated).toBe(false)

    persistence.close()
  })

  it('keeps document artifacts as documents when revised', async () => {
    const db = new AppDatabase(':memory:')
    const persistence = new SqliteTaskPersistence(db)
    const notify: CoreNotifier = () => undefined
    const engine = new MockEngine({
      notify,
      workspaceRoot: process.cwd(),
      coreVersion: 'test',
      persistence
    })

    const detail = engine.createTask({
      title: 'Document Revision',
      prompt: '修改 greet 函数',
      workspace_root: process.cwd(),
      context: null,
      permission_policy: 'ask',
      mock: { step_delay_ms: 10, approval_mode: 'never_ask' },
      auto_start: true
    })
    const taskId = detail.task.task_id
    await waitForStatus(engine, taskId, 'completed')

    const planArtifact = engine
      .getTask(taskId)
      .artifacts.find((artifact) => artifact.kind === 'markdown_plan')
    if (!planArtifact) {
      throw new Error('markdown plan artifact missing')
    }

    const view = engine.getArtifact({
      artifact_id: planArtifact.artifact_id,
      revision_id: null
    })
    expect(view.revision.body.representation).toBe('document')

    engine.createComment({
      artifact_id: planArtifact.artifact_id,
      revision_id: view.revision.revision_id,
      anchor: {
        target: 'document',
        file_path: null,
        start_line: 1,
        end_line: 1,
        selected_text: '执行计划'
      },
      body: '计划文档需要补充验收标准',
      severity: 'issue'
    })

    engine.submitReview({
      task_id: taskId,
      artifact_id: planArtifact.artifact_id,
      revision_id: view.revision.revision_id,
      comment_ids: null,
      instruction: '更新计划文档',
      intent: 'revise'
    })

    const deadline = Date.now() + 10_000
    let revised = engine.getArtifact({
      artifact_id: planArtifact.artifact_id,
      revision_id: null
    })
    while (revised.artifact.revision_ids.length < 2) {
      if (Date.now() > deadline) {
        throw new Error('document revision was not created in time')
      }
      await new Promise((resolve) => setTimeout(resolve, 20))
      revised = engine.getArtifact({
        artifact_id: planArtifact.artifact_id,
        revision_id: null
      })
    }

    expect(revised.revision.body.representation).toBe('document')
    if (revised.revision.body.representation === 'document') {
      expect(revised.revision.body.content.text).toContain('修订记录')
    }

    persistence.close()
  })

  it('routes badges through the model config and persists model invocations', async () => {
    const db = new AppDatabase(':memory:')
    const persistence = new SqliteTaskPersistence(db)
    const notify: CoreNotifier = () => undefined
    const engine = new MockEngine({
      notify,
      workspaceRoot: process.cwd(),
      coreVersion: 'test',
      persistence
    })

    const baseConfig = engine.getModelConfig()

    // 引用不存在的 route 必须被拒绝
    try {
      engine.updateModelConfig(
        { ...baseConfig, default_route_id: 'route-missing' },
        null
      )
      throw new Error('expected invalid model config to be rejected')
    } catch (error) {
      expect((error as { code?: number }).code).toBe(
        RPC_ERROR_CODES.invalidParams
      )
    }

    const updated = engine.updateModelConfig(
      {
        ...baseConfig,
        providers: [
          ...baseConfig.providers,
          {
            kind: 'mock',
            provider_id: 'alt',
            display_name: 'Alt Provider',
            enabled: true,
            latency_ms: 10,
            simulate_failures: false,
            models: [
              {
                model_id: 'alt-code',
                display_name: 'Alt Code',
                context_window_tokens: 32_000,
                max_output_tokens: 4096,
                capabilities: {
                  streaming: true,
                  tool_calling: true,
                  vision: false,
                  reasoning: false,
                  prompt_caching: false
                },
                tags: ['code'],
                pricing: {
                  input_per_million_usd: 1,
                  output_per_million_usd: 2,
                  cached_input_per_million_usd: null
                }
              }
            ]
          }
        ],
        routes: [
          ...baseConfig.routes,
          {
            route_id: 'route-alt-code',
            role: 'code',
            display_name: 'Alt Code Route',
            provider_id: 'alt',
            model_id: 'alt-code',
            parameters: {
              temperature: 0.1,
              top_p: null,
              max_output_tokens: 4096,
              stop: null,
              seed: null
            },
            fallback: [],
            enabled: true
          }
        ],
        role_route_ids: {
          ...baseConfig.role_route_ids,
          code: 'route-alt-code'
        }
      },
      baseConfig.revision
    )
    expect(updated.revision).toBe(baseConfig.revision + 1)

    const detail = engine.createTask({
      title: 'Model Routing',
      prompt: '修改 greet 函数',
      workspace_root: process.cwd(),
      context: null,
      permission_policy: 'ask',
      mock: { step_delay_ms: 10, approval_mode: 'never_ask' },
      auto_start: true
    })
    const taskId = detail.task.task_id
    await waitForStatus(engine, taskId, 'completed')

    const task = engine.getTask(taskId)
    const toolNode = task.topology.nodes.find((node) => node.node_type === 'tool')
    expect(toolNode?.model?.provider_id).toBe('alt')
    expect(toolNode?.model?.model_id).toBe('alt-code')

    const invocations = engine.listModelInvocations({
      task_id: taskId,
      limit: null
    }).invocations
    expect(invocations.length).toBeGreaterThanOrEqual(4)

    const toolInvocation = invocations.find(
      (invocation) => invocation.node_id === toolNode?.node_id
    )
    expect(toolInvocation?.route_id).toBe('route-alt-code')
    expect(toolInvocation?.provider_id).toBe('alt')
    expect(toolInvocation?.usage?.cost_usd).not.toBeNull()

    const reloaded = persistence.loadAll().tasks.find(
      (item) => item.summary.task_id === taskId
    )
    expect(reloaded?.modelInvocations.size).toBe(invocations.length)

    persistence.close()
  })

  it('records runtime logs and emits status changes only when the aggregate changes', () => {
    const db = new AppDatabase(':memory:')
    const persistence = new SqliteTaskPersistence(db)
    const notifications: Array<{ method: string; params: unknown }> = []
    const notify: CoreNotifier = (method, params) => {
      notifications.push({ method, params })
    }
    const engine = new MockEngine({
      notify,
      workspaceRoot: process.cwd(),
      coreVersion: 'test',
      persistence
    })

    const detail = engine.createTask({
      title: 'Runtime Logs',
      prompt: '修改 greet 函数',
      workspace_root: process.cwd(),
      context: null,
      permission_policy: 'ask',
      mock: null,
      auto_start: false
    })

    engine.startTask({ task_id: detail.task.task_id })
    const logs = engine.listRuntimeLogs({ limit: null, level: null }).logs
    expect(
      logs.some((entry) => entry.message === 'Task created' && entry.scope === 'task')
    ).toBe(true)
    expect(logs.some((entry) => entry.message === 'Task started')).toBe(true)

    const statusChanges = notifications.filter(
      (entry) => entry.method === 'runtime.status.changed'
    )
    expect(statusChanges.length).toBeGreaterThanOrEqual(2)
    expect(
      statusChanges.some(
        (entry) => (entry.params as { state: string }).state === 'busy'
      )
    ).toBe(true)

    const warnOnly = engine.listRuntimeLogs({ limit: null, level: 'warn' }).logs
    expect(warnOnly.every((entry) => entry.level === 'warn')).toBe(true)

    engine.cancelTask({ task_id: detail.task.task_id, reason: 'test cleanup' })
    persistence.close()
  })
})
