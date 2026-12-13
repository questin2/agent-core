import type { JsonObject, JsonValue } from '@agent-demo/protocol'

/** 把任意返回值收敛为协议可序列化的 JSON 值。 */
export function toJsonValue(value: unknown, depth = 0): JsonValue {
  if (value === null || value === undefined) {
    return null
  }
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value
  }
  if (typeof value === 'bigint') {
    return value.toString()
  }
  if (typeof value === 'function' || typeof value === 'symbol') {
    return null
  }
  if (depth > 8) {
    return null
  }
  if (Array.isArray(value)) {
    return value.map((item) => toJsonValue(item, depth + 1))
  }
  if (value instanceof Error) {
    return { name: value.name, message: value.message }
  }
  if (typeof value === 'object') {
    const output: Record<string, JsonValue> = {}
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      output[key] = toJsonValue(item, depth + 1)
    }
    return output
  }
  return null
}

export function toJsonObject(value: unknown): JsonObject {
  const converted = toJsonValue(value)
  if (converted && typeof converted === 'object' && !Array.isArray(converted)) {
    return converted
  }
  return {}
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
