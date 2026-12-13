import { randomBytes } from 'node:crypto'
import { join, resolve } from 'node:path'

export const CORE_VERSION = '0.1.0'

export function resolveWorkspaceRoot(): string {
  return process.env.AGENT_CORE_WORKSPACE ?? process.cwd()
}

export function resolveDataDir(): string {
  const fromEnv = process.env.AGENT_CORE_DATA_DIR
  return fromEnv ? resolve(fromEnv) : resolve(process.cwd(), '.agent-data')
}

export function resolveDatabasePath(): string {
  return process.env.AGENT_CORE_DB_PATH ?? join(resolveDataDir(), 'agent-demo.db')
}

export interface ResolvedAuthToken {
  token: string
  generated: boolean
}

export function resolveAuthToken(): ResolvedAuthToken {
  const fromEnv = process.env.AGENT_CORE_AUTH_TOKEN
  if (fromEnv && fromEnv.trim().length > 0) {
    return { token: fromEnv, generated: false }
  }

  return {
    token: randomBytes(32).toString('hex'),
    generated: true
  }
}

/**
 * 可选会话 TTL。未配置或非正数时返回 null，表示会话在进程生命周期内有效。
 */
export function resolveAuthSessionTtlMs(): number | null {
  const raw = process.env.AGENT_CORE_AUTH_TTL_MS
  if (!raw) {
    return null
  }
  const parsed = Number.parseInt(raw, 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null
}

/**
 * 每个任务保留的拓扑事件上限，超出后从最旧的 sequence 开始清理。
 */
export function resolveEventRetentionLimit(): number {
  const raw = process.env.AGENT_CORE_EVENT_RETENTION
  const parsed = raw ? Number.parseInt(raw, 10) : Number.NaN
  return Number.isFinite(parsed) && parsed >= 1000 ? parsed : 10_000
}

/**
 * 插件子系统对外声明的 dsh 兼容版本，用于 `engines.dsh` 兼容性判断。
 * 这不是本仓库 Core 的版本号，而是插件契约所对齐的 dsh 版本。
 */
export function resolveDshCompatVersion(): string {
  const fromEnv = process.env.AGENT_PLUGINS_DSH_VERSION
  return fromEnv && fromEnv.trim().length > 0 ? fromEnv.trim() : '0.3.0'
}
