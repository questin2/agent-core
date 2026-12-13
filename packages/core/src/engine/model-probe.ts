import type {
  AgentError,
  JsonValue,
  ModelConnectionTestResult,
  ModelDescriptor,
  ModelProviderConfig
} from '@agent-demo/protocol'
import { nowIso } from '../utils/id'

export interface ModelProbeOptions {
  provider: ModelProviderConfig
  model: ModelDescriptor | null
  apiKey: string | null
  timeoutMs: number
  fetchImpl: typeof fetch
}

const BODY_PREVIEW_LIMIT = 400

/** 按 OpenAI / Anthropic 的既有路径约定拼出待探测端点。 */
export function resolveProbeEndpoint(provider: ModelProviderConfig): string {
  if (provider.kind === 'mock') {
    return 'mock://local'
  }

  const base = provider.base_url.replace(/\/+$/, '')
  const suffix = provider.kind === 'anthropic' ? '/messages' : '/chat/completions'
  return base.endsWith(suffix) ? base : `${base}${suffix}`
}

function modelError(
  code: string,
  message: string,
  retryable: boolean,
  detail: JsonValue | null = null
): AgentError {
  return {
    code,
    message,
    retryable,
    source: 'model',
    ...(detail === null ? {} : { detail })
  }
}

function mapHttpError(
  status: number,
  providerId: string,
  bodyPreview: string
): AgentError {
  const detail: JsonValue = {
    http_status: status,
    provider_id: providerId,
    body_preview: bodyPreview
  }

  if (status === 401 || status === 403) {
    return modelError('model.unauthorized', 'API Key 被拒绝（401/403）', false, detail)
  }
  if (status === 429) {
    return modelError('model.rate_limited', '请求被限流（429）', true, detail)
  }
  if (status === 404) {
    return modelError(
      'model.endpoint_not_found',
      '端点或模型不存在（404），请检查 base_url 与 model_id',
      false,
      detail
    )
  }
  if (status >= 500) {
    return modelError('model.server_error', `模型服务端错误（${status}）`, true, detail)
  }
  return modelError('model.http_error', `模型请求失败（${status}）`, false, detail)
}

function buildRequest(
  options: ModelProbeOptions,
  endpoint: string,
  apiKey: string
): { headers: Record<string, string>; body: string } {
  const { provider, model } = options
  const modelId = model?.model_id ?? 'unknown'

  if (provider.kind === 'anthropic') {
    return {
      headers: {
        'content-type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': provider.anthropic_version,
        ...provider.headers
      },
      body: JSON.stringify({
        model: modelId,
        max_tokens: 8,
        messages: [{ role: 'user', content: 'ping' }]
      })
    }
  }

  return {
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${apiKey}`,
      ...(provider.kind === 'openai_compatible' && provider.organization
        ? { 'openai-organization': provider.organization }
        : {}),
      ...(provider.kind === 'openai_compatible' ? provider.headers : {})
    },
    body: JSON.stringify({
      model: modelId,
      max_tokens: 8,
      messages: [{ role: 'user', content: 'ping' }],
      stream: false
    })
  }
}

async function readBodyPreview(response: Response): Promise<string> {
  try {
    const text = await response.text()
    return text.slice(0, BODY_PREVIEW_LIMIT)
  } catch {
    return ''
  }
}

/**
 * 发起一次最小请求验证 Provider 可用性。
 * - mock：不发网络请求，直接按配置返回（simulate_failures 时模拟服务端错误）；
 * - 真实 Provider：POST 最小报文，超时用 AbortController 中断。
 */
export async function probeModelProvider(
  options: ModelProbeOptions
): Promise<ModelConnectionTestResult> {
  const { provider, model } = options
  const endpoint = resolveProbeEndpoint(provider)
  const checkedAt = nowIso()
  const base = {
    provider_id: provider.provider_id,
    provider_kind: provider.kind,
    model_id: model?.model_id ?? null,
    endpoint,
    checked_at: checkedAt
  }

  if (provider.kind === 'mock') {
    const ok = !provider.simulate_failures
    return {
      ...base,
      ok,
      latency_ms: provider.latency_ms,
      http_status: null,
      error: ok
        ? null
        : modelError('model.server_error', 'Mock Provider 配置为模拟失败', true, {
            provider_id: provider.provider_id
          })
    }
  }

  if (!options.apiKey) {
    return {
      ...base,
      ok: false,
      latency_ms: 0,
      http_status: null,
      error: modelError(
        'model.missing_api_key',
        '尚未配置 API Key，请先保存密钥再测试',
        false,
        { provider_id: provider.provider_id }
      )
    }
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), options.timeoutMs)
  const startedAt = Date.now()

  try {
    const request = buildRequest(options, endpoint, options.apiKey)
    const response = await options.fetchImpl(endpoint, {
      method: 'POST',
      headers: request.headers,
      body: request.body,
      signal: controller.signal
    })
    const latencyMs = Date.now() - startedAt

    if (response.ok) {
      return {
        ...base,
        ok: true,
        latency_ms: latencyMs,
        http_status: response.status,
        error: null
      }
    }

    const preview = await readBodyPreview(response)
    return {
      ...base,
      ok: false,
      latency_ms: latencyMs,
      http_status: response.status,
      error: mapHttpError(response.status, provider.provider_id, preview)
    }
  } catch (error) {
    const latencyMs = Date.now() - startedAt
    const aborted = controller.signal.aborted
    const message = error instanceof Error ? error.message : String(error)

    return {
      ...base,
      ok: false,
      latency_ms: latencyMs,
      http_status: null,
      error: aborted
        ? modelError(
            'model.timeout',
            `模型请求在 ${options.timeoutMs}ms 内未返回`,
            true,
            { provider_id: provider.provider_id, timeout_ms: options.timeoutMs }
          )
        : modelError('model.network_error', `无法连接模型端点：${message}`, true, {
            provider_id: provider.provider_id
          })
    }
  } finally {
    clearTimeout(timer)
  }
}
