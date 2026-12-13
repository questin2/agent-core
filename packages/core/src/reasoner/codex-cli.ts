import { spawn, type ChildProcess } from 'node:child_process'
import type { AgentError, JsonObject, JsonValue } from '@agent-demo/protocol'
import type {
  Reasoner,
  ReasonerDescription,
  ReasonerEvent,
  ReasonerFileChange,
  ReasonerRequest
} from './types'

export interface CodexCliOptions {
  /** 可执行文件名或绝对路径，默认 `codex`。 */
  cli?: string
  /** 放在子命令之前的固定参数，用于 node 脚本形式的本地 shim。 */
  prefix_args?: string[]
  env?: NodeJS.ProcessEnv
  /** 单轮默认超时，request.timeout_ms 优先。 */
  timeout_ms?: number
  /** `codex --version` 探测超时。 */
  probe_timeout_ms?: number
}

/** 把流式 JSONL 转成可异步迭代的事件队列。 */
class EventQueue<T> {
  private readonly items: T[] = []
  private readonly waiters: Array<(result: IteratorResult<T>) => void> = []
  private closed = false

  push(item: T): void {
    if (this.closed) {
      return
    }
    const waiter = this.waiters.shift()
    if (waiter) {
      waiter({ value: item, done: false })
      return
    }
    this.items.push(item)
  }

  close(): void {
    if (this.closed) {
      return
    }
    this.closed = true
    for (const waiter of this.waiters.splice(0)) {
      waiter({ value: undefined, done: true })
    }
  }

  next(): Promise<IteratorResult<T>> {
    const item = this.items.shift()
    if (item !== undefined) {
      return Promise.resolve({ value: item, done: false })
    }
    if (this.closed) {
      return Promise.resolve({ value: undefined, done: true })
    }
    return new Promise((resolve) => this.waiters.push(resolve))
  }
}

/**
 * 真实 Codex CLI Reasoner。
 *
 * 契约要点：
 * 1. 每次任务拉起一个真实子进程，读取 `--json` 的 JSONL 事件流，逐行解析而非等进程结束。
 * 2. 取消通过 AbortSignal 触发进程树终止，超时单独报 REASONER_TIMEOUT 且 retryable。
 * 3. 失败不静默回退 Mock：模型不可用必须让任务失败，避免把 Mock 结果当成真实产出。
 * 4. CLI 原始事件只在内部映射为 ReasonerEvent，不直接进入协议层。
 */
export class CodexCliReasoner implements Reasoner {
  readonly id = 'codex_cli'
  private readonly cli: string
  private readonly prefixArgs: string[]
  private readonly env: NodeJS.ProcessEnv
  private readonly timeoutMs: number
  private readonly probeTimeoutMs: number

  constructor(options: CodexCliOptions = {}) {
    this.cli = options.cli ?? options.env?.AGENT_CORE_CODEX_CLI ?? 'codex'
    this.prefixArgs = options.prefix_args ?? []
    this.env = options.env ?? process.env
    this.timeoutMs = options.timeout_ms ?? 300_000
    this.probeTimeoutMs = options.probe_timeout_ms ?? 8_000
  }

  async describe(): Promise<ReasonerDescription> {
    const base: ReasonerDescription = {
      id: this.id,
      available: false,
      version: null,
      compat_version: null,
      detail: null
    }

    try {
      const stdout = await collectProcess(
        this.cli,
        [...this.prefixArgs, '--version'],
        this.probeTimeoutMs,
        this.env
      )
      const version = stdout.trim().replace(/^codex-cli\s+/i, '') || null
      return { ...base, available: true, version }
    } catch (error) {
      return {
        ...base,
        detail: error instanceof Error ? error.message : String(error)
      }
    }
  }

  async *run(request: ReasonerRequest): AsyncGenerator<ReasonerEvent, void, void> {
    const args = buildCodexArgs(request)
    const queue = new EventQueue<ReasonerEvent>()

    let child: ChildProcess
    try {
      child = spawn(this.cli, [...this.prefixArgs, ...args], {
        cwd: request.cwd,
        env: this.env,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true
      })
    } catch (error) {
      yield {
        type: 'failed',
        error: toAgentError('REASONER_SPAWN_FAILED', error, false)
      }
      return
    }

    const timeoutMs = request.timeout_ms > 0 ? request.timeout_ms : this.timeoutMs
    let stderrTail = ''
    let stdoutTail = ''
    let lastMessage: string | null = null
    let turnFailure: string | null = null
    let cancelled = false
    let timedOut = false
    let settled = false

    const killTree = (): void => {
      if (child.exitCode !== null || child.killed) {
        return
      }
      if (process.platform === 'win32' && child.pid !== undefined) {
        spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
          stdio: 'ignore',
          windowsHide: true
        }).on('error', () => {
          child.kill()
        })
        return
      }
      child.kill('SIGTERM')
      setTimeout(() => {
        if (child.exitCode === null) {
          child.kill('SIGKILL')
        }
      }, 2_000).unref?.()
    }

    const timer = setTimeout(() => {
      timedOut = true
      killTree()
    }, timeoutMs)
    timer.unref?.()

    const onAbort = (): void => {
      cancelled = true
      killTree()
    }
    request.signal.addEventListener('abort', onAbort, { once: true })

    const settle = (): void => {
      settled = true
      clearTimeout(timer)
      request.signal.removeEventListener('abort', onAbort)
      queue.close()
    }

    /** 解析单行事件；解析失败只当作非事件输出丢弃，不影响流。 */
    const consume = (line: string, emit: (event: ReasonerEvent) => void): void => {
      const parsed = parseJsonLine(line)
      if (!parsed) {
        return
      }
      for (const event of mapCodexEvent(parsed, (message) => {
        turnFailure = message
      })) {
        emit(event)
      }
    }

    let stdoutBuffer = ''
    child.stdout?.on('data', (chunk: Buffer) => {
      stdoutBuffer += chunk.toString('utf8')
      let index = stdoutBuffer.indexOf('\n')
      while (index >= 0) {
        const line = stdoutBuffer.slice(0, index).trim()
        stdoutBuffer = stdoutBuffer.slice(index + 1)
        if (line.length > 0) {
          stdoutTail = line
          consume(line, (event) => {            if (event.type === 'message.completed') {
              lastMessage = event.text
            }
            queue.push(event)
          })
        }
        index = stdoutBuffer.indexOf('\n')
      }
    })

    child.stderr?.on('data', (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString('utf8')).slice(-8_000)
    })

    child.on('error', (error) => {
      if (settled) {
        return
      }
      queue.push({
        type: 'failed',
        error: toAgentError('REASONER_SPAWN_FAILED', error, false)
      })
      settle()
    })

    child.on('close', (code) => {
      if (settled) {
        return
      }
      const tail = stdoutBuffer.trim()
      if (tail.length > 0) {
        consume(tail, (event) => {
          if (event.type === 'message.completed') {
            lastMessage = event.text
          }
          queue.push(event)
        })
      }

      if (cancelled) {
        queue.push({
          type: 'failed',
          error: {
            code: 'REASONER_CANCELLED',
            message: '任务已被取消',
            retryable: false,
            source: 'model'
          }
        })
      } else if (timedOut) {
        queue.push({
          type: 'failed',
          error: {
            code: 'REASONER_TIMEOUT',
            message: `Codex 执行超过 ${timeoutMs}ms 未完成`,
            retryable: true,
            source: 'model',
            detail: { stderr: truncate(stderrTail, 2_000) }
          }
        })
      } else if (code === 0) {
        queue.push({ type: 'completed', text: lastMessage })
      } else {
        queue.push({
          type: 'failed',
          error: {
            code: 'REASONER_FAILED',
            message:
              turnFailure ??
              lastNonEmpty(stderrTail) ??
              `codex CLI 退出码 ${code ?? 'unknown'}`,
            retryable: true,
            source: 'model',
            detail: {
              exit_code: code,
              stderr: truncate(stderrTail, 4_000),
              stdout_tail: truncate(stdoutTail, 2_000)
            }
          }
        })
      }
      settle()
    })

    try {
      while (true) {
        const next = await queue.next()
        if (next.done) {
          return
        }
        yield next.value
      }
    } finally {
      if (!settled) {
        killTree()
        clearTimeout(timer)
        request.signal.removeEventListener('abort', onAbort)
      }
    }
  }
}

/** 组装 codex 参数；resume 子命令不接受 -s/-C，沙箱沿用它创建会话时的设置。 */
export function buildCodexArgs(request: ReasonerRequest): string[] {
  const common = ['--json', '--skip-git-repo-check']
  const model = request.model ? ['-m', request.model] : []
  if (request.session_id) {
    return ['exec', 'resume', ...common, ...model, request.session_id, request.prompt]
  }
  return [
    'exec',
    ...common,
    '-s',
    request.sandbox,
    '-C',
    request.cwd,
    ...model,
    request.prompt
  ]
}

function parseJsonLine(line: string): JsonObject | null {
  const trimmed = line.trim()
  if (!trimmed.startsWith('{')) {
    return null
  }
  try {
    const value = JSON.parse(trimmed) as JsonValue
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return value as JsonObject
    }
    return null
  } catch {
    return null
  }
}

/** 把 codex 原始事件映射为内部事件；未知类型忽略以保证向前兼容。 */
export function mapCodexEvent(
  raw: JsonObject,
  onTurnFailure: (message: string) => void
): ReasonerEvent[] {
  const type = typeof raw.type === 'string' ? raw.type : ''

  if (type === 'thread.started') {
    const sessionId = typeof raw.thread_id === 'string' ? raw.thread_id : null
    return sessionId ? [{ type: 'session.started', session_id: sessionId }] : []
  }
  if (type === 'turn.started') {
    return [{ type: 'turn.started' }]
  }
  if (type === 'turn.failed') {
    const error = raw.error
    const message =
      error && typeof error === 'object' && !Array.isArray(error)
        ? asString((error as JsonObject).message) ?? 'turn failed'
        : 'turn failed'
    onTurnFailure(message)
    return []
  }
  if (type === 'error') {
    return [
      {
        type: 'notice',
        message: asString(raw.message) ?? 'codex error',
        retryable: true
      }
    ]
  }
  if (type.startsWith('item.') && raw.item && typeof raw.item === 'object') {
    return mapItem(raw.item as JsonObject, type)
  }
  return []
}

function mapItem(item: JsonObject, phase: string): ReasonerEvent[] {
  const itemType = asString(item.type) ?? 'unknown'
  const callId = asString(item.id) ?? 'item'

  if (itemType === 'agent_message') {
    const text = asString(item.text) ?? asString(item.message) ?? ''
    const delta = asString(item.delta)
    if (delta) {
      return [{ type: 'message.delta', text: delta }]
    }
    return phase === 'item.completed' && text.length > 0
      ? [{ type: 'message.completed', text }]
      : []
  }

  if (itemType === 'reasoning') {
    const text = asString(item.text) ?? ''
    return text.length > 0 ? [{ type: 'reasoning', text }] : []
  }

  if (itemType === 'command_execution') {
    const command = asString(item.command) ?? ''
    if (phase === 'item.started') {
      return [{ type: 'command.started', call_id: callId, command }]
    }
    if (phase === 'item.completed') {
      const exitCode =
        typeof item.exit_code === 'number' ? (item.exit_code as number) : null
      const status = asString(item.status) ?? ''
      return [
        {
          type: 'command.completed',
          call_id: callId,
          command,
          exit_code: exitCode,
          output: asString(item.aggregated_output) ?? '',
          ok: status === 'completed' || exitCode === 0
        }
      ]
    }
    return []
  }

  if (itemType === 'file_change' && phase === 'item.completed') {
    const changes = Array.isArray(item.changes) ? (item.changes as JsonValue[]) : []
    const mapped: ReasonerFileChange[] = []
    for (const entry of changes) {
      if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
        const record = entry as JsonObject
        const path = asString(record.path)
        if (path) {
          mapped.push({ path, kind: asString(record.kind) ?? 'modified' })
        }
      }
    }
    return mapped.length > 0 ? [{ type: 'file.change', call_id: callId, changes: mapped }] : []
  }

  if (itemType === 'error') {
    return [
      {
        type: 'notice',
        message: asString(item.message) ?? 'codex item error',
        retryable: true
      }
    ]
  }

  if (phase === 'item.completed') {
    return [{ type: 'tool.item', call_id: callId, tool_name: itemType, item }]
  }
  return []
}

function asString(value: JsonValue | undefined): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

function toAgentError(code: string, error: unknown, retryable: boolean): AgentError {
  return {
    code,
    message: error instanceof Error ? error.message : String(error),
    retryable,
    source: 'model'
  }
}

function lastNonEmpty(value: string): string | null {
  const lines = value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
  return lines.length > 0 ? lines[lines.length - 1]! : null
}

function truncate(value: string, max: number): string {
  return value.length <= max ? value : value.slice(value.length - max)
}

function collectProcess(
  command: string,
  args: string[],
  timeoutMs: number,
  env: NodeJS.ProcessEnv
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    })
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      child.kill()
      reject(new Error(`${command} timed out after ${timeoutMs}ms`))
    }, timeoutMs)
    timer.unref?.()

    child.stdout?.on('data', (chunk: Buffer) => {
      stdout = (stdout + chunk.toString('utf8')).slice(-8_000)
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString('utf8')).slice(-8_000)
    })
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code === 0) {
        resolve(stdout)
      } else {
        reject(new Error(stderr.trim() || `${command} exited with ${code}`))
      }
    })
  })
}
