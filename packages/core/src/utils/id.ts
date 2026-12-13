import { createHash, randomBytes } from 'node:crypto'

let sequence = 0

export function createId(prefix: string): string {
  sequence += 1
  return `${prefix}_${Date.now().toString(36)}_${sequence.toString(36)}_${randomBytes(3).toString('hex')}`
}

export function nowIso(): string {
  return new Date().toISOString()
}

export function hashString(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms)
  })
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}
