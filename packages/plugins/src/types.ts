import type { Context } from '@deepseek-ai/cordis'
import type {
  JsonObject,
  PluginId,
  PluginIsolationLevel,
  PluginManifestInfo,
  PluginOrigin
} from '@agent-demo/protocol'

/** 一次插件加载请求。 */
export interface PluginLoadInput {
  /** dsh 组合行的 `name`，或本地模块路径。 */
  module_id: string
  plugin_id?: PluginId | null
  config?: JsonObject | null
  isolation?: PluginIsolationLevel
  origin?: PluginOrigin
  /** 模块解析基准目录，默认取宿主工作区。 */
  base_dir?: string | null
  /** 已解析的 dsh 包清单。 */
  manifest?: PluginManifestInfo | null
  /** 提供该插件的组合层。 */
  layer_id?: string | null
  /** 重新加载时绕开 ESM 模块缓存。 */
  bust_cache?: boolean
}

/** 解析后可直接挂载的组合行。 */
export interface PluginCompositionRow {
  row_id: string
  module_id: string
  config: JsonObject
  /** 该行是否显式声明了 config；覆盖行未声明时保留前层配置。 */
  has_config: boolean
  disabled: boolean
  inject: string[]
  layer_id: string
  source: string
}

/** 组合层：一个 cordis.yml / cordis.patch.yml。 */
export interface PluginCompositionLayer {
  layer_id: string
  source: string
  rows: PluginCompositionRow[]
}

/** 插件模块导出的增强能力声明（新插件使用）。 */
export interface PluginCapabilityDeclaration {
  name: string
  summary: string
  triggers?: string[]
  tags?: string[]
  parameters?: Array<{
    name: string
    type?: 'string' | 'number' | 'boolean' | 'object' | 'array' | 'unknown'
    required?: boolean
    description?: string
    enum_values?: string[]
    default?: unknown
  }>
  handler: (input: JsonObject, context: PluginCapabilityContext) => unknown | Promise<unknown>
}

/** 能力处理器可用的增强上下文。 */
export interface PluginCapabilityContext {
  plugin_id: PluginId
  capability_id: string
  logger: (message: string, data?: unknown) => void
  invoke: (plugin_id: string, capability_id: string, input: JsonObject) => Promise<unknown>
}

/** 插件模块的完整形状：dsh 三种形态与增强能力声明的并集。 */
export interface LoadedPluginModule {
  name?: string
  Config?: unknown
  inject?: string[] | Record<string, unknown>
  provide?: string | string[]
  apply?: (ctx: Context, config: unknown) => unknown
  capabilities?: PluginCapabilityDeclaration[]
}

/** 调度优先级。 */
export type SchedulerPriority = 'critical' | 'normal' | 'background'

export interface SchedulerTask<T> {
  id: string
  priority: SchedulerPriority
  run: () => Promise<T>
  timeout_ms: number
}

export interface SchedulerMetrics {
  queued: number
  running: number
  completed: number
  failed: number
  avg_wait_ms: number
  avg_run_ms: number
  p95_run_ms: number
}

/** 插件运行时内部记录。 */
export interface PluginRecord {
  plugin_id: PluginId
  module_id: string
  display_name: string
  version: string | null
  origin: PluginOrigin
  isolation: PluginIsolationLevel
  config: JsonObject
  enabled: boolean
  module: LoadedPluginModule | null
  manifest: PluginManifestInfo | null
  layer_id: string | null
  budget: { max_effects: number; max_capabilities: number }
  diagnostics: import('@agent-demo/protocol').PluginDiagnostic[]
  loaded_at: string | null
  metrics: {
    load_ms: number | null
    last_reload_ms: number | null
    reload_count: number
    invocations: number
    failures: number
    effect_count: number
    total_invocation_ms: number
  }
}

/** 运行时注入的模块登记。 */
export interface GeneratedModuleRecord {
  module_id: string
  plugin_id: PluginId
  code: string
  created_at: string
}
