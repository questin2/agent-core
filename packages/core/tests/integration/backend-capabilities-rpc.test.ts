import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { PermissionConfig, TopologyEvent } from '@agent-demo/protocol'
import { RPC_ERROR_CODES } from '@agent-demo/protocol'
import { TestCore } from '../helpers/test-core'

describe('新增后端能力的 JSON-RPC 端到端', () => {
  let core: TestCore

  beforeAll(async () => {
    core = await TestCore.start()
    await core.authenticate()
    writeFileSync(
      join(core.workspaceRoot, 'app.ts'),
      'export const answer = 42\n',
      'utf8'
    )
  })

  afterAll(async () => {
    await core.stop()
    core.cleanup()
  })

  it('workspace.info / tree / readFile 走通并拦截越界路径', async () => {
    const info = await core.connection.sendRequest('workspace.info', {})
    expect((info as { exists: boolean }).exists).toBe(true)

    const tree = await core.connection.sendRequest('workspace.tree', {
      path: null,
      depth: 2,
      limit: 100,
      include_files: true
    })
    const paths = (tree as { entries: Array<{ path: string }> }).entries.map(
      (entry) => entry.path
    )
    expect(paths).toContain('app.ts')

    const file = await core.connection.sendRequest('workspace.readFile', {
      path: 'app.ts',
      max_bytes: null
    })
    expect((file as { content: string }).content).toContain('answer = 42')

    await expect(
      core.connection.sendRequest('workspace.readFile', {
        path: '../escape.txt',
        max_bytes: null
      })
    ).rejects.toMatchObject({ code: RPC_ERROR_CODES.invalidParams })
  })

  it('流式事件、暂停/继续与跨任务事件补发可用', async () => {
    const detail = (await core.connection.sendRequest('task.create', {
      title: null,
      prompt: '修改 greet 函数',
      workspace_root: core.workspaceRoot,
      context: null,
      permission_policy: 'auto_safe',
      mock: { step_delay_ms: 80 },
      auto_start: true
    })) as { task: { task_id: string } }
    const taskId = detail.task.task_id

    const delta = (await core.waitFor(
      (method, params) =>
        method === 'event.topology' &&
        (params as TopologyEvent).kind === 'node.output.delta' &&
        (params as { payload: { chunk_index?: number } }).payload.chunk_index === 0
    )) as TopologyEvent & { payload: { message_id: string | null } }
    expect(delta.payload.message_id).not.toBeNull()

    const paused = (await core.connection.sendRequest('task.pause', {
      task_id: taskId,
      reason: 'e2e'
    })) as { status: string }
    expect(paused.status).toBe('paused')

    const resumed = (await core.connection.sendRequest('task.resume', {
      task_id: taskId
    })) as { status: string }
    expect(['planning', 'running']).toContain(resumed.status)

    const replay = (await core.connection.sendRequest('events.replay', {
      after_event_id: null,
      task_id: taskId,
      limit: 5
    })) as {
      events: TopologyEvent[]
      latest_event_id: string | null
      anchor_found: boolean
      has_more: boolean
    }
    expect(replay.anchor_found).toBe(true)
    expect(replay.events.length).toBeGreaterThan(0)
    expect(replay.latest_event_id).not.toBeNull()

    await core.connection.sendRequest('task.cancel', {
      task_id: taskId,
      reason: 'e2e cleanup'
    })
  })

  it('设置页能力：密钥掩码托管、连通性测试与用量聚合', async () => {
    const apiKey = 'sk-e2e-1234567890abcdef'

    const created = (await core.connection.sendRequest('task.create', {
      title: null,
      prompt: '补充单元测试',
      workspace_root: core.workspaceRoot,
      context: null,
      permission_policy: 'auto_safe',
      mock: { step_delay_ms: 10 },
      auto_start: true
    })) as { task: { task_id: string } }

    await core.waitFor(
      (method, params) =>
        method === 'task.changed' &&
        (params as { task_id: string; status: string }).task_id ===
          created.task.task_id &&
        (params as { status: string }).status === 'completed'
    )

    const saved = (await core.connection.sendRequest('model.apiKey.set', {
      provider_id: 'mock',
      api_key: apiKey
    })) as { configured: boolean; masked_key: string | null }
    expect(saved.configured).toBe(true)
    expect(saved.masked_key).not.toBe(apiKey)
    expect(JSON.stringify(saved)).not.toContain(apiKey)

    const keyStatus = (await core.connection.sendRequest('model.apiKey.status', {
      provider_id: null
    })) as { configured_provider_ids: string[]; keys: unknown[] }
    expect(keyStatus.configured_provider_ids).toContain('mock')
    expect(JSON.stringify(keyStatus)).not.toContain(apiKey)

    const probe = (await core.connection.sendRequest('model.testConnection', {
      provider_id: 'mock',
      model_id: null,
      api_key: null,
      timeout_ms: null
    })) as { ok: boolean; endpoint: string; error: unknown }
    expect(probe.ok).toBe(true)
    expect(probe.endpoint).toBe('mock://local')
    expect(probe.error).toBeNull()

    const usage = (await core.connection.sendRequest('model.usage.summary', {
      task_id: created.task.task_id,
      group_by: 'model',
      from: null,
      to: null,
      limit: null
    })) as {
      group_by: string
      totals: { invocation_count: number; unpriced_invocation_count: number }
      rows: Array<{ key: string }>
    }
    expect(usage.group_by).toBe('model')
    expect(usage.totals.invocation_count).toBeGreaterThan(0)
    expect(usage.totals.unpriced_invocation_count).toBe(
      usage.totals.invocation_count
    )
    expect(usage.rows.length).toBeGreaterThan(0)

    expect(
      await core.connection.sendRequest('model.apiKey.delete', { provider_id: 'mock' })
    ).toEqual({ deleted: true })

    await expect(
      core.connection.sendRequest('model.apiKey.set', {
        provider_id: 'unknown-provider',
        api_key: 'sk-1234567890abcd'
      })
    ).rejects.toMatchObject({ code: RPC_ERROR_CODES.invalidParams })
  })

  it('自动审批规则与文件审批单走通 RPC', async () => {
    const current = (await core.connection.sendRequest(
      'permission.config.get',
      { task_id: null }
    )) as PermissionConfig

    await core.connection.sendRequest('permission.config.update', {
      task_id: null,
      config: {
        ...current,
        auto_approve_rules: [
          {
            rule_id: 'auto-e2e',
            description: 'e2e 自动通过',
            action_type: 'file_write',
            pattern: 'src/*',
            risk_max: 'moderate',
            enabled: true
          }
        ],
        exemptions: []
      }
    })

    const created = (await core.connection.sendRequest('task.create', {
      title: null,
      prompt: '自动审批端到端',
      workspace_root: core.workspaceRoot,
      context: null,
      permission_policy: 'ask',
      mock: { step_delay_ms: 10, approval_mode: 'ask_all_writes' },
      auto_start: true
    })) as { task: { task_id: string } }

    await core.waitFor(
      (method, params) =>
        method === 'task.changed' &&
        (params as { task_id: string }).task_id === created.task.task_id &&
        (params as { status: string }).status === 'completed'
    )

    const history = (await core.connection.sendRequest(
      'permission.pending.list',
      { task_id: created.task.task_id }
    )) as {
      pending: unknown[]
      history: Array<{ decided_by: string; note: string | null }>
    }
    expect(history.pending).toHaveLength(0)
    expect(
      history.history.some(
        (record) =>
          record.decided_by === 'policy' &&
          (record.note ?? '').includes('e2e 自动通过')
      )
    ).toBe(true)

    const approval = (await core.connection.sendRequest('approval.file.request', {
      task_id: created.task.task_id,
      file_path: 'src/app.ts',
      artifact_id: null,
      revision_id: null,
      action_type: 'file_write',
      risk: 'moderate',
      reason: 'e2e 文件审批'
    })) as { approval_id: string; status: string }

    expect(approval.status).toBe('pending')

    const listed = (await core.connection.sendRequest('approval.file.list', {
      task_id: created.task.task_id,
      file_path: 'src/app.ts',
      status: 'pending',
      limit: null
    })) as { approvals: Array<{ approval_id: string }> }
    expect(listed.approvals.map((item) => item.approval_id)).toContain(
      approval.approval_id
    )

    const decided = (await core.connection.sendRequest('approval.file.decide', {
      approval_id: approval.approval_id,
      decision: 'approve',
      note: 'e2e LGTM'
    })) as { status: string; decided_by: string }
    expect(decided.status).toBe('approved')
    expect(decided.decided_by).toBe('user')

    await expect(
      core.connection.sendRequest('approval.file.decide', {
        approval_id: approval.approval_id,
        decision: 'reject',
        note: null
      })
    ).rejects.toMatchObject({ code: RPC_ERROR_CODES.invalidState })
  })
})
