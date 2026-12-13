import { randomBytes, timingSafeEqual } from 'node:crypto'
import type {
  AuthAuthenticateResult,
  AuthSessionInfo,
  JsonValue
} from '@agent-demo/protocol'
import { RPC_ERROR_CODES } from '@agent-demo/protocol'
import { CoreRpcError } from '../jsonrpc/errors'

export interface AuthServiceOptions {
  token: string
  sessionTtlMs?: number | null
  onLog?: (
    level: 'info' | 'warn',
    message: string,
    data: JsonValue | null
  ) => void
}

/**
 * 单客户端 stdio 会话的本地 Bearer Token 鉴权。
 * 令牌只从 Electron Main 注入的进程环境读取，renderer 不可见。
 */
export class AuthService {
  private readonly expected: Buffer
  private readonly sessionId = randomBytes(16).toString('hex')
  private readonly ttlMs: number | null
  private readonly onLog: AuthServiceOptions['onLog']
  private authenticated = false
  private expiresAtMs: number | null = null

  constructor(options: AuthServiceOptions) {
    this.expected = Buffer.from(options.token, 'utf8')
    this.ttlMs = options.sessionTtlMs ?? null
    this.onLog = options.onLog
  }

  authenticate(token: string): AuthAuthenticateResult {
    if (!this.verify(token)) {
      this.onLog?.('warn', 'Core authentication failed', {
        reason: 'invalid_token'
      })
      throw new CoreRpcError(
        RPC_ERROR_CODES.unauthorized,
        'Invalid Core auth token',
        { reason: 'invalid_token' }
      )
    }

    this.authenticated = true
    this.expiresAtMs =
      this.ttlMs !== null ? Date.now() + this.ttlMs : null

    const expiresAt = this.expiresAtMs
      ? new Date(this.expiresAtMs).toISOString()
      : null
    this.onLog?.('info', 'Core session authenticated', {
      session_id: this.sessionId,
      expires_at: expiresAt
    })

    return {
      authenticated: true,
      session_id: this.sessionId,
      expires_at: expiresAt
    }
  }

  isAuthenticated(): boolean {
    if (!this.authenticated) {
      return false
    }
    if (this.expiresAtMs !== null && Date.now() > this.expiresAtMs) {
      this.authenticated = false
      this.expiresAtMs = null
      return false
    }
    return true
  }

  getStatus(): AuthSessionInfo {
    const authenticated = this.isAuthenticated()
    return {
      authenticated,
      session_id: authenticated ? this.sessionId : null,
      expires_at:
        authenticated && this.expiresAtMs
          ? new Date(this.expiresAtMs).toISOString()
          : null
    }
  }

  /** 主动注销当前会话；幂等，后续需重新 authenticate 才能调用受保护方法。 */
  logout(): AuthSessionInfo {
    this.authenticated = false
    this.expiresAtMs = null
    this.onLog?.('info', 'Core session logged out', null)
    return this.getStatus()
  }

  assertAuthenticated(): void {
    if (!this.isAuthenticated()) {
      throw new CoreRpcError(
        RPC_ERROR_CODES.unauthorized,
        'Core session is not authenticated',
        { reason: 'unauthenticated' }
      )
    }
  }

  private verify(token: string): boolean {
    if (typeof token !== 'string' || token.length === 0) {
      return false
    }
    const provided = Buffer.from(token, 'utf8')
    if (provided.length !== this.expected.length) {
      return false
    }
    return timingSafeEqual(provided, this.expected)
  }
}
