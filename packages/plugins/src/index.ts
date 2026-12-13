import type {
  JsonObject,
  PluginBenchmarkReport,
  PluginCapabilityDescriptor,
  PluginCodegenParams,
  PluginCodegenResult,
  PluginCompletionResult,
  PluginDescriptor,
  PluginId,
  PluginInvocationRequest,
  PluginInvocationResult,
  PluginIsolationLevel,
  PluginLifecycleState,
  PluginRuntimeMetricsSnapshot
} from '@agent-demo/protocol'
import { PluginHost, type PluginHostOptions } from './runtime/host'
import { createCodegenProvider, type CodegenOptions, type CodegenProvider } from './capabilities/codegen'
import { RuntimeInjector } from './capabilities/injector'
import { CompletionService } from './capabilities/completion'
import { PluginOrchestrator } from './interaction/orchestrator'
import { createIntentResolver, type IntentResolver, type NluOptions } from './interaction/nlu'
import { ParameterAdapter } from './interaction/params'
import { PluginBenchmark } from './benchmark'

export * from './types'
export * from './errors'
export * from './manifest/package'
export * from './manifest/patch'
export * from './runtime/scheduler'
export * from './runtime/isolation'
export * from './runtime/host'
export * from './compat/services'
export * from './enhance'
export * from './capabilities/codegen'
export * from './capabilities/injector'
export * from './capabilities/completion'
export * from './interaction/nlu'
export * from './interaction/params'
export * from './interaction/orchestrator'
export * from './benchmark'

export interface PluginSystemOptions {
  workspace_root: string
  host_version: string
  concurrency?: number
  load_timeout_ms?: number
  codegen?: CodegenOptions
  nlu?: NluOptions
  logger?: PluginHostOptions['logger']
}

/**
 * 插件子系统外观：把 dsh 兼容宿主与三层增强能力组装成一个可注入 Core 的服务。
 *
 * - 加载/运行时层：`host`（Cordis 兼容）+ 调度器 + 受控隔离；
 * - 能力扩展层：`codegen` + `injector`（运行时代码注入）；
 * - 交互适配层：`orchestrator`（NL 触发、参数适配、跨插件编排）。
 */
export class PluginSystem {
  readonly host: PluginHost
  readonly codegen: CodegenProvider
  readonly injector: RuntimeInjector
  readonly completion: CompletionService
  readonly orchestrator: PluginOrchestrator
  readonly resolver: IntentResolver
  readonly benchmark: PluginBenchmark

  private constructor(options: PluginSystemOptions, resolver: IntentResolver, codegen: CodegenProvider) {
    this.host = new PluginHost({
      workspace_root: options.workspace_root,
      host_version: options.host_version,
      concurrency: options.concurrency,
      load_timeout_ms: options.load_timeout_ms,
      logger: options.logger
    })
    this.resolver = resolver
    this.codegen = codegen
    this.injector = new RuntimeInjector({
      host: this.host,
      codegen,
      logger: options.logger
    })
    this.completion = new CompletionService(this.host)
    this.orchestrator = new PluginOrchestrator({
      host: this.host,
      resolver,
      adapter: new ParameterAdapter(),
      logger: options.logger
    })
    this.benchmark = new PluginBenchmark({
      host: this.host,
      host_version: options.host_version,
      workspace_root: options.workspace_root,
      logger: options.logger
    })
  }

  static async create(options: PluginSystemOptions): Promise<PluginSystem> {
    const resolver = createIntentResolver(options.nlu)
    const codegen = createCodegenProvider(options.codegen)
    const system = new PluginSystem(options, resolver, codegen)
    await system.host.initialize()
    return system
  }

  /* ------------------------------ 生命周期 ------------------------------ */

  list(filter?: { state?: PluginLifecycleState[] | null; include_disabled?: boolean }): {
    plugins: PluginDescriptor[]
  } {
    return { plugins: this.host.list(filter) }
  }

  inspect(pluginId: PluginId) {
    return this.host.inspect(pluginId)
  }

  load(input: {
    module_id: string
    plugin_id?: PluginId | null
    config?: JsonObject | null
    isolation?: PluginIsolationLevel
  }): Promise<PluginDescriptor> {
    return this.host.load(input)
  }

  /** 加载 dsh 组合包（`dsh.bundle.patch` 展开为组合行）。 */
  loadBundle(packageDir: string, layerId: string | null): Promise<PluginDescriptor[]> {
    return this.host.loadPackage(packageDir, layerId)
  }

  unload(pluginId: PluginId): Promise<{ unloaded: true }> {
    return this.host.unload(pluginId).then(() => ({ unloaded: true as const }))
  }

  reload(pluginId: PluginId, config?: JsonObject | null): Promise<PluginDescriptor> {
    return this.host.reload(pluginId, config)
  }

  enable(pluginId: PluginId, enabled: boolean): Promise<PluginDescriptor> {
    return this.host.setEnabled(pluginId, enabled)
  }

  configure(pluginId: PluginId, config: JsonObject): Promise<PluginDescriptor> {
    return this.host.configure(pluginId, config)
  }

  capabilities(pluginId: PluginId | null): { capabilities: PluginCapabilityDescriptor[] } {
    return { capabilities: this.host.listCapabilities(pluginId) }
  }

  /* --------------------------- 增强能力（三层） --------------------------- */

  invoke(request: PluginInvocationRequest): Promise<PluginInvocationResult> {
    return this.orchestrator.invoke(request)
  }

  orchestrate(text: string, maxSteps: number, execute: boolean): Promise<PluginInvocationResult> {
    return this.orchestrator.orchestrate(text, execute, maxSteps)
  }

  generate(params: PluginCodegenParams): Promise<PluginCodegenResult> {
    return this.injector.generate(params)
  }

  complete(prefix: string, pluginId: PluginId | null, limit: number): PluginCompletionResult {
    return this.completion.complete(prefix, pluginId, limit)
  }

  metrics(): PluginRuntimeMetricsSnapshot {
    return this.host.metrics()
  }

  runBenchmark(options: { iterations?: number; plugin_count?: number }): Promise<PluginBenchmarkReport> {
    return this.benchmark.run(options)
  }

  async dispose(): Promise<void> {
    await this.host.dispose()
  }
}

export async function createPluginSystem(options: PluginSystemOptions): Promise<PluginSystem> {
  return PluginSystem.create(options)
}
