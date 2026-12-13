import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildCodexArgs, CodexCliReasoner } from '../src/reasoner/codex-cli'
import type { ReasonerEvent, ReasonerRequest } from '../src/reasoner/types'

/** 用 node 跑一个假 CLI 脚本，避免测试依赖真实 codex 与网络。 */
function createFakeCli(body: string): { cli: string; prefix: string[]; cwd: string } {
  const dir = mkdtempSync(join(tmpdir(), 'codex-fake-'))
  const script = join(dir, 'fake-codex.mjs')
  writeFileSync(script, body, 'utf8')
  return { cli: process.execPath, prefix: [script], cwd: dir }
}

function request(overrides: Partial<ReasonerRequest> = {}): ReasonerRequest {
  const controller = new AbortController()
  return {
    task_id: 'task-1',
    prompt: 'summarize the repository',
    cwd: process.cwd(),
    sandbox: 'read-only',
    model: null,
    session_id: null,
    timeout_ms: 10_000,
    signal: controller.signal,
    ...overrides
  }
}

async function collect(
  reasoner: CodexCliReasoner,
  req: ReasonerRequest
): Promise<ReasonerEvent[]> {
  const events: ReasonerEvent[] = []
  for await (const event of reasoner.run(req)) {
    events.push(event)
  }
  return events
}

describe('buildCodexArgs', () => {
  it('creates a new read-only session bound to the workspace cwd', () => {
    const args = buildCodexArgs(request({ cwd: 'G:/work/demo', model: 'gpt-5-codex' }))
    expect(args.slice(0, 2)).toEqual(['exec', '--json'])
    expect(args).toContain('--skip-git-repo-check')
    expect(args[args.indexOf('-s') + 1]).toBe('read-only')
    expect(args[args.indexOf('-C') + 1]).toBe('G:/work/demo')
    expect(args[args.indexOf('-m') + 1]).toBe('gpt-5-codex')
    expect(args[args.length - 1]).toBe('summarize the repository')
  })

  it('resumes an existing session without unsupported sandbox flags', () => {
    const args = buildCodexArgs(request({ session_id: 'session-9' }))
    expect(args.slice(0, 3)).toEqual(['exec', 'resume', '--json'])
    expect(args).not.toContain('-s')
    expect(args).not.toContain('-C')
    expect(args[args.length - 2]).toBe('session-9')
  })
})

describe('CodexCliReasoner', () => {
  it('streams normalized events from the CLI JSONL output', async () => {
    const { cli, prefix, cwd } = createFakeCli(`
const lines = [
  { type: 'thread.started', thread_id: 'session-1' },
  { type: 'turn.started' },
  { type: 'item.started', item: { id: 'c1', type: 'command_execution', command: 'rg TODO src' } },
  { type: 'item.completed', item: { id: 'c1', type: 'command_execution', command: 'rg TODO src', exit_code: 0, status: 'completed', aggregated_output: 'src/a.ts:1' } },
  { type: 'item.completed', item: { id: 'f1', type: 'file_change', changes: [{ path: 'src/a.ts', kind: 'update' }] } },
  { type: 'item.completed', item: { id: 'm1', type: 'agent_message', text: '找到 1 处 TODO' } }
]
for (const line of lines) {
  process.stdout.write(JSON.stringify(line) + '\\n')
}
process.exit(0)
`)
    const events = await collect(new CodexCliReasoner({ cli, prefix_args: prefix }), request({ cwd }))

    expect(events.map((event) => event.type)).toEqual([
      'session.started',
      'turn.started',
      'command.started',
      'command.completed',
      'file.change',
      'message.completed',
      'completed'
    ])
    expect(events[0]).toEqual({ type: 'session.started', session_id: 'session-1' })
    expect(events[3]).toMatchObject({
      type: 'command.completed',
      exit_code: 0,
      ok: true,
      output: 'src/a.ts:1'
    })
    expect(events[5]).toEqual({ type: 'message.completed', text: '找到 1 处 TODO' })
    expect(events[6]).toEqual({ type: 'completed', text: '找到 1 处 TODO' })
  })

  it('fails loudly instead of falling back to mock when the CLI reports turn.failed', async () => {
    const { cli, prefix, cwd } = createFakeCli(`
process.stdout.write(JSON.stringify({ type: 'thread.started', thread_id: 's2' }) + '\\n')
process.stdout.write(JSON.stringify({ type: 'turn.started' }) + '\\n')
process.stdout.write(JSON.stringify({ type: 'turn.failed', error: { message: 'Failed to refresh token: 400 Bad Request' } }) + '\\n')
process.exit(1)
`)
    const events = await collect(new CodexCliReasoner({ cli, prefix_args: prefix }), request({ cwd }))
    const failure = events.at(-1)

    expect(failure?.type).toBe('failed')
    if (failure?.type !== 'failed') {
      throw new Error('expected failed event')
    }
    expect(failure.error.code).toBe('REASONER_FAILED')
    expect(failure.error.message).toContain('Failed to refresh token')
    // 不允许出现 completed，避免把失败伪装成成功
    expect(events.some((event) => event.type === 'completed')).toBe(false)
  })

  it('kills the process and reports REASONER_TIMEOUT when the turn overruns', async () => {
    const { cli, prefix, cwd } = createFakeCli(`
process.stdout.write(JSON.stringify({ type: 'turn.started' }) + '\\n')
setTimeout(() => process.exit(0), 10_000)
`)
    const events = await collect(
      new CodexCliReasoner({ cli, prefix_args: prefix }),
      request({ cwd, timeout_ms: 300 })
    )
    const failure = events.at(-1)

    expect(failure?.type).toBe('failed')
    if (failure?.type !== 'failed') {
      throw new Error('expected failed event')
    }
    expect(failure.error.code).toBe('REASONER_TIMEOUT')
    expect(failure.error.retryable).toBe(true)
  })

  it('reports REASONER_CANCELLED when the task is aborted', async () => {
    const { cli, prefix, cwd } = createFakeCli(`
process.stdout.write(JSON.stringify({ type: 'turn.started' }) + '\\n')
setTimeout(() => process.exit(0), 10_000)
`)
    const controller = new AbortController()
    const reasoner = new CodexCliReasoner({ cli, prefix_args: prefix })
    const events: ReasonerEvent[] = []
    const iterator = reasoner.run(
      request({ cwd, signal: controller.signal, timeout_ms: 20_000 })
    )

    const pump = (async () => {
      for await (const event of iterator) {
        events.push(event)
        if (event.type === 'turn.started') {
          controller.abort()
        }
      }
    })()
    await pump

    const failure = events.at(-1)
    expect(failure?.type).toBe('failed')
    if (failure?.type !== 'failed') {
      throw new Error('expected failed event')
    }
    expect(failure.error.code).toBe('REASONER_CANCELLED')
  })

  it('reports unavailable when the binary does not exist', async () => {
    const reasoner = new CodexCliReasoner({ cli: join(tmpdir(), 'definitely-missing-codex') })
    const description = await reasoner.describe()
    expect(description.available).toBe(false)
    expect(description.detail).toBeTruthy()
  })
})
