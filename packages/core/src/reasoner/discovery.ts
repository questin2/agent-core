import type { ProviderTaskKind } from '@agent-demo/protocol'
import { CodexCliReasoner } from './codex-cli'
import type { ProviderSpec } from './provider-scheduler'

interface ProviderDiscoveryEntry {
  provider_id: string
  display_name?: string
  capabilities?: ProviderTaskKind[]
  priority?: number
  weight?: number
  max_concurrency?: number
  cli?: string
  timeout_ms?: number
}

const DEFAULT_CAPABILITIES: ProviderTaskKind[] = [
  'plan',
  'code',
  'review',
  'sub_agent',
  'chat'
]

function isReasonerEnabled(env: NodeJS.ProcessEnv): boolean {
  const mode = (env.AGENT_CORE_ENGINE ?? 'mock').toLowerCase()
  return mode === 'codex' || mode === 'real'
}

function createCodexSpec(
  entry: ProviderDiscoveryEntry,
  env: NodeJS.ProcessEnv
): ProviderSpec {
  const timeoutMs = entry.timeout_ms ?? Number(env.AGENT_CORE_REASONER_TIMEOUT_MS ?? 600_000)
  return {
    provider_id: entry.provider_id,
    display_name: entry.display_name ?? entry.provider_id,
    capabilities: entry.capabilities ?? DEFAULT_CAPABILITIES,
    priority: entry.priority ?? 100,
    weight: entry.weight ?? 1,
    max_concurrency: Math.max(1, entry.max_concurrency ?? 1),
    reasoner: new CodexCliReasoner({
      cli: entry.cli ?? env.AGENT_CORE_CODEX_CLI,
      timeout_ms: Number.isFinite(timeoutMs) ? timeoutMs : 600_000
    })
  }
}

/**
 * 从环境变量发现真实 Reasoner 节点。
 *
 * - 默认：`AGENT_CORE_ENGINE=codex|real` 时只发现一个 `codex_cli` 节点；
 * - 多节点：`AGENT_CORE_REASONER_PROVIDERS` 传 JSON 数组，可配置多个 CLI/并发度，
 *   调度器据此做负载均衡与故障转移。
 * - 未启用真实引擎时返回空数组，Mock 模式不会凭空出现“可用节点”。
 */
export function resolveReasonerProviderSpecs(
  env: NodeJS.ProcessEnv = process.env
): ProviderSpec[] {
  if (!isReasonerEnabled(env)) {
    return []
  }

  const raw = env.AGENT_CORE_REASONER_PROVIDERS?.trim()
  if (!raw) {
    const concurrency = Number(env.AGENT_CORE_REASONER_CONCURRENCY ?? 2)
    return [
      createCodexSpec(
        {
          provider_id: 'codex_cli',
          display_name: 'Codex CLI',
          max_concurrency: Number.isFinite(concurrency) ? concurrency : 2
        },
        env
      )
    ]
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    throw new Error(
      `AGENT_CORE_REASONER_PROVIDERS is not valid JSON: ${
        error instanceof Error ? error.message : String(error)
      }`
    )
  }
  if (!Array.isArray(parsed)) {
    throw new Error('AGENT_CORE_REASONER_PROVIDERS must be a JSON array')
  }

  const seen = new Set<string>()
  return parsed.map((item, index) => {
    if (!item || typeof item !== 'object') {
      throw new Error(`AGENT_CORE_REASONER_PROVIDERS[${index}] must be an object`)
    }
    const entry = item as ProviderDiscoveryEntry
    if (!entry.provider_id || typeof entry.provider_id !== 'string') {
      throw new Error(
        `AGENT_CORE_REASONER_PROVIDERS[${index}].provider_id is required`
      )
    }
    if (seen.has(entry.provider_id)) {
      throw new Error(
        `AGENT_CORE_REASONER_PROVIDERS contains duplicated provider_id: ${entry.provider_id}`
      )
    }
    seen.add(entry.provider_id)
    return createCodexSpec(entry, env)
  })
}
