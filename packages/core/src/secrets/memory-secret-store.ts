import type { ModelApiKeyStatus, ModelProviderConfig } from '@agent-demo/protocol'
import { nowIso } from '../utils/id'

/**
 * 取 Provider 的密钥归档键。
 * Mock Provider 没有 api_key_ref 字段，用 `memory:<id>` 兜底，
 * 保证“写入 → 查询 → 删除”在 Mock 与真实 Provider 上语义一致。
 */
export function resolveApiKeyRef(provider: ModelProviderConfig): string {
  return provider.kind === 'mock' ? `memory:${provider.provider_id}` : provider.api_key_ref
}

export interface SecretEntry {
  provider_id: string
  api_key_ref: string
  api_key: string
  updated_at: string
}

/**
 * 把密钥压成可展示的掩码，例如 `sk-1...cdef`。
 * 长度不足时整体打码，避免短 Key 被推断出大半内容。
 */
export function maskApiKey(apiKey: string): string {
  if (apiKey.length < 12) {
    return '****'
  }
  return `${apiKey.slice(0, 4)}...${apiKey.slice(-4)}`
}

/**
 * Core 侧的 API Key 内存仓库。
 *
 * 约束：
 * 1. 密钥只驻留内存，绝不写入 SQLite、事件、日志或错误详情；
 * 2. 进程重启即清空，由 Electron 主进程在 Core ready 后重新注入；
 * 3. 对外只提供掩码，明文仅在发起模型请求时按 ref 读取。
 */
export class MemorySecretStore {
  private readonly entries = new Map<string, SecretEntry>()

  set(providerId: string, apiKeyRef: string, apiKey: string): SecretEntry {
    const entry: SecretEntry = {
      provider_id: providerId,
      api_key_ref: apiKeyRef,
      api_key: apiKey,
      updated_at: nowIso()
    }
    this.entries.set(apiKeyRef, entry)
    return entry
  }

  get(apiKeyRef: string): string | null {
    return this.entries.get(apiKeyRef)?.api_key ?? null
  }

  deleteByProvider(providerId: string): boolean {
    let deleted = false
    for (const [ref, entry] of this.entries) {
      if (entry.provider_id === providerId) {
        this.entries.delete(ref)
        deleted = true
      }
    }
    return deleted
  }

  entriesOf(providerId: string | null): SecretEntry[] {
    const all = [...this.entries.values()]
    return providerId
      ? all.filter((entry) => entry.provider_id === providerId)
      : all
  }

  describe(providerId: string, apiKeyRef: string): ModelApiKeyStatus {
    const entry = this.entries.get(apiKeyRef)
    return {
      provider_id: providerId,
      api_key_ref: apiKeyRef,
      configured: Boolean(entry),
      masked_key: entry ? maskApiKey(entry.api_key) : null,
      updated_at: entry?.updated_at ?? null
    }
  }

  clear(): void {
    this.entries.clear()
  }
}
