import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const TOKEN_FILE_NAME = 'core-auth-token'
const MIN_TOKEN_LENGTH = 32

/**
 * 本地 Bearer Token 的持久化位置：
 * `<app.getPath('userData')>/core-auth-token`。
 * 令牌只注入 Core 子进程环境，renderer 永远不可见。
 */
export function loadOrCreateCoreToken(userDataDir: string): string {
  const tokenPath = join(userDataDir, TOKEN_FILE_NAME)

  if (existsSync(tokenPath)) {
    const existing = readFileSync(tokenPath, 'utf8').trim()
    if (existing.length >= MIN_TOKEN_LENGTH) {
      return existing
    }
  }

  const token = randomBytes(32).toString('hex')
  mkdirSync(userDataDir, { recursive: true })
  writeFileSync(tokenPath, token, { encoding: 'utf8', mode: 0o600 })
  return token
}
