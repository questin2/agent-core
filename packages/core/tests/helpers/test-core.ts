import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  StreamMessageReader,
  StreamMessageWriter,
  createMessageConnection,
  type MessageConnection
} from 'vscode-jsonrpc/node'

interface BufferedNotification {
  method: string
  params: unknown
}

interface Waiter {
  predicate: (method: string, params: unknown) => boolean
  resolve: (params: unknown) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout
}

export interface TestCoreOptions {
  dataDir?: string
  token?: string
  workspaceRoot?: string
  coreCwd?: string
}

/**
 * 真实 Core 子进程测试夹具：通过 Node + tsx 启动 src/index.ts，
 * 覆盖 stdio JSON-RPC、鉴权、SQLite 与进程重启。
 */
export class TestCore {
  readonly dataDir: string
  readonly workspaceRoot: string
  readonly token: string
  readonly connection: MessageConnection

  private readonly child: ChildProcessWithoutNullStreams
  private readonly buffer: BufferedNotification[] = []
  private readonly waiters = new Set<Waiter>()
  private readonly stderrChunks: string[] = []

  private constructor(input: {
    dataDir: string
    workspaceRoot: string
    token: string
    child: ChildProcessWithoutNullStreams
    connection: MessageConnection
  }) {
    this.dataDir = input.dataDir
    this.workspaceRoot = input.workspaceRoot
    this.token = input.token
    this.child = input.child
    this.connection = input.connection
  }

  static async start(options: TestCoreOptions = {}): Promise<TestCore> {
    const dataDir =
      options.dataDir ?? mkdtempSync(join(tmpdir(), 'agent-core-test-'))
    const workspaceRoot = options.workspaceRoot ?? join(dataDir, 'workspace')
    const token = options.token ?? randomBytes(32).toString('hex')
    mkdirSync(workspaceRoot, { recursive: true })

    const child = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
      cwd: options.coreCwd ?? process.cwd(),
      env: {
        ...process.env,
        AGENT_CORE_WORKSPACE: workspaceRoot,
        AGENT_CORE_DATA_DIR: dataDir,
        AGENT_CORE_AUTH_TOKEN: token
      },
      stdio: ['pipe', 'pipe', 'pipe']
    })

    const connection = createMessageConnection(
      new StreamMessageReader(child.stdout),
      new StreamMessageWriter(child.stdin)
    )

    const core = new TestCore({
      dataDir,
      workspaceRoot,
      token,
      child,
      connection
    })

    child.stderr.on('data', (chunk) => {
      core.stderrChunks.push(String(chunk))
    })

    connection.onNotification((method: string, params: unknown) => {
      core.handleNotification(method, params)
    })
    connection.listen()

    return core
  }

  waitFor(
    predicate: (method: string, params: unknown) => boolean,
    timeoutMs = 15_000
  ): Promise<unknown> {
    const bufferedIndex = this.buffer.findIndex((item) =>
      predicate(item.method, item.params)
    )
    if (bufferedIndex >= 0) {
      const [item] = this.buffer.splice(bufferedIndex, 1)
      return Promise.resolve(item?.params)
    }

    return new Promise<unknown>((resolve, reject) => {
      const waiter: Waiter = {
        predicate,
        resolve,
        reject,
        timer: setTimeout(() => {
          this.waiters.delete(waiter)
          reject(
            new Error(
              `Timed out waiting for notification. stderr:\n${this.getStderr()}`
            )
          )
        }, timeoutMs)
      }
      this.waiters.add(waiter)
    })
  }

  async authenticate(): Promise<void> {
    const result = (await this.connection.sendRequest('auth.authenticate', {
      token: this.token
    })) as { authenticated: boolean }
    if (!result.authenticated) {
      throw new Error('TestCore authentication was not accepted')
    }
  }

  async stop(): Promise<void> {
    try {
      await this.withTimeout(
        this.connection.sendRequest('runtime.shutdown', { force: true }),
        5_000
      )
    } catch {
      // Core 可能已经退出，忽略关闭请求失败。
    }

    try {
      this.connection.dispose()
    } catch {
      // ignore
    }

    if (this.child.exitCode === null && !this.child.killed) {
      this.child.kill()
    }

    if (this.child.exitCode === null) {
      await Promise.race([
        once(this.child, 'exit'),
        new Promise<void>((resolve) => setTimeout(resolve, 5_000))
      ])
    }
  }

  cleanup(): void {
    rmSync(this.dataDir, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100
    })
  }

  getStderr(): string {
    return this.stderrChunks.join('')
  }

  private handleNotification(method: string, params: unknown): void {
    for (const waiter of [...this.waiters]) {
      if (waiter.predicate(method, params)) {
        this.waiters.delete(waiter)
        clearTimeout(waiter.timer)
        waiter.resolve(params)
        return
      }
    }

    this.buffer.push({ method, params })
    if (this.buffer.length > 2000) {
      this.buffer.shift()
    }
  }

  private async withTimeout<T>(
    promise: Promise<T>,
    timeoutMs: number
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Timed out after ${timeoutMs}ms`))
      }, timeoutMs)

      promise.then(
        (value) => {
          clearTimeout(timer)
          resolve(value)
        },
        (error) => {
          clearTimeout(timer)
          reject(error)
        }
      )
    })
  }
}
