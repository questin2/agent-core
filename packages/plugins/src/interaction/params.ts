import type {
  JsonObject,
  JsonValue,
  PluginAdaptedArgument,
  PluginCapabilityDescriptor,
  PluginParameterDescriptor
} from '@agent-demo/protocol'

export interface AdaptResult {
  arguments: JsonObject
  adapted: PluginAdaptedArgument[]
  missing: string[]
}

/**
 * 参数自动适配：把自然语言片段、宽松输入与默认值收敛为能力声明的参数。
 *
 * 适配顺序：显式参数 → 文本中的 key=value / key: value → 类型强制 → 枚举模糊匹配 →
 * 默认值。每一步都记录来源与置信度，供 UI 解释"为什么这样调用"。
 */
export class ParameterAdapter {
  adapt(
    text: string,
    capability: PluginCapabilityDescriptor,
    provided: JsonObject | null = null
  ): AdaptResult {
    const extracted = extractPairs(text, capability.parameters)
    const adapted: PluginAdaptedArgument[] = []
    const missing: string[] = []
    const output: JsonObject = {}

    for (const parameter of capability.parameters) {
      const explicit = provided && parameter.name in provided ? provided[parameter.name] : undefined
      if (explicit !== undefined) {
        const coerced = coerce(parameter, explicit)
        output[parameter.name] = coerced
        adapted.push({
          name: parameter.name,
          value: coerced,
          adapted_from: 'explicit',
          confidence: 1
        })
        continue
      }

      const fromText = extracted.get(parameter.name)
      if (fromText !== undefined) {
        const coerced = coerce(parameter, fromText)
        output[parameter.name] = coerced
        adapted.push({
          name: parameter.name,
          value: coerced,
          adapted_from: fromText,
          confidence: coerced === fromText ? 0.7 : 0.85
        })
        continue
      }

      if (parameter.default !== null) {
        output[parameter.name] = parameter.default
        adapted.push({
          name: parameter.name,
          value: parameter.default,
          adapted_from: 'default',
          confidence: 0.6
        })
        continue
      }

      if (parameter.required) {
        const inferred = inferFromText(text, parameter)
        if (inferred !== null) {
          output[parameter.name] = inferred
          adapted.push({
            name: parameter.name,
            value: inferred,
            adapted_from: 'inferred',
            confidence: 0.5
          })
          continue
        }
        missing.push(parameter.name)
      }
    }

    return { arguments: output, adapted, missing }
  }
}

/** 解析 `key=value`、`key: value`、`key="value"` 形式的显式参数。 */
export function extractPairs(
  text: string,
  parameters: PluginParameterDescriptor[]
): Map<string, string> {
  const result = new Map<string, string>()
  for (const parameter of parameters) {
    const escaped = parameter.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const pattern = new RegExp(
      `(?:^|[\\s,，;；])${escaped}\\s*[=:：]\\s*(?:"([^"]*)"|'([^']*)'|([^\\s,，;；]+))`,
      'i'
    )
    const match = text.match(pattern)
    if (match) {
      result.set(parameter.name, match[1] ?? match[2] ?? match[3] ?? '')
    }
  }
  return result
}

function coerce(parameter: PluginParameterDescriptor, value: JsonValue): JsonValue {
  if (parameter.enum_values && parameter.enum_values.length > 0) {
    const matched = matchEnum(parameter.enum_values, value)
    if (matched !== null) {
      return matched
    }
  }

  switch (parameter.type) {
    case 'number': {
      if (typeof value === 'number') {
        return value
      }
      const parsed = Number(String(value).replace(/[^\d.+-]/g, ''))
      return Number.isFinite(parsed) ? parsed : 0
    }
    case 'boolean': {
      if (typeof value === 'boolean') {
        return value
      }
      const normalized = String(value).trim().toLowerCase()
      return ['true', '1', 'yes', 'y', '是', '开', '启用', 'on'].includes(normalized)
    }
    case 'array': {
      if (Array.isArray(value)) {
        return value
      }
      return String(value)
        .split(/[,，;；]/)
        .map((item) => item.trim())
        .filter((item) => item.length > 0)
    }
    case 'object': {
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        return value
      }
      try {
        const parsed = JSON.parse(String(value))
        return parsed && typeof parsed === 'object' ? (parsed as JsonValue) : {}
      } catch {
        return {}
      }
    }
    case 'string': {
      return typeof value === 'string' ? value : String(value)
    }
    default:
      return value
  }
}

function matchEnum(enumValues: string[], value: JsonValue): string | null {
  const needle = String(value).trim().toLowerCase()
  if (needle.length === 0) {
    return null
  }
  const exact = enumValues.find((item) => item.toLowerCase() === needle)
  if (exact) {
    return exact
  }
  const partial = enumValues.find(
    (item) => item.toLowerCase().includes(needle) || needle.includes(item.toLowerCase())
  )
  return partial ?? null
}

function inferFromText(text: string, parameter: PluginParameterDescriptor): JsonValue | null {
  if (parameter.type === 'number') {
    const match = text.match(/-?\d+(?:\.\d+)?/)
    return match ? Number(match[0]) : null
  }
  if (parameter.type === 'boolean') {
    if (/(关闭|停用|disable|off)/i.test(text)) {
      return false
    }
    if (/(开启|启用|enable|on)/i.test(text)) {
      return true
    }
    return null
  }
  if (parameter.type === 'string' || parameter.type === 'unknown') {
    const quoted = text.match(/["“']([^"”']{1,200})["”']/)
    if (quoted && quoted[1]) {
      return quoted[1]
    }
    const afterColon = text.match(/[:：]\s*(\S.{0,80})$/m)
    return afterColon && afterColon[1] ? afterColon[1].trim() : null
  }
  return null
}
