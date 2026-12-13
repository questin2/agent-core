import type {
  ModelBadge,
  ModelRoute,
  ModelRouteResolution,
  ModelRouteRole,
  ModelRouterConfig,
  TopologyNodeType
} from '@agent-demo/protocol'

/**
 * 模型路由解析与配置校验。
 *
 * 解析优先级：node_type_overrides -> role_route_ids -> default_route_id。
 * 只有 enabled 的 route、其 provider 与 model 同时存在时才会命中，
 * 否则继续尝试下一优先级，最终回退到内置 Mock 徽标，保证执行链永不中断。
 */
export function resolveModelRoute(
  config: ModelRouterConfig,
  role: ModelRouteRole,
  nodeType: TopologyNodeType | null = null
): ModelRouteResolution | null {
  const candidates: Array<{
    routeId: string | undefined
    resolvedBy: ModelRouteResolution['resolved_by']
  }> = []

  if (nodeType) {
    candidates.push({
      routeId: config.node_type_overrides[nodeType],
      resolvedBy: 'node_type_override'
    })
  }
  candidates.push({
    routeId: config.role_route_ids[role],
    resolvedBy: 'role'
  })
  candidates.push({
    routeId: config.default_route_id,
    resolvedBy: 'default'
  })

  for (const candidate of candidates) {
    if (!candidate.routeId) {
      continue
    }
    const route: ModelRoute | undefined = config.routes.find(
      (item) => item.route_id === candidate.routeId && item.enabled
    )
    if (!route) {
      continue
    }
    const provider = config.providers.find(
      (item) => item.provider_id === route.provider_id && item.enabled
    )
    if (!provider) {
      continue
    }
    const model = provider.models.find(
      (item) => item.model_id === route.model_id
    )
    if (!model) {
      continue
    }
    return {
      route,
      provider,
      model,
      resolved_by: candidate.resolvedBy
    }
  }

  return null
}

const FALLBACK_BADGE: Omit<ModelBadge, 'role'> = {
  provider_id: 'mock',
  provider_name: 'Mock Provider',
  model_id: 'mock-reasoner',
  model_name: 'Mock Reasoner'
}

export function toModelBadge(
  resolution: ModelRouteResolution | null,
  role: ModelRouteRole
): ModelBadge {
  if (!resolution) {
    return { ...FALLBACK_BADGE, role }
  }
  return {
    provider_id: resolution.provider.provider_id,
    provider_name: resolution.provider.display_name,
    model_id: resolution.model.model_id,
    model_name: resolution.model.display_name,
    role
  }
}

const MODEL_ROUTE_ROLES: ModelRouteRole[] = [
  'plan',
  'code',
  'review',
  'sub_agent',
  'chat',
  'summarize',
  'title'
]

const TOPOLOGY_NODE_TYPES: TopologyNodeType[] = [
  'plan',
  'agent',
  'sub_agent',
  'tool',
  'hook',
  'review'
]

/**
 * 校验配置内部引用完整性。返回空数组表示合法。
 * 只校验“引用的 ID 必须存在”，不强制要求 route / provider 处于 enabled。
 */
export function validateModelRouterConfig(
  config: ModelRouterConfig
): string[] {
  const issues: string[] = []

  const providerIds = new Set<string>()
  for (const provider of config.providers) {
    if (providerIds.has(provider.provider_id)) {
      issues.push(`Duplicate provider_id: ${provider.provider_id}`)
    }
    providerIds.add(provider.provider_id)

    const modelIds = new Set<string>()
    for (const model of provider.models) {
      if (modelIds.has(model.model_id)) {
        issues.push(
          `Duplicate model_id ${model.model_id} in provider ${provider.provider_id}`
        )
      }
      modelIds.add(model.model_id)
    }
  }

  const routeIds = new Set<string>()
  for (const route of config.routes) {
    if (routeIds.has(route.route_id)) {
      issues.push(`Duplicate route_id: ${route.route_id}`)
    }
    routeIds.add(route.route_id)

    const provider = config.providers.find(
      (item) => item.provider_id === route.provider_id
    )
    if (!provider) {
      issues.push(
        `Route ${route.route_id} references unknown provider ${route.provider_id}`
      )
    } else if (
      !provider.models.some((model) => model.model_id === route.model_id)
    ) {
      issues.push(
        `Route ${route.route_id} references unknown model ${route.model_id}`
      )
    }
  }

  if (!routeIds.has(config.default_route_id)) {
    issues.push(`default_route_id is not defined: ${config.default_route_id}`)
  }

  for (const [role, routeId] of Object.entries(config.role_route_ids)) {
    if (!MODEL_ROUTE_ROLES.includes(role as ModelRouteRole)) {
      issues.push(`Unknown route role: ${role}`)
      continue
    }
    if (routeId && !routeIds.has(routeId)) {
      issues.push(`role_route_ids.${role} references unknown route ${routeId}`)
    }
  }

  for (const [nodeType, routeId] of Object.entries(
    config.node_type_overrides
  )) {
    if (!TOPOLOGY_NODE_TYPES.includes(nodeType as TopologyNodeType)) {
      issues.push(`Unknown node type override: ${nodeType}`)
      continue
    }
    if (routeId && !routeIds.has(routeId)) {
      issues.push(
        `node_type_overrides.${nodeType} references unknown route ${routeId}`
      )
    }
  }

  for (const contestant of config.arena.contestants) {
    if (!routeIds.has(contestant.route_id)) {
      issues.push(
        `Arena contestant ${contestant.contestant_id} references unknown route ${contestant.route_id}`
      )
    }
  }

  if (config.arena.judge_route_id && !routeIds.has(config.arena.judge_route_id)) {
    issues.push(
      `arena.judge_route_id references unknown route ${config.arena.judge_route_id}`
    )
  }

  return issues
}
