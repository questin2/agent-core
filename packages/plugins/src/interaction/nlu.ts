import type {
  PluginCapabilityDescriptor,
  PluginInvocationMatch
} from '@agent-demo/protocol'

export interface IntentResolution {
  intent: string
  matches: PluginInvocationMatch[]
  source: 'heuristic' | 'claude'
}

export interface IntentResolver {
  readonly id: 'heuristic' | 'claude'
  readonly available: boolean
  resolve(text: string, capabilities: PluginCapabilityDescriptor[]): Promise<IntentResolution>
}

export interface NluOptions {
  mode?: 'auto' | 'heuristic' | 'claude'
  api_key?: string | null
  model?: string
  base_url?: string
  env?: NodeJS.ProcessEnv
}

const VERBS = [
  '运行', '执行', '调用', '触发', '启动', '打开', '生成', '统计', '查询', '列出', '汇总',
  'run', 'execute', 'invoke', 'call', 'trigger', 'start', 'open', 'generate', 'stat', 'query', 'list'
]

/** 规则型意图解析：触发词 + 词元覆盖 + 名称命中，确定性、无外部依赖。 */
export class HeuristicIntentResolver implements IntentResolver {
  readonly id = 'heuristic' as const
  readonly available = true

  async resolve(
    text: string,
    capabilities: PluginCapabilityDescriptor[]
  ): Promise<IntentResolution> {
    const normalized = normalize(text)
    const tokens = tokenize(normalized)
    const hasVerb = VERBS.some((verb) => normalized.includes(verb))
    const matches: PluginInvocationMatch[] = []

    for (const capability of capabilities) {
      const haystack = normalize(
        [
          capability.name,
          capability.summary,
          capability.plugin_id,
          capability.tags.join(' '),
          capability.triggers.join(' ')
        ].join(' ')
      )
      const matchedTerms = tokens.filter((token) => haystack.includes(token))
      const coverage = tokens.length === 0 ? 0 : matchedTerms.length / tokens.length
      const triggerHit = capability.triggers.some((trigger) => normalized.includes(normalize(trigger)))
        ? 0.35
        : 0
      const nameHit = normalized.includes(normalize(capability.name)) ? 0.2 : 0
      const pluginHit = normalized.includes(normalize(capability.plugin_id)) ? 0.15 : 0
      const verbBoost = hasVerb ? 0.1 : 0
      const raw = coverage * 0.5 + triggerHit + nameHit + pluginHit + verbBoost
      const confidence = Math.round(Math.min(0.99, raw) * 100) / 100

      if (confidence < 0.18) {
        continue
      }
      matches.push({
        plugin_id: capability.plugin_id,
        capability_id: capability.capability_id,
        confidence,
        matched_terms: [...new Set(matchedTerms)].slice(0, 8)
      })
    }

    matches.sort((left, right) => right.confidence - left.confidence)
    const best = matches[0]
    return {
      intent: best ? `${best.plugin_id}.${best.capability_id}` : text.trim(),
      matches: matches.slice(0, 5),
      source: 'heuristic'
    }
  }
}

/**
 * Claude 语义解析适配器。
 *
 * 仅在配置 `ANTHROPIC_API_KEY`（或显式传入 api_key）时启用；
 * 任何失败都会回退到规则解析，保证离线/无密钥环境行为确定。
 */
export class ClaudeIntentResolver implements IntentResolver {
  readonly id = 'claude' as const
  readonly available: boolean
  private readonly apiKey: string | null
  private readonly model: string
  private readonly baseUrl: string
  private readonly fallback = new HeuristicIntentResolver()

  constructor(options: NluOptions = {}) {
    this.apiKey = options.api_key ?? options.env?.ANTHROPIC_API_KEY ?? process.env.ANTHROPIC_API_KEY ?? null
    this.model =
      options.model ??
      options.env?.AGENT_PLUGINS_CLAUDE_MODEL ??
      process.env.AGENT_PLUGINS_CLAUDE_MODEL ??
      'claude-sonnet-4-5'
    this.baseUrl = options.base_url ?? 'https://api.anthropic.com'
    this.available = Boolean(this.apiKey)
  }

  async resolve(
    text: string,
    capabilities: PluginCapabilityDescriptor[]
  ): Promise<IntentResolution> {
    if (!this.apiKey) {
      return this.fallback.resolve(text, capabilities)
    }

    try {
      const response = await fetch(`${this.baseUrl}/v1/messages`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': this.apiKey,
          'anthropic-version': '2023-06-01'
        },
        body: JSON.stringify({
          model: this.model,
          max_tokens: 700,
          system:
            '你是插件编排器。给定用户请求与可用能力列表，选择最匹配的能力并给出 0-1 置信度。' +
            '只输出 JSON 数组：[{"plugin_id":string,"capability_id":string,"confidence":number}]，最多 3 项。',
          messages: [
            {
              role: 'user',
              content: `用户请求：${text}\n可用能力：${JSON.stringify(
                capabilities.map((capability) => ({
                  plugin_id: capability.plugin_id,
                  capability_id: capability.capability_id,
                  name: capability.name,
                  summary: capability.summary,
                  triggers: capability.triggers
                }))
              )}`
            }
          ]
        }),
        signal: AbortSignal.timeout(20_000)
      })

      if (!response.ok) {
        throw new Error(`Anthropic API ${response.status}`)
      }

      const payload = (await response.json()) as {
        content?: Array<{ type: string; text?: string }>
      }
      const rawText = payload.content?.map((block) => block.text ?? '').join('') ?? ''
      const parsed = parseJsonArray(rawText)
      if (parsed.length === 0) {
        throw new Error('Claude returned no usable matches')
      }

      const known = new Set(capabilities.map((capability) => capability.capability_id))
      const matches = parsed
        .filter((item) => known.has(String(item.capability_id)))
        .map((item) => ({
          plugin_id: String(item.plugin_id),
          capability_id: String(item.capability_id),
          confidence: clamp(Number(item.confidence) || 0),
          matched_terms: ['claude']
        }))
        .sort((left, right) => right.confidence - left.confidence)

      if (matches.length === 0) {
        throw new Error('Claude matched no known capability')
      }

      return {
        intent: `${matches[0]!.plugin_id}.${matches[0]!.capability_id}`,
        matches,
        source: 'claude'
      }
    } catch {
      return this.fallback.resolve(text, capabilities)
    }
  }
}

export function createIntentResolver(options: NluOptions = {}): IntentResolver {
  const env = options.env ?? process.env
  const mode = options.mode ?? (env.AGENT_PLUGINS_NLU as NluOptions['mode']) ?? 'auto'
  if (mode === 'heuristic') {
    return new HeuristicIntentResolver()
  }
  if (mode === 'claude') {
    return new ClaudeIntentResolver(options)
  }
  return (options.api_key ?? env.ANTHROPIC_API_KEY)
    ? new ClaudeIntentResolver(options)
    : new HeuristicIntentResolver()
}

function parseJsonArray(text: string): Array<Record<string, unknown>> {
  const fenced = text.match(/```(?:json)?\n([\s\S]*?)```/)
  const candidate = fenced?.[1] ?? text
  const start = candidate.indexOf('[')
  const end = candidate.lastIndexOf(']')
  if (start < 0 || end <= start) {
    return []
  }
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1))
    return Array.isArray(parsed) ? parsed.filter((item) => item && typeof item === 'object') : []
  } catch {
    return []
  }
}

function clamp(value: number): number {
  return Math.round(Math.min(0.99, Math.max(0, value)) * 100) / 100
}

const CJK = /[\u4e00-\u9fff]/

function normalize(value: string): string {
  return value.toLowerCase().replace(/\s+/g, ' ').trim()
}

/** 中英混合分词：拉丁词按空白/标点切分，中文按 2-gram 补充。 */
export function tokenize(text: string): string[] {
  const latin = text.match(/[a-z0-9_@.:/-]+/g) ?? []
  const tokens = new Set<string>(latin.filter((token) => token.length > 1))

  const cjkRuns = text.match(/[\u4e00-\u9fff]+/g) ?? []
  for (const run of cjkRuns) {
    if (run.length <= 2) {
      tokens.add(run)
      continue
    }
    for (let index = 0; index < run.length - 1; index += 1) {
      tokens.add(run.slice(index, index + 2))
    }
  }
  return [...tokens]
}

export function containsCjk(text: string): boolean {
  return CJK.test(text)
}
