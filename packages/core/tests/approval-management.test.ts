import { describe, expect, it } from 'vitest'
import { RPC_ERROR_CODES } from '@agent-demo/protocol'
import type { PermissionConfig } from '@agent-demo/protocol'
import { AppDatabase } from '../src/db/database'
import { SqliteTaskPersistence } from '../src/db/repositories/sqlite-task-persistence'
import { MockEngine, type CoreNotifier } from '../src/engine/mock-engine'
import { CoreRpcError } from '../src/jsonrpc/errors'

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

function createEngine(notify: CoreNotifier = () => undefined): {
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

function createAskTask(engine: MockEngine, title: string): string {
  const detail = engine.createTask({
    title,
    prompt: '修改 greet 函数',
    workspace_root: process.cwd(),
    context: null,
    permission_policy: 'ask',
    mock: { step_delay_ms: 10, approval_mode: 'ask_all_writes' },
    auto_start: true
  })
  return detail.task.task_id
}

function updateConfig(
  engine: MockEngine,
  patch: Partial<PermissionConfig>
): PermissionConfig {
  return engine.updatePermissionConfig({
    ...engine.getPermissionConfig(null),
    ...patch
  })
}

describe('自动审批与完全访问豁免', () => {
  it('自动审批规则命中后不暂停，并写入 policy 决策的审计记录', async () => {
    const eventKinds: string[] = []
    const notify: CoreNotifier = (method, params) => {
      if (method === 'event.topology') {
        eventKinds.push((params as { kind: string }).kind)
      }
    }
    const { engine, persistence } = createEngine(notify)

    updateConfig(engine, {
      auto_approve_rules: [
        {
          rule_id: 'auto-src',
          description: 'src 目录写入自动通过',
          action_type: 'file_write',
          pattern: 'src/*',
          risk_max: 'moderate',
          enabled: true
        }
      ]
    })

    const taskId = createAskTask(engine, '自动审批')
    await waitForStatus(engine, taskId, 'completed')

    expect(eventKinds).not.toContain('node.paused')
    const history = engine.listPendingPermissions(taskId).history
    const autoRecord = history.find(
      (record) =>
        record.decided_by === 'policy' &&
        (record.note ?? '').includes('自动通过')
    )
    expect(autoRecord).toBeDefined()
    expect(autoRecord?.verdict).toBe('allow')

    persistence.close()
  })

  it('角色路径豁免跳过审批，actor 不匹配时仍然请求人工决策', async () => {
    const { engine, persistence } = createEngine()
    updateConfig(engine, {
      exemptions: [
        {
          exemption_id: 'ex-agent-app',
          description: null,
          actor: 'agent',
          action_type: 'file_write',
          path_patterns: ['*app.ts'],
          enabled: true
        }
      ]
    })

    const matchedId = createAskTask(engine, '豁免命中')
    await waitForStatus(engine, matchedId, 'completed')
    const matchedHistory = engine.listPendingPermissions(matchedId).history
    expect(
      matchedHistory.some((record) => (record.note ?? '').includes('ex-agent-app'))
    ).toBe(true)

    // 把豁免限定给 user 角色，agent 发起的写入应重新进入审批
    updateConfig(engine, {
      exemptions: [
        {
          exemption_id: 'ex-user-only',
          description: null,
          actor: 'user',
          action_type: 'file_write',
          path_patterns: ['*app.ts'],
          enabled: true
        }
      ]
    })
    const blockedId = createAskTask(engine, '豁免不命中')
    await waitForStatus(engine, blockedId, 'waiting_approval')
    expect(engine.listPendingPermissions(blockedId).pending).toHaveLength(1)
    engine.cancelTask({ task_id: blockedId, reason: '测试结束' })

    persistence.close()
  })

  it('显式 deny 规则不会被豁免或自动审批绕过', async () => {
    const { engine, persistence } = createEngine()
    updateConfig(engine, {
      rules: [
        {
          rule_id: 'deny-src',
          description: '禁止写入 src',
          action_type: 'file_write',
          pattern: 'src/*',
          decision: 'deny',
          risk_max: null,
          enabled: true
        }
      ],
      exemptions: [
        {
          exemption_id: 'ex-all',
          description: null,
          actor: '*',
          action_type: '*',
          path_patterns: [],
          enabled: true
        }
      ],
      auto_approve_rules: [
        {
          rule_id: 'auto-all',
          description: null,
          action_type: '*',
          pattern: null,
          risk_max: null,
          enabled: true
        }
      ]
    })

    const taskId = createAskTask(engine, 'deny 优先')
    await waitForStatus(engine, taskId, 'failed')
    const task = engine.getTask(taskId)
    const toolNode = task.topology.nodes.find((node) => node.node_type === 'tool')
    expect(toolNode?.error?.code).toBe('PERMISSION_DENIED')

    persistence.close()
  })
})

describe('文件级审批管理', () => {
  it('发起、查询、决策与持久化闭环', async () => {
    const { engine, persistence } = createEngine()
    updateConfig(engine, {
      auto_approve_rules: [
        {
          rule_id: 'auto-all-writes',
          description: null,
          action_type: 'file_write',
          pattern: null,
          risk_max: 'dangerous',
          enabled: true
        }
      ]
    })

    const taskId = createAskTask(engine, '文件审批')
    await waitForStatus(engine, taskId, 'completed')
    const task = engine.getTask(taskId)
    const artifact =
      task.artifacts.find((item) => item.kind === 'code_diff') ?? task.artifacts[0]
    expect(artifact).toBeDefined()

    const created = engine.requestFileApproval({
      task_id: taskId,
      file_path: 'src/app.ts',
      artifact_id: artifact?.artifact_id ?? null,
      revision_id: artifact?.current_revision_id ?? null,
      action_type: 'file_write',
      risk: 'moderate',
      reason: '确认该变更可以发布'
    })
    expect(created.status).toBe('pending')
    expect(created.requested_by).toBe('user')
    expect(created.diff_stats).not.toBeNull()

    const pendingList = engine.listFileApprovals({
      task_id: taskId,
      file_path: 'src/app.ts',
      status: 'pending',
      limit: null
    })
    expect(pendingList.approvals).toHaveLength(1)

    const approved = engine.decideFileApproval({
      approval_id: created.approval_id,
      decision: 'approve',
      note: 'LGTM'
    })
    expect(approved.status).toBe('approved')
    expect(approved.decided_by).toBe('user')
    expect(approved.decision_note).toBe('LGTM')

    expect(
      engine.listFileApprovals({
        task_id: taskId,
        file_path: null,
        status: 'pending',
        limit: null
      }).approvals
    ).toHaveLength(0)

    const persisted = persistence
      .loadFileApprovals()
      .find((record) => record.approval_id === created.approval_id)
    expect(persisted?.status).toBe('approved')

    try {
      engine.decideFileApproval({
        approval_id: created.approval_id,
        decision: 'reject',
        note: null
      })
      throw new Error('should have thrown')
    } catch (error) {
      expect(error).toBeInstanceOf(CoreRpcError)
      expect((error as CoreRpcError).code).toBe(RPC_ERROR_CODES.invalidState)
    }

    persistence.close()
  })

  it('拒绝未知 artifact 或未知 task', () => {
    const { engine, persistence } = createEngine()
    const detail = engine.createTask({
      title: '无产物任务',
      prompt: '准备',
      workspace_root: process.cwd(),
      context: null,
      permission_policy: 'ask',
      mock: null,
      auto_start: false
    })

    expect(() =>
      engine.requestFileApproval({
        task_id: detail.task.task_id,
        file_path: 'src/app.ts',
        artifact_id: 'artifact_missing',
        revision_id: null,
        action_type: null,
        risk: null,
        reason: '测试'
      })
    ).toThrow(/Artifact not found/)

    expect(() =>
      engine.requestFileApproval({
        task_id: 'task_missing',
        file_path: 'src/app.ts',
        artifact_id: null,
        revision_id: null,
        action_type: null,
        risk: null,
        reason: '测试'
      })
    ).toThrow(/Task not found/)

    persistence.close()
  })
})
