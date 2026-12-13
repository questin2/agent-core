import {
  PluginSystem,
  PluginSystemError,
  type PluginErrorCode
} from '@agent-demo/plugins'
import type {
  JsonObject,
  NotificationMethod,
  NotificationMethodMap,
  PluginBenchmarkReport,
  PluginCodegenParams,
  PluginCodegenResult,
  PluginCompletionResult,
  PluginDescriptor,
  PluginId,
  PluginInvocationRequest,
  PluginInvocationResult,
  PluginLifecycleState,
  PluginRuntimeMetricsSnapshot
} from '@agent-demo/protocol'
import { RPC_ERROR_CODES } from '@agent-demo/protocol'
import { CoreRpcError } from '../jsonrpc/errors'

export interface PluginServiceDeps {
  workspaceRoot: string
  /** 对外声明的 dsh 兼容版本，用于 engines.dsh 判断。 */
  dshVersion: string
  notify: <M extends NotificationMethod>(method: M, params: NotificationMethodMap[M]) => void
  log: (level: 'debug' | 'info' | 'warn' | 'error', scope: string, message: string, data?: unknown) => void
}

const ERROR_CODE_MAP: Record<PluginErrorCode, number> = {
  PLUGIN_NOT_FOUND: RPC_ERROR_CODES.pluginNotFound,
  PLUGIN_LOAD_FAILED: RPC_ERROR_CODES.pluginLoadFailed,
  PLUGIN_MANIFEST_INVALID: RPC_ERROR_CODES.pluginLoadFailed,
  PLUGIN_INCOMPATIBLE: RPC_ERROR_CODES.pluginIncompatible,
  PLUGIN_INVOCATION_FAILED: RPC_ERROR_CODES.pluginInvocationFailed,
  PLUGIN_CONFLICT: RPC_ERROR_CODES.pluginConflict,
  PLUGIN_NOT_ACTIVE: RPC_ERROR_CODES.invalidState
}

/**
 * Core 侧的插件子系统门面。
 *
 * 负责：初始化（含 dsh 兼容服务）、把插件子系统错误映射成协议错误码、
 * 把生命周期变化转成 `plugin.changed` 通知，并转发插件日志。
 */
export class PluginService {
  private readonly deps: PluginServiceDeps
  private readonly system: Promise<PluginSystem>

  constructor(deps: PluginServiceDeps) {
    this.deps = deps
    this.system = PluginSystem.create({
      workspace_root: deps.workspaceRoot,
      host_version: deps.dshVersion,
      concurrency: resolveConcurrency(),
      codegen: { mode: process.env.AGENT_PLUGINS_CODEGEN as 'auto' | 'mock' | 'codex' | undefined },
      nlu: { mode: process.env.AGENT_PLUGINS_NLU as 'auto' | 'heuristic' | 'claude' | undefined },
      logger: (level, message, data) => deps.log(level, 'plugin', message, data)
    }).catch((error: unknown) => {
      deps.log('error', 'plugin', 'plugin system failed to initialize', {
        error: error instanceof Error ? error.message : String(error)
      })
      throw error
    })
  }

  list(params: {
    state: PluginLifecycleState[] | null
    include_disabled: boolean
  }): Promise<{ plugins: PluginDescriptor[] }> {
    return this.guard(async () => (await this.system).list(params))
  }

  inspect(pluginId: PluginId) {
    return this.guard(async () => (await this.system).inspect(pluginId))
  }

  load(params: {
    module_id: string
    plugin_id: PluginId | null
    config: JsonObject | null
    isolation: 'in_process' | 'guarded'
  }): Promise<PluginDescriptor> {
    return this.guard(async () => {
      const descriptor = await (await this.system).load(params)
      this.publish(descriptor)
      return descriptor
    })
  }

  loadBundle(packageDir: string, layerId: string | null): Promise<{ plugins: PluginDescriptor[] }> {
    return this.guard(async () => {
      const plugins = await (await this.system).loadBundle(packageDir, layerId)
      for (const descriptor of plugins) {
        this.publish(descriptor)
      }
      return { plugins }
    })
  }

  unload(pluginId: PluginId): Promise<{ unloaded: true }> {
    return this.guard(async () => {
      const before = (await this.system).list({ include_disabled: true }).plugins
        .find((plugin) => plugin.plugin_id === pluginId)
      const result = await (await this.system).unload(pluginId)
      if (before) {
        this.deps.log('info', 'plugin', `plugin "${pluginId}" unloaded`, null)
      }
      return result
    })
  }

  reload(pluginId: PluginId, config: JsonObject | null): Promise<PluginDescriptor> {
    return this.guard(async () => {
      const descriptor = await (await this.system).reload(pluginId, config)
      this.publish(descriptor)
      return descriptor
    })
  }

  enable(pluginId: PluginId, enabled: boolean): Promise<PluginDescriptor> {
    return this.guard(async () => {
      const descriptor = await (await this.system).enable(pluginId, enabled)
      this.publish(descriptor)
      return descriptor
    })
  }

  configure(pluginId: PluginId, config: JsonObject): Promise<PluginDescriptor> {
    return this.guard(async () => {
      const descriptor = await (await this.system).configure(pluginId, config)
      this.publish(descriptor)
      return descriptor
    })
  }

  capabilities(pluginId: PluginId | null) {
    return this.guard(async () => (await this.system).capabilities(pluginId))
  }

  invoke(request: PluginInvocationRequest): Promise<PluginInvocationResult> {
    return this.guard(async () => (await this.system).invoke(request))
  }

  orchestrate(text: string, maxSteps: number, execute: boolean): Promise<PluginInvocationResult> {
    return this.guard(async () => (await this.system).orchestrate(text, maxSteps, execute))
  }

  codegen(params: PluginCodegenParams): Promise<PluginCodegenResult> {
    return this.guard(async () => (await this.system).generate(params))
  }

  completion(prefix: string, pluginId: PluginId | null, limit: number): Promise<PluginCompletionResult> {
    return this.guard(async () => (await this.system).complete(prefix, pluginId, limit))
  }

  metrics(): Promise<PluginRuntimeMetricsSnapshot> {
    return this.guard(async () => (await this.system).metrics())
  }

  benchmark(iterations: number, pluginCount: number): Promise<PluginBenchmarkReport> {
    return this.guard(async () =>
      (await this.system).runBenchmark({ iterations, plugin_count: pluginCount })
    )
  }

  async dispose(): Promise<void> {
    try {
      const system = await this.system
      await system.dispose()
    } catch {
      // 初始化失败时无可释放资源。
    }
  }

  private publish(descriptor: PluginDescriptor): void {
    this.deps.notify('plugin.changed', descriptor)
  }

  private async guard<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation()
    } catch (error) {
      if (error instanceof PluginSystemError) {
        throw new CoreRpcError(ERROR_CODE_MAP[error.code], error.message, {
          reason: error.code,
          detail: toJsonDetail(error.detail)
        })
      }
      if (error instanceof CoreRpcError) {
        throw error
      }
      throw new CoreRpcError(RPC_ERROR_CODES.pluginLoadFailed, 'Plugin subsystem failure', {
        reason: error instanceof Error ? error.message : String(error),
        detail: null
      })
    }
  }
}

function toJsonDetail(value: unknown): JsonObject | null {
  if (value === null || value === undefined) {
    return null
  }
  try {
    return JSON.parse(JSON.stringify(value)) as JsonObject
  } catch {
    return null
  }
}

function resolveConcurrency(): number {
  const parsed = Number.parseInt(process.env.AGENT_PLUGINS_CONCURRENCY ?? '', 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 8
}
