import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import {
  StreamMessageReader,
  StreamMessageWriter,
  createMessageConnection,
  type MessageConnection
} from 'vscode-jsonrpc/node'
import type {
  CoreHandshake,
  RpcMethod,
  RpcNotification,
  RpcParams,
  RpcResultOf
} from '@agent-demo/protocol'
import { RPC_ERROR_CODES } from '@agent-demo/protocol'
import type { CoreBridgeStatus } from '../shared/ipc'
import { resolveRequestTimeout } from '../shared/rpc-envelope'

export interface CoreBridgeOptions {
  coreEntry: string
  coreCwd: string
  workspaceRoot: string
  dataDir: string
  authToken: string
  onNotification: (notification: RpcNotification) => void
  onStatus: (status: CoreBridgeStatus) => void
  maxRestarts?: number
  requestTimeoutMs?: number
}

const INITIAL_STATUS: CoreBridgeStatus = {
  state: 'stopped',
  pid: null,
  restart_attempts: 0,
  last_error: null,
  handshake: null
}

/**
 * Electron Main 侧的 Core 守护器：
 * - 拉起独立 Node 子进程；
 * - 通过 vscode-jsonrpc 维持 Content-Length 帧的双向 JSON-RPC；
 * - 子进程异常退出时按指数退避自动重启；
 * - 所有消息通过回调交给 main.ts 转发到 renderer。
 */
export class CoreBridge {
  private readonly options: CoreBridgeOptions
  private child: ChildProcessWithoutNullStreams | null = null
  private connection: MessageConnection | null = null
  private status: CoreBridgeStatus = { ...INITIAL_STATUS }
  private handshake: CoreHandshake | null = null
  private intentionalStop = false
  private fatalError = false
  private restartTimer: NodeJS.Timeout | null = null
  private restartAttempts = 0
  private reauthPromise: Promise<boolean> | null = null

  constructor(options: CoreBridgeOptions) {
    this.options = options
  }

  start(): void {
    if (this.child) {
      return
    }
    this.intentionalStop = false
    this.fatalError = false
    this.handshake = null
    this.setStatus({
      ...INITIAL_STATUS,
      state: 'starting',
      restart_attempts: this.restartAttempts
    })
    this.spawnCore()
  }

  stop(): void {
    this.intentionalStop = true
    if (this.restartTimer) {
      clearTimeout(this.restartTimer)
      this.restartTimer = null
    }

    const child = this.child
    this.child = null
    if (this.connection) {
      this.connection.dispose()
      this.connection = null
    }
    if (child && !child.killed) {
      child.kill()
    }

    this.setStatus({
      state: 'stopped',
      pid: null,
      restart_attempts: 0,
      last_error: null,
      handshake: null
    })
  }

  async restart(): Promise<CoreBridgeStatus> {
    this.stop()
    this.intentionalStop = false
    this.fatalError = false
    this.restartAttempts = 0
    this.start()
    return this.getStatus()
  }

  getStatus(): CoreBridgeStatus {
    return { ...this.status }
  }

  async request<M extends RpcMethod>(
    method: M,
    params: RpcParams<M>
  ): Promise<RpcResultOf<M>> {
    return (await this.requestAny(method, params)) as RpcResultOf<M>
  }

  async requestAny(method: string, params: unknown): Promise<unknown> {
    try {
      return await this.sendRequest(method, params)
    } catch (error) {
      if (!this.shouldReauthenticate(method, error)) {
        throw error
      }

      const reauthenticated = await this.reauthenticate()
      if (!reauthenticated) {
        throw error
      }

      // 仅对每个请求重试一次，避免会话持续失效时无限循环。
      return await this.sendRequest(method, params)
    }
  }

  private async sendRequest(method: string, params: unknown): Promise<unknown> {
    const connection = this.connection
    if (!connection || this.status.state !== 'ready') {
      throw new Error(`Core is not ready (state=${this.status.state})`)
    }

    // 方法级超时白名单：长任务（连通性探测、插件基准、真实 Reasoner）
    // 不能用 15s 硬超时提前判负，Core 可能仍在执行。
    const timeoutMs = this.options.requestTimeoutMs ?? resolveRequestTimeout(method)
    return this.withTimeout(
      connection.sendRequest(method, params),
      timeoutMs,
      method
    )
  }

  /** 只有 Core 返回 1013 且当前会话仍可认证时才重试。 */
  private shouldReauthenticate(method: string, error: unknown): boolean {
    if (method === 'auth.authenticate') {
      return false
    }
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: unknown }).code === RPC_ERROR_CODES.unauthorized
    )
  }

  /**
   * 会话 TTL 过期后 Core 会对受保护方法返回 1013。
   * 用同一个本地令牌重新认证，并用共享 Promise 合并并发请求的重认证。
   */
  private reauthenticate(): Promise<boolean> {
    if (!this.reauthPromise) {
      this.reauthPromise = this.performReauthentication().finally(() => {
        this.reauthPromise = null
      })
    }
    return this.reauthPromise
  }

  private async performReauthentication(): Promise<boolean> {
    const connection = this.connection
    if (!connection || this.status.state !== 'ready') {
      return false
    }

    try {
      await this.withTimeout(
        connection.sendRequest('auth.authenticate', {
          token: this.options.authToken
        }),
        5_000,
        'auth.authenticate'
      )

      if (this.status.last_error) {
        this.setStatus({ ...this.status, last_error: null })
      }
      return true
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.setStatus({
        ...this.status,
        last_error: `Core re-authentication failed: ${message}`
      })
      return false
    }
  }

  private spawnCore(): void {
    try {
      const child = spawn(process.execPath, [this.options.coreEntry], {
        cwd: this.options.coreCwd,
        env: {
          ...process.env,
          ELECTRON_RUN_AS_NODE: '1',
          AGENT_CORE_WORKSPACE: this.options.workspaceRoot,
          AGENT_CORE_DATA_DIR: this.options.dataDir,
          AGENT_CORE_AUTH_TOKEN: this.options.authToken
        },
        stdio: ['pipe', 'pipe', 'pipe']
      })
      this.child = child

      child.stderr.on('data', (chunk: Buffer) => {
        process.stderr.write(`[core] ${chunk.toString()}`)
      })
      child.on('error', (error) => {
        this.handleCrash(`Failed to start Core: ${error.message}`)
      })
      child.on('exit', (code, signal) => {
        if (this.child !== child) {
          return
        }
        this.child = null
        if (this.connection) {
          this.connection.dispose()
          this.connection = null
        }
        if (this.fatalError) {
          return
        }
        if (this.intentionalStop) {
          this.setStatus({
            state: 'stopped',
            pid: null,
            restart_attempts: 0,
            last_error: null,
            handshake: null
          })
          return
        }
        this.handleCrash(
          `Core exited unexpectedly (code=${String(code)}, signal=${String(signal)})`
        )
      })

      const connection = createMessageConnection(
        new StreamMessageReader(child.stdout),
        new StreamMessageWriter(child.stdin)
      )
      this.connection = connection

      connection.onNotification((method: string, params: unknown) => {
        this.handleNotification(method, params)
      })
      connection.onClose(() => {
        if (!this.intentionalStop) {
          this.handleCrash('Core JSON-RPC connection closed')
        }
      })
      connection.listen()

      this.setStatus({
        ...this.status,
        state: 'starting',
        pid: child.pid ?? null,
        restart_attempts: this.restartAttempts
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown spawn error'
      this.handleCrash(message)
    }
  }

  private handleNotification(method: string, params: unknown): void {
    if (method === 'core.ready') {
      this.handshake = params as CoreHandshake
      this.setStatus({
        ...this.status,
        state: 'starting',
        pid: this.child?.pid ?? null,
        last_error: null,
        handshake: this.handshake
      })
      void this.authenticate()
    }

    this.options.onNotification({
      jsonrpc: '2.0',
      method,
      params
    } as RpcNotification)
  }

  private async authenticate(): Promise<void> {
    if (!this.connection || !this.handshake) {
      return
    }

    try {
      await this.withTimeout(
        this.connection.sendRequest('auth.authenticate', {
          token: this.options.authToken
        }),
        5_000,
        'auth.authenticate'
      )

      this.restartAttempts = 0
      this.setStatus({
        state: 'ready',
        pid: this.child?.pid ?? null,
        restart_attempts: 0,
        last_error: null,
        handshake: this.handshake
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.fatalError = true
      this.intentionalStop = true

      if (this.connection) {
        this.connection.dispose()
        this.connection = null
      }
      if (this.child && !this.child.killed) {
        this.child.kill()
        this.child = null
      }

      this.setStatus({
        state: 'crashed',
        pid: null,
        restart_attempts: this.restartAttempts,
        last_error: `Core authentication failed: ${message}`,
        handshake: this.handshake
      })
    }
  }

  private withTimeout<T>(
    promise: Promise<T>,
    timeoutMs: number,
    label: string
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Core request timed out after ${timeoutMs}ms: ${label}`))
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

  private handleCrash(reason: string): void {
    if (this.fatalError || this.intentionalStop) {
      return
    }
    if (this.restartTimer) {
      return
    }

    if (this.connection) {
      this.connection.dispose()
      this.connection = null
    }

    const maxRestarts = this.options.maxRestarts ?? 5
    if (this.restartAttempts >= maxRestarts) {
      this.setStatus({
        state: 'crashed',
        pid: null,
        restart_attempts: this.restartAttempts,
        last_error: reason,
        handshake: null
      })
      return
    }

    this.restartAttempts += 1
    const delayMs = Math.min(8000, 500 * 2 ** (this.restartAttempts - 1))
    this.setStatus({
      state: 'restarting',
      pid: null,
      restart_attempts: this.restartAttempts,
      last_error: reason,
      handshake: null
    })

    this.restartTimer = setTimeout(() => {
      this.restartTimer = null
      if (!this.intentionalStop) {
        this.spawnCore()
      }
    }, delayMs)
  }

  private setStatus(next: CoreBridgeStatus): void {
    this.status = { ...next }
    this.options.onStatus(this.getStatus())
  }
}
