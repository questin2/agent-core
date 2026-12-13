import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { safeStorage } from 'electron'
import type { SecretVaultStatus } from '../shared/ipc'

interface VaultFile {
  version: 1
  /** provider_id -> base64(safeStorage 加密后的密文) */
  entries: Record<string, string>
}

/**
 * 模型 API Key 的本地加密仓库。
 *
 * - 密文载体是 Electron safeStorage（Windows DPAPI / macOS Keychain / Linux libsecret），
 *   磁盘上只有 base64 密文，不出现明文；
 * - 系统加密不可用时直接拒绝写入，绝不退化成明文保存；
 * - Core 侧只保留内存副本，进程重启后由 Main 重新回灌。
 */
export class SecretVault {
  private readonly filePath: string

  constructor(dataDir: string) {
    this.filePath = join(dataDir, 'model-keys.json')
  }

  isAvailable(): boolean {
    return safeStorage.isEncryptionAvailable()
  }

  status(): SecretVaultStatus {
    return {
      available: this.isAvailable(),
      backend: this.isAvailable() ? 'os_keychain' : 'unavailable',
      provider_ids: Object.keys(this.readEntries())
    }
  }

  set(providerId: string, apiKey: string): void {
    if (!this.isAvailable()) {
      throw new Error('系统钥匙串不可用，拒绝以明文保存 API Key')
    }
    const entries = this.readEntries()
    entries[providerId] = safeStorage.encryptString(apiKey).toString('base64')
    this.writeEntries(entries)
  }

  delete(providerId: string): boolean {
    const entries = this.readEntries()
    if (!(providerId in entries)) {
      return false
    }
    delete entries[providerId]
    this.writeEntries(entries)
    return true
  }

  /** 解密出全量密钥，仅供 Main 向 Core 回灌；调用方不得外传。 */
  readAll(): Array<{ providerId: string; apiKey: string }> {
    if (!this.isAvailable()) {
      return []
    }
    return Object.entries(this.readEntries()).flatMap(([providerId, cipherText]) => {
      try {
        const apiKey = safeStorage.decryptString(Buffer.from(cipherText, 'base64'))
        return apiKey ? [{ providerId, apiKey }] : []
      } catch {
        // 换用户或系统密钥轮换后旧密文无法解密，跳过而不是阻断启动。
        return []
      }
    })
  }

  getFilePath(): string {
    return this.filePath
  }

  private readEntries(): Record<string, string> {
    if (!existsSync(this.filePath)) {
      return {}
    }
    try {
      const parsed = JSON.parse(readFileSync(this.filePath, 'utf8')) as VaultFile
      return parsed.entries ?? {}
    } catch {
      return {}
    }
  }

  private writeEntries(entries: Record<string, string>): void {
    const payload: VaultFile = { version: 1, entries }
    mkdirSync(dirname(this.filePath), { recursive: true })
    writeFileSync(this.filePath, `${JSON.stringify(payload, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o600
    })
  }
}
