import type {
  AgentError,
  ArenaContestantResult,
  ArenaRouteAvailability,
  ArenaRunResult,
  ArenaStatus,
  JsonValue,
  ModelProviderConfig,
  ModelRoute,
  ModelRouterConfig,
  TokenUsage
} from '@agent-demo/protocol'
import { RPC_ERROR_CODES } from '@agent-demo/protocol'
import type { AppDatabase } from '../db/database'
import { CoreRpcError, invalidParams } from '../jsonrpc/errors'
import { createId, nowIso } from '../utils/id'

const DEFAULT_TIMEOUT_MS = 60_000
const DEFAULT_MAX_OUTPUT_TOKENS = 512

export interface ArenaDeps {
  db: AppDatabase
  /** 便于测试注入；生产环境用全局 fetch。 */
  fetchImpl?: typeof fetch
  getModelConfig: () => ModelRouterConfig
  /** 按 provider 取真实调用所需的配置与密钥（明文只在 Core 内存里流转）。 */
  resolveCredential: (providerId: string) => {
    provider: ModelProviderConfig
    apiKey: string | null
  }
  log: (
    level: 'debug' | 'info' | 'warn' | 'error',
    scope: string,
    message: string,
    data?: JsonValue
  ) => void
}

interface CompletionOutcome {
  text: string
  usage: TokenUsage | null
  raw: unknown
}

/**
 * Arena：同一 prompt 并行打到多条 ModelRoute。
 *
 * 契约：
 * 1. 每条路由独立请求、独立超时，单条失败不影响其他选手；
 * 2. 用量与费用只采用 Provider 真实返回的 usage；缺字段就置 null，不估算；
 * 3. 胜负判定用确定性规则（最先成功者），judge_route_id 目前只保留字段不做 LLM 评审，
 *    避免把「模型自评」包装成客观结论；
 * 4. 运行结果落 arena_runs，重启后仍可回看。
 */
export class ArenaService {
  private readonly db: AppDatabase
  private readonly fetchImpl: typeof fetch
  private readonly getModelConfig: () => ModelRouterConfig
  private readonly resolveCredential: ArenaDeps['resolveCredential']
  private readonly log: ArenaDeps['log']

  constructor(deps: ArenaDeps) {
    this.db = deps.db
    this.fetchImpl = deps.fetchImpl ?? fetch
    this.getModelConfig = deps.getModelConfig
    this.resolveCredential = deps.resolveCredential
    this.log = deps.log
  }

  status(): ArenaStatus {
    const config = this.getModelConfig()
    const routes = config.routes.filter((route) => route.enabled)
    const availability: ArenaRouteAvailability[] = routes.map((route) =>
      this.describeRoute(route)
    )
    const readyRoutes = availability.filter((route) => route.ready)
    return {
      enabled: routes.length > 0,
      ready: readyRoutes.length >= 1,
      routes: availability,
      reason:
        routes.length === 0
          ? '模型配置里没有启用的路由'
          : readyRoutes.length === 0
            ? '所有路由都缺少可用的 Provider 凭据'
            : null
    }
  }

  private describeRoute(route: ModelRoute): ArenaRouteAvailability {
    try {
      const { provider, apiKey } = this.resolveCredential(route.provider_id)
      const ready = provider.kind === 'mock' ? true : apiKey !== null
      return {
        route_id: route.route_id,
        display_name: route.display_name,
        provider_id: provider.provider_id,
        provider_kind: provider.kind,
        model_id: route.model_id,
        ready,
        reason: ready ? null : `Provider ${provider.provider_id} 尚未配置 API Key`
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return {
        route_id: route.route_id,
        display_name: route.display_name,
        provider_id: route.provider_id,
        provider_kind: 'mock',
        model_id: route.model_id,
        ready: false,
        reason: message
      }
    }
  }

  async run(params: {
    prompt: string
    route_ids: string[]
    judge_route_id: string | null
    max_output_tokens: number | null
    temperature: number | null
    task_id: string | null
  }): Promise<ArenaRunResult> {
    const config = this.getModelConfig()
    const unique = [...new Set(params.route_ids)]
    if (unique.length === 0) {
      throw new CoreRpcError(
        RPC_ERROR_CODES.arenaNoContestant,
        'Arena 至少需要一条参赛路由',
        { reason: 'arena_no_contestant' }
      )
    }

    const routes = unique.map((routeId) => {
      const route = config.routes.find((item) => item.route_id === routeId)
      if (!route) {
        throw invalidParams(`未知路由：${routeId}`, 'arena_route_not_found')
      }
      if (!route.enabled) {
        throw invalidParams(`路由 ${routeId} 已停用`, 'arena_route_disabled')
      }
      return route
    })

    for (const routeId of params.route_ids) {
      const availability = this.describeRoute(
        config.routes.find((item) => item.route_id === routeId) as ModelRoute
      )
      if (!availability.ready) {
        throw new CoreRpcError(
          RPC_ERROR_CODES.arenaDisabled,
          `${routeId} 不可用：${availability.reason ?? '未知原因'}`,
          { reason: 'arena_route_not_ready' }
        )
      }
    }

    const startedAt = nowIso()
    const maxTokens = params.max_output_tokens ?? DEFAULT_MAX_OUTPUT_TOKENS
    const temperature = params.temperature

    const contestants = await Promise.all(
      routes.map((route) =>
        this.runContestant(route, params.prompt, maxTokens, temperature)
      )
    )

    const completed = contestants.filter(
      (contestant) => contestant.status === 'completed'
    )
    const winner = completed.reduce<ArenaContestantResult | null>(
      (best, current) =>
        best === null || current.latency_ms < best.latency_ms ? current : best,
      null
    )

    const run: ArenaRunResult = {
      run_id: createId('arena'),
      mode: 'parallel',
      prompt: params.prompt,
      started_at: startedAt,
      completed_at: nowIso(),
      contestants,
      winner_route_id: winner?.route_id ?? null,
      judge_note:
        winner === null
          ? 'all_failed'
          : params.judge_route_id
            ? 'fastest_success_judge_reserved'
            : 'fastest_success'
    }

    this.persist(run)
    this.log('info', 'arena', 'Arena 运行完成', {
      run_id: run.run_id,
      contestants: contestants.length,
      completed: completed.length,
      winner_route_id: run.winner_route_id
    })
    return run
  }

  private async runContestant(
    route: ModelRoute,
    prompt: string,
    maxTokens: number,
    temperature: number | null
  ): Promise<ArenaContestantResult> {
    const startedMs = Date.now()
    const base = {
      route_id: route.route_id,
      provider_id: route.provider_id,
      model_id: route.model_id
    }

    try {
      const { provider, apiKey } = this.resolveCredential(route.provider_id)
      const outcome = await this.complete(provider, apiKey, route, prompt, maxTokens, temperature)
      const latency = Date.now() - startedMs
      const usage = outcome.usage
      return {
        ...base,
        provider_kind: provider.kind,
        status: 'completed',
        text: outcome.text,
        latency_ms: latency,
        usage,
        cost_usd: computeCost(provider, route.model_id, usage),
        error: null
      }
    } catch (error) {
      const latency = Date.now() - startedMs
      return {
        ...base,
        provider_kind: 'mock',
        status: 'failed',
        text: '',
        latency_ms: latency,
        usage: null,
        cost_usd: null,
        error: toAgentError(error, route.provider_id)
      }
    }
  }

  private async complete(
    provider: ModelProviderConfig,
    apiKey: string | null,
    route: ModelRoute,
    prompt: string,
    maxTokens: number,
    temperature: number | null
  ): Promise<CompletionOutcome> {
    if (provider.kind === 'mock') {
      // Mock Provider 不做网络请求，按配置延迟返回一段可辨识的固定文本，
      // 让 Arena 的并行/延迟/胜负逻辑在离线环境也能真实跑通。
      await new Promise((resolve) => setTimeout(resolve, provider.latency_ms))
      if (provider.simulate_failures) {
        throw new Error('Mock Provider 配置为模拟失败')
      }
      return {
        text: `[mock:${route.model_id}] ${prompt.slice(0, 160)}`,
        usage: null,
        raw: null
      }
    }

    if (!apiKey) {
      throw new Error(`Provider ${provider.provider_id} 缺少 API Key`)
    }

    const endpoint = resolveEndpoint(provider)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS)

    try {
      const request =
        provider.kind === 'anthropic'
          ? {
              headers: {
                'content-type': 'application/json',
                'x-api-key': apiKey,
                'anthropic-version': provider.anthropic_version,
                ...provider.headers
              },
              body: JSON.stringify({
                model: route.model_id,
                max_tokens: maxTokens,
                ...(temperature === null ? {} : { temperature }),
                messages: [{ role: 'user', content: prompt }]
              })
            }
          : {
              headers: {
                'content-type': 'application/json',
                authorization: `Bearer ${apiKey}`,
                ...(provider.kind === 'openai_compatible' && provider.organization
                  ? { 'openai-organization': provider.organization }
                  : {}),
                ...(provider.kind === 'openai_compatible' ? provider.headers : {})
              },
              body: JSON.stringify({
                model: route.model_id,
                max_tokens: maxTokens,
                ...(temperature === null ? {} : { temperature }),
                messages: [{ role: 'user', content: prompt }],
                stream: false
              })
            }

      const response = await this.fetchImpl(endpoint, {
        method: 'POST',
        headers: request.headers,
        body: request.body,
        signal: controller.signal
      })

      if (!response.ok) {
        const preview = await response.text().catch(() => '')
        throw new Error(
          `HTTP ${response.status}：${preview.slice(0, 200) || response.statusText}`
        )
      }

      const json = (await response.json()) as Record<string, unknown>
      if (provider.kind === 'anthropic') {
        const content = Array.isArray(json.content) ? json.content : []
        const text = content
          .map((part) =>
            part && typeof part === 'object' && 'text' in part
              ? String((part as { text?: unknown }).text ?? '')
              : ''
          )
          .join('')
        return {
          text,
          usage: toUsage(json.usage),
          raw: json
        }
      }

      const choices = Array.isArray(json.choices) ? json.choices : []
      const first = choices[0] as
        | { message?: { content?: unknown } }
        | undefined
      return {
        text:
          typeof first?.message?.content === 'string'
            ? first.message.content
            : '',
        usage: toUsage(json.usage),
        raw: json
      }
    } catch (error) {
      if (controller.signal.aborted) {
        throw new Error(`请求在 ${DEFAULT_TIMEOUT_MS}ms 内未返回`)
      }
      throw error
    } finally {
      clearTimeout(timer)
    }
  }

  listRuns(limit: number): ArenaRunResult[] {
    const rows = this.db.raw
      .prepare('SELECT run_json FROM arena_runs ORDER BY created_at DESC LIMIT ?')
      .all(limit) as Array<{ run_json: string }>
    const runs: ArenaRunResult[] = []
    for (const row of rows) {
      try {
        runs.push(JSON.parse(row.run_json) as ArenaRunResult)
      } catch {
        // 单条记录损坏不影响列表。
      }
    }
    return runs
  }

  private persist(run: ArenaRunResult): void {
    this.db.raw
      .prepare(
        'INSERT INTO arena_runs (run_id, created_at, run_json) VALUES (?, ?, ?)'
      )
      .run(run.run_id, run.completed_at, JSON.stringify(run))
  }
}

function resolveEndpoint(provider: ModelProviderConfig): string {
  if (provider.kind === 'mock') {
    return 'mock://local'
  }
  const base = provider.base_url.replace(/\/+$/, '')
  const suffix = provider.kind === 'anthropic' ? '/messages' : '/chat/completions'
  return base.endsWith(suffix) ? base : `${base}${suffix}`
}

function toUsage(raw: unknown): TokenUsage | null {
  if (!raw || typeof raw !== 'object') {
    return null
  }
  const record = raw as {
    input_tokens?: unknown
    output_tokens?: unknown
    prompt_tokens?: unknown
    completion_tokens?: unknown
    cache_read_input_tokens?: unknown
  }
  const input = numberOrNull(record.input_tokens ?? record.prompt_tokens)
  const output = numberOrNull(record.output_tokens ?? record.completion_tokens)
  if (input === null && output === null) {
    return null
  }
  const cached = numberOrNull(record.cache_read_input_tokens)
  const inputTokens = input ?? 0
  const outputTokens = output ?? 0
  return {
    input_tokens: inputTokens,
    output_tokens: outputTokens,
    ...(cached === null ? {} : { cached_input_tokens: cached }),
    total_tokens: inputTokens + outputTokens
  }
}

function computeCost(
  provider: ModelProviderConfig,
  modelId: string,
  usage: TokenUsage | null
): number | null {
  if (!usage) {
    return null
  }
  const model = provider.models.find((item) => item.model_id === modelId)
  const pricing = model?.pricing
  if (!pricing) {
    return null
  }
  const cached = usage.cached_input_tokens ?? 0
  const uncachedInput = Math.max(0, usage.input_tokens - cached)
  const inputCost = (uncachedInput / 1_000_000) * pricing.input_per_million_usd
  const cachedCost =
    pricing.cached_input_per_million_usd === null
      ? 0
      : (cached / 1_000_000) * pricing.cached_input_per_million_usd
  const outputCost = (usage.output_tokens / 1_000_000) * pricing.output_per_million_usd
  return Number((inputCost + cachedCost + outputCost).toFixed(6))
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function toAgentError(error: unknown, providerId: string): AgentError {
  const message = error instanceof Error ? error.message : String(error)
  return {
    code: 'arena.contestant_failed',
    message,
    retryable: true,
    source: 'model',
    detail: { provider_id: providerId }
  }
}
