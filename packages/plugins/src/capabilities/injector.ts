import type {
  PluginCodegenParams,
  PluginCodegenResult,
  PluginDescriptor,
  PluginId,
  PluginIsolationLevel,
  JsonObject
} from '@agent-demo/protocol'
import type { PluginHost } from '../runtime/host'
import { inlineModuleId } from '../runtime/host'
import { PluginSystemError } from '../errors'
import { validateModuleCode, type CodegenProvider } from './codegen'

export interface InjectorDeps {
  host: PluginHost
  codegen: CodegenProvider
  logger?: (level: 'debug' | 'info' | 'warn' | 'error', message: string, data?: unknown) => void
}

export interface InjectOptions {
  plugin_id?: PluginId | null
  config?: JsonObject | null
  isolation?: PluginIsolationLevel
}

/**
 * 运行时代码注入器（codex 能力层的落地）。
 *
 * 生成的 ESM 源码经 `data:` URL 导入后交给同一个 Cordis 宿主挂载：
 * 与普通插件享有完全相同的生命周期、依赖注入与卸载语义，因此
 * "动态生成" 不是旁路执行，而是等价的一等插件。
 */
export class RuntimeInjector {
  private readonly host: PluginHost
  private readonly codegen: CodegenProvider
  private readonly log: InjectorDeps['logger']

  constructor(deps: InjectorDeps) {
    this.host = deps.host
    this.codegen = deps.codegen
    this.log = deps.logger
  }

  async generate(request: PluginCodegenParams): Promise<PluginCodegenResult> {
    return this.codegen.generate(request)
  }

  /** 注入源码；`plugin_id` 省略时按内容哈希生成稳定 ID。 */
  async injectCode(code: string, options: InjectOptions = {}): Promise<PluginDescriptor> {
    const validation = validateModuleCode(code)
    if (!validation.syntax_ok) {
      throw new PluginSystemError(
        'PLUGIN_LOAD_FAILED',
        `Generated module failed validation: ${validation.issues.join('; ')}`,
        validation
      )
    }

    const moduleId = inlineModuleId(code)
    const pluginId = options.plugin_id ?? moduleId
    const source = `${code}\n//# sourceURL=agent-plugin://${pluginId}`
    const dataUrl = `data:text/javascript;base64,${Buffer.from(source, 'utf8').toString('base64')}`

    this.host.registerGeneratedModule({
      module_id: moduleId,
      plugin_id: pluginId,
      code,
      created_at: new Date().toISOString()
    })

    this.log?.('info', `injecting generated plugin "${pluginId}"`, { module_id: moduleId })
    return this.host.load({
      module_id: dataUrl,
      plugin_id: pluginId,
      config: options.config ?? {},
      isolation: options.isolation ?? 'guarded',
      origin: 'inline_generated',
      bust_cache: true
    })
  }

  /** 生成并注入；返回生成结果与插件描述。 */
  async injectFromPrompt(
    request: PluginCodegenParams,
    options: InjectOptions = {}
  ): Promise<{ codegen: PluginCodegenResult; plugin: PluginDescriptor }> {
    const codegen = await this.generate(request)
    const plugin = await this.injectCode(codegen.code, options)
    return { codegen, plugin }
  }

  /** 热替换：卸载旧实例后用新代码重新挂载，保持 plugin_id 不变。 */
  async hotSwap(pluginId: PluginId, code: string): Promise<PluginDescriptor> {
    const existing = this.host.list({ include_disabled: true }).find((item) => item.plugin_id === pluginId)
    if (!existing) {
      throw new PluginSystemError('PLUGIN_NOT_FOUND', `Unknown plugin "${pluginId}"`)
    }
    if (existing.state !== 'failed') {
      await this.host.unload(pluginId)
    }
    return this.injectCode(code, {
      plugin_id: pluginId,
      config: existing.config,
      isolation: existing.isolation
    })
  }
}
