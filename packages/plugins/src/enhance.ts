import { Service, type Context } from '@deepseek-ai/cordis'
import type {
  JsonObject,
  JsonValue,
  PluginCapabilityDescriptor,
  PluginId,
  PluginParameterDescriptor
} from '@agent-demo/protocol'
import type {
  LoadedPluginModule,
  PluginCapabilityContext,
  PluginCapabilityDeclaration
} from './types'

/** 宿主暴露给增强插件的统一桥接能力。 */
export interface PluginHostBridge {
  attachCapabilities: (pluginName: string, declarations: PluginCapabilityDeclaration[]) => void
  listCapabilities: (pluginId?: PluginId | null) => PluginCapabilityDescriptor[]
  invoke: (pluginId: PluginId, capabilityId: string, input: JsonObject) => Promise<JsonValue>
  log: (level: 'debug' | 'info' | 'warn' | 'error', message: string, data?: unknown) => void
}

export interface PluginDefinition {
  name: string
  inject?: string[]
  Config?: unknown
  capabilities?: PluginCapabilityDeclaration[]
  apply?: (ctx: Context, config: unknown) => unknown
}

/**
 * 新插件的统一增强入口。
 *
 * 返回值同时是合法的 dsh/Cordis 插件对象（`{ name, inject, Config, apply }`）：
 * 宿主按 dsh 规则挂载，能力声明在执行期注册到宿主，已有 dsh 插件无需使用它。
 */
export function definePlugin(definition: PluginDefinition): LoadedPluginModule {
  return {
    name: definition.name,
    inject: definition.inject,
    Config: definition.Config,
    capabilities: definition.capabilities,
    apply(ctx, config) {
      const bridge = readBridge(ctx)
      if (bridge && definition.capabilities && definition.capabilities.length > 0) {
        bridge.attachCapabilities(definition.name, definition.capabilities)
      }
      return definition.apply?.(ctx as Context, config)
    }
  }
}

function readBridge(ctx: unknown): PluginHostBridge | null {
  try {
    const context = ctx as { get?: (name: string) => unknown }
    const bridge = context.get?.('pluginHostBridge')
    return (bridge as PluginHostBridge | undefined) ?? null
  } catch {
    return null
  }
}

/** 把能力声明转成可序列化描述（handler 不进入协议）。 */
export function describeCapability(
  pluginId: PluginId,
  declaration: PluginCapabilityDeclaration,
  index = 0
): PluginCapabilityDescriptor {
  const capabilityId = `${pluginId}:${declaration.name || `capability-${index}`}`
  return {
    capability_id: capabilityId,
    plugin_id: pluginId,
    name: declaration.name || `capability-${index}`,
    summary: declaration.summary,
    triggers: declaration.triggers ?? [],
    parameters: (declaration.parameters ?? []).map(describeParameter),
    tags: declaration.tags ?? []
  }
}

export function describeParameter(parameter: NonNullable<PluginCapabilityDeclaration['parameters']>[number]): PluginParameterDescriptor {
  return {
    name: parameter.name,
    type: parameter.type ?? 'unknown',
    required: parameter.required ?? false,
    description: parameter.description ?? null,
    enum_values: parameter.enum_values ?? null,
    default: (parameter.default ?? null) as JsonValue | null
  }
}

/** 能力处理器得到的增强上下文。 */
export function capabilityContext(
  pluginId: PluginId,
  capabilityId: string,
  bridge: PluginHostBridge
): PluginCapabilityContext {
  return {
    plugin_id: pluginId,
    capability_id: capabilityId,
    logger: (message, data) => bridge.log('info', message, data),
    invoke: async (targetPluginId, targetCapabilityId, input) =>
      bridge.invoke(targetPluginId, targetCapabilityId, input)
  }
}

/** `ctx.enhance`：新插件在运行期查询/调用其他插件能力的统一接口。 */
export function createEnhanceServiceClass(bridge: PluginHostBridge) {
  return class EnhanceService extends Service {
    constructor(ctx: Context) {
      super(ctx, 'enhance')
    }

    listCapabilities(pluginId?: PluginId | null): PluginCapabilityDescriptor[] {
      return bridge.listCapabilities(pluginId ?? null)
    }

    async invoke(pluginId: PluginId, capabilityId: string, input: JsonObject = {}): Promise<JsonValue> {
      return bridge.invoke(pluginId, capabilityId, input)
    }

    log(message: string, data?: unknown): void {
      bridge.log('info', message, data)
    }
  }
}
