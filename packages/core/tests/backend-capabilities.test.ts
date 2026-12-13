import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { RPC_ERROR_CODES } from '@agent-demo/protocol'
import type { TopologyEvent } from '@agent-demo/protocol'
import { MockEngine, type CoreNotifier } from '../src/engine/mock-engine'
import { AppDatabase } from '../src/db/database'
import { SqliteTaskPersistence } from '../src/db/repositories/sqlite-task-persistence'
import { CoreRpcError } from '../src/jsonrpc/errors'

const silentNotify: CoreNotifier = () => {}

function createEngine(workspaceRoot = process.cwd()): {
  engine: MockEngine
  persistence: SqliteTaskPersistence
} {
  const db = new AppDatabase(':memory:')
  const persistence = new SqliteTaskPersistence(db)
  const engine = new MockEngine({
    notify: silentNotify,
    workspaceRoot,
    coreVersion: 'test',
    persistence
  })
  return { engine, persistence }
}

async function waitFor(
  predicate: () => boolean,
  timeoutMs = 8000
): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate()) {
      return
    }
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  throw new Error('waitFor timed out')
}

function eventsOf(engine: MockEngine, taskId: string): TopologyEvent[] {
  return engine.replayEvents({
    task_id: taskId,
    since_sequence: 0,
    limit: null
  }).events
}

describe('流式输出 node.output.delta', () => {
  it('把子代理输出拆成有序分片并标记结束片', async () => {
    const { engine } = createEngine()
    const detail = engine.createTask({
      prompt: '修改 greet 函数',
      workspace_root: process.cwd(),
      title: null,
      context: null,
      permission_policy: null,
      auto_start: true,
      mock: { step_delay_ms: 60 }
    })
    const taskId = detail.task.task_id

    await waitFor(() =>
      eventsOf(engine, taskId).some(
        (event) =>
          event.kind === 'node.output.delta' &&
          (event.payload as { done?: boolean }).done === true
      )
    )

    const deltas = eventsOf(engine, taskId).filter(
      (event) => event.kind === 'node.output.delta'
    )
    const payloads = deltas.map(
      (event) =>
        event.payload as {
          delta: string
          message_id: string | null
          chunk_index?: number
          done?: boolean
        }
    )

    const messageIds = new Set(payloads.map((payload) => payload.message_id))
    expect(messageIds.size).toBe(1)
    expect(payloads.map((payload) => payload.chunk_index)).toEqual(
      payloads.map((_, index) => index)
    )
    expect(payloads[payloads.length - 1]?.done).toBe(true)
    expect(payloads.slice(0, -1).every((payload) => payload.done === false)).toBe(
      true
    )
    expect(payloads.map((payload) => payload.delta).join('')).toContain(
      '正在读取 src/app.ts'
    )

    engine.cancelTask({ task_id: taskId, reason: 'test cleanup' })
  })
})

describe('任务控制 RPC', () => {
  it('暂停后不再产生新事件，继续后恢复执行', async () => {
    const { engine } = createEngine()
    const detail = engine.createTask({
      prompt: '修改 greet 函数',
      workspace_root: process.cwd(),
      title: null,
      context: null,
      permission_policy: null,
      auto_start: true,
      mock: { step_delay_ms: 220 }
    })
    const taskId = detail.task.task_id

    await waitFor(() => eventsOf(engine, taskId).length > 0)
    const paused = engine.pauseTask({ task_id: taskId, reason: '用户暂停' })
    expect(paused.status).toBe('paused')

    await new Promise((resolve) => setTimeout(resolve, 260))
    const frozenCount = eventsOf(engine, taskId).length
    await new Promise((resolve) => setTimeout(resolve, 260))
    expect(eventsOf(engine, taskId).length).toBe(frozenCount)

    const resumed = engine.resumeTask(taskId)
    expect(['planning', 'running']).toContain(resumed.status)
    await waitFor(() => eventsOf(engine, taskId).length > frozenCount)

    engine.cancelTask({ task_id: taskId, reason: 'test cleanup' })
  })

  it('取消后可从零重跑，也可从指定 Step 分叉重跑', async () => {
    const { engine } = createEngine()
    const detail = engine.createTask({
      prompt: '修改 greet 函数',
      workspace_root: process.cwd(),
      title: null,
      context: null,
      permission_policy: null,
      auto_start: true,
      mock: { step_delay_ms: 60 }
    })
    const taskId = detail.task.task_id
    const originalBranchId = detail.task.active_branch_id
    await waitFor(() => eventsOf(engine, taskId).length > 0)

    engine.cancelTask({ task_id: taskId, reason: '用户取消' })
    const retried = engine.retryTask({
      task_id: taskId,
      from_step_id: null,
      prompt: null
    })
    expect(retried.status).toBe('planning')
    await waitFor(() => eventsOf(engine, taskId).length > 2)

    engine.cancelTask({ task_id: taskId, reason: '重跑后取消' })
    const sourceStepId = engine.getStepTree(taskId).active_step_id
    const forked = engine.retryTask({
      task_id: taskId,
      from_step_id: sourceStepId,
      prompt: '换个思路重试'
    })
    expect(forked.status).toBe('running')
    const tree = engine.getStepTree(taskId)
    expect(tree.active_branch_id).not.toBe(originalBranchId)
  })
})

describe('断线重连事件补发', () => {
  it('按 event_id 锚点增量返回事件', async () => {
    const { engine } = createEngine()
    const detail = engine.createTask({
      prompt: '修改 greet 函数',
      workspace_root: process.cwd(),
      title: null,
      context: null,
      permission_policy: null,
      auto_start: true,
      mock: { step_delay_ms: 40 }
    })
    const taskId = detail.task.task_id
    await waitFor(() => eventsOf(engine, taskId).length >= 5)

    const first = engine.replayAllEvents({
      after_event_id: null,
      task_id: taskId,
      limit: 3
    })
    expect(first.anchor_found).toBe(true)
    expect(first.events.length).toBe(3)
    expect(first.has_more).toBe(true)

    const second = engine.replayAllEvents({
      after_event_id: first.latest_event_id,
      task_id: taskId,
      limit: 3
    })
    expect(second.anchor_found).toBe(true)
    expect(second.events[0]?.sequence).toBeGreaterThan(
      first.events[first.events.length - 1]?.sequence ?? 0
    )

    const missing = engine.replayAllEvents({
      after_event_id: 'evt_not_exists',
      task_id: taskId,
      limit: 3
    })
    expect(missing.anchor_found).toBe(false)
    expect(missing.events).toHaveLength(0)

    engine.cancelTask({ task_id: taskId, reason: 'test cleanup' })
  })
})

describe('工作区与文件接口', () => {
  const directories: string[] = []

  afterEach(() => {
    directories.length = 0
  })

  function createWorkspace(): string {
    const root = mkdtempSync(path.join(tmpdir(), 'agent-workspace-'))
    directories.push(root)
    mkdirSync(path.join(root, 'src'), { recursive: true })
    mkdirSync(path.join(root, 'node_modules', 'pkg'), { recursive: true })
    writeFileSync(
      path.join(root, 'src', 'app.ts'),
      'export function greet(name: string) {\n  return `hi ${name}`\n}\n',
      'utf8'
    )
    writeFileSync(path.join(root, 'node_modules', 'pkg', 'index.js'), 'module.exports = {}\n')
    writeFileSync(path.join(root, 'logo.bin'), Buffer.from([0, 1, 2, 3, 0, 255]))
    return root
  }

  it('返回工作区信息与受限文件树', async () => {
    const root = createWorkspace()
    const { engine } = createEngine(root)

    const info = await engine.getWorkspaceInfo()
    expect(info.exists).toBe(true)
    expect(info.root.replace(/\\/g, '/')).toBe(root.replace(/\\/g, '/'))
    expect(info.is_git_repo).toBe(false)

    const tree = await engine.getWorkspaceTree({
      path: null,
      depth: 3,
      limit: 100,
      include_files: true
    })
    const paths = tree.entries.map((entry) => entry.path)
    expect(paths).toContain('src/app.ts')
    expect(paths).not.toContain('node_modules/pkg/index.js')
    expect(tree.entries.find((entry) => entry.path === 'node_modules')?.ignored).toBe(
      true
    )
    expect(tree.truncated).toBe(false)
  })

  it('读取文本与二进制文件，并拒绝越界路径', async () => {
    const root = createWorkspace()
    const { engine } = createEngine(root)

    const text = await engine.readWorkspaceFile({
      path: 'src/app.ts',
      max_bytes: null
    })
    expect(text.encoding).toBe('utf8')
    expect(text.language).toBe('typescript')
    expect(text.content).toContain('export function greet')

    const binary = await engine.readWorkspaceFile({
      path: 'logo.bin',
      max_bytes: null
    })
    expect(binary.encoding).toBe('binary')
    expect(binary.content).toBeNull()

    await expect(
      engine.readWorkspaceFile({ path: '../outside.txt', max_bytes: null })
    ).rejects.toMatchObject({ code: RPC_ERROR_CODES.invalidParams })

    await expect(
      engine.readWorkspaceFile({ path: 'src/missing.ts', max_bytes: null })
    ).rejects.toBeInstanceOf(CoreRpcError)
  })
})

describe('结构化 Diff 数据', () => {
  it('产物 revision 直接给出 hunk、行号与增删标记', async () => {
    const { engine } = createEngine()
    const detail = engine.createTask({
      prompt: '修改 greet 函数',
      workspace_root: process.cwd(),
      title: null,
      context: null,
      permission_policy: 'auto_safe',
      auto_start: true,
      mock: { step_delay_ms: 40 }
    })
    const taskId = detail.task.task_id

    await waitFor(
      () =>
        engine
          .listArtifacts({ task_id: taskId, branch_id: null, step_id: null })
          .artifacts.some((item) => item.kind === 'code_diff')
    )

    const artifact = engine
      .listArtifacts({ task_id: taskId, branch_id: null, step_id: null })
      .artifacts.find((item) => item.kind === 'code_diff')
    expect(artifact).toBeDefined()
    const loaded = engine.getArtifact({
      artifact_id: artifact!.artifact_id,
      revision_id: null
    })
    const body = loaded.revision.body
    expect(body.representation).toBe('diff')
    if (body.representation !== 'diff') {
      throw new Error('unexpected revision body')
    }
    const hunk = body.diff.hunks[0]
    expect(hunk).toBeDefined()
    expect(hunk!.header).toContain('@@')
    expect(hunk!.lines.some((line) => line.kind === 'addition')).toBe(true)
    expect(hunk!.lines.every((line) => line.line_id.length > 0)).toBe(true)
    expect(body.diff.stats.additions).toBeGreaterThan(0)

    engine.cancelTask({ task_id: taskId, reason: 'test cleanup' })
  })
})
