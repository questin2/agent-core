import { Context, type Fiber } from '@deepseek-ai/cordis'
import { createHash } from 'node:crypto'
import { existsSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type {
  JsonObject,
  JsonValue,
  PluginCapabilityDescriptor,
  PluginConfigField,
  PluginDescriptor,
  PluginId,
  PluginIsolationLevel,
  PluginLayerInfo,
  PluginLifecycleState,
  PluginManifestInfo
} from '@agent-demo/protocol'
import { PluginSystemError, describeError } from '../errors'
import {
  derivePluginId,
  readDshManifest,
  readPackageManifest,
  resolveModuleSpecifier,
  resolvePackageEntry,
  resolvePackageEntryLoose
} from '../manifest/package'
import { applyCompositionLayers, loadPatchLayer, resolveJsExpressions } from '../manifest/patch'
import { PluginScheduler } from './scheduler'
import { ResourceTracker, createGuardedContext } from './isolation'
import { LlmService, SessionProjectionsService, ToolsService } from '../compat/services'
import {
  capabilityContext,
  createEnhanceServiceClass,
  describeCapability,
  type PluginHostBridge
} from '../enhance'
import type {
  GeneratedModuleRecord,
  LoadedPluginModule,
  PluginCapabilityDeclaration,
  PluginCompositionRow,
  PluginLoadInput,
  PluginRecord
} from '../types'
import { isPlainObject, toJsonObject, toJsonValue } from '../utils/json'

const FIBER_PENDING = 0
const FIBER_LOADING = 1
const FIBER_ACTIVE = 2
const FIBER_FAILED = 3

const DEFAULT_BUDGET = { max_effects: 4096, max_capabilities: 256 }

type LogLevel = 'debug' | 'info' | 'warn' | 'error'

export interface PluginHostOptions {
  workspace_root: string
  host_version: string
  concurrency?: number
  time_slice_ms?: number
  load_timeout_ms?: number
  logger?: (level: LogLevel, message: string, data?: unknown) => void
  /** 可注入的外部根上下文（测试用）。 */
  root_context?: Context
}

interface MountedPlugin {
  record: PluginRecord
  fiber: Fiber | null
  tracker: ResourceTracker
  capabilities: Map<string, PluginCapabilityDeclaration>
}

interface CapabilityEntry {
  plugin_id: PluginId
  declaration: PluginCapabilityDeclaration
  descriptor: PluginCapabilityDescriptor
}

export interface NormalizedPlugin {
  plugin: unknown
  meta: LoadedPluginModule
  /** 可被受控上下文包装的 apply；类插件为 null（由 Cordis 直接构造）。 */
  wrappable_apply: ((ctx: Context, config: unknown) => unknown) | null
}

/**
 * dsh 兼容插件宿主。
 *
 * 兼容性由真实 Cordis 运行时保证：插件以 dsh 的三种形态（函数 / 对象 / 类）
 * 原样挂载，`Config` 由标准 Schema 校验并补默认值，`inject` 由 Cordis 做可用性
 * 门控，卸载由 fiber 回收全部 effect。宿主只在其上叠加调度、隔离与增强能力，
 * 不改变插件契约。
 */
export class PluginHost {
  private readonly root: Context
  private readonly scheduler: PluginScheduler
  private readonly loadTimeoutMs: number
  private readonly hostVersion: string
  private readonly workspaceRoot: string
  private readonly log: PluginHostOptions['logger']
  private readonly mounted = new Map<PluginId, MountedPlugin>()
  private readonly capabilities = new Map<string, CapabilityEntry>()
  private readonly generated = new Map<string, GeneratedModuleRecord>()
  private readonly layerInfos: PluginLayerInfo[] = []
  private initialized: Promise<void> | null = null
  private disposed = false

  constructor(options: PluginHostOptions) {
    this.workspaceRoot = options.workspace_root
    this.hostVersion = options.host_version
    this.loadTimeoutMs = options.load_timeout_ms ?? 8_000
    this.log = options.logger
    this.root = options.root_context ?? new Context()
    this.scheduler = new PluginScheduler({
      concurrency: options.concurrency ?? 8,
      time_slice_ms: options.time_slice_ms ?? 0
    })
  }

  get context(): Context {
    return this.root
  }

  get concurrencyLimit(): number {
    return this.scheduler.limit
  }

  get generatedModuleCount(): number {
    return this.generated.size
  }

  get schedulerMetrics() {
    return this.scheduler.getMetrics()
  }

  /** 安装 dsh 兼容服务与增强接口；幂等，加载插件前必须 await。 */
  async initialize(): Promise<void> {
    if (this.initialized) {
      return this.initialized
    }
    this.initialized = (async () => {
      const bridge: PluginHostBridge = {
        attachCapabilities: (pluginName, declarations) => {
          const entry = [...this.mounted.values()].find(
            (candidate) =>
              candidate.record.display_name === pluginName ||
              candidate.record.plugin_id === pluginName ||
              candidate.record.module_id === pluginName
          )
          if (!entry) {
            this.writeLog('warn', `capability owner "${pluginName}" is not mounted`, null)
            return
          }
          this.registerCapabilityDeclarations(entry, declarations)
        },
        listCapabilities: (pluginId) => this.listCapabilities(pluginId),
        invoke: (pluginId, capabilityId, input) => this.invokeCapability(pluginId, capabilityId, input),
        log: (level, message, data) => this.writeLog(level, message, data)
      }

      await this.root.plugin(SessionProjectionsService)
      await this.root.plugin(ToolsService)
      await this.root.plugin(LlmService)
      await this.root.plugin(createEnhanceServiceClass(bridge) as never, undefined as never)
      this.root.provide('pluginHostBridge', bridge)
    })()
    return this.initialized
  }

  /**
   * 加载单个模块（dsh 组合行 / 本地模块 / 内联模块）。
   * `module_id` 可以是包名、绝对/相对路径或 `data:` URL。
   */
  async load(input: PluginLoadInput): Promise<PluginDescriptor> {
    this.assertAlive()
    await this.initialize()

    const pluginId = derivePluginId(input.module_id, input.plugin_id)
    const existing = this.mounted.get(pluginId)
    if (existing && existing.record.enabled) {
      throw new PluginSystemError(
        'PLUGIN_CONFLICT',
        `Plugin "${pluginId}" is already mounted; use plugin.reload instead`,
        { plugin_id: pluginId, state: this.stateOf(existing) }
      )
    }

    const baseDir = input.base_dir ?? this.workspaceRoot
    const startedAt = Date.now()
    const manifest = input.manifest ?? this.tryReadManifest(input.module_id, baseDir)
    const isolation: PluginIsolationLevel = input.isolation ?? 'in_process'
    const config = this.resolveConfig(input.config ?? {}, input.module_id)

    const record: PluginRecord = {
      plugin_id: pluginId,
      module_id: input.module_id,
      display_name: input.plugin_id ?? manifest?.package_name ?? derivePluginId(input.module_id),
      version: manifest?.version ?? null,
      origin: input.origin ?? (manifest ? 'dsh_package' : 'local_module'),
      isolation,
      config,
      enabled: true,
      module: null,
      manifest,
      layer_id: input.layer_id ?? null,
      budget: DEFAULT_BUDGET,
      diagnostics: [],
      loaded_at: null,
      metrics: {
        load_ms: null,
        last_reload_ms: null,
        reload_count: 0,
        invocations: 0,
        failures: 0,
        effect_count: 0,
        total_invocation_ms: 0
      }
    }

    if (manifest && !manifest.compatible) {
      record.diagnostics.push({
        code: 'ENGINES_DSH_MISMATCH',
        severity: 'error',
        message: `engines.dsh "${manifest.engines_dsh}" 不接受当前宿主版本 ${this.hostVersion}`,
        detail: { engines_dsh: manifest.engines_dsh, host_version: this.hostVersion }
      })
    }

    const tracker = new ResourceTracker(DEFAULT_BUDGET, isolation === 'guarded')
    const entry: MountedPlugin = {
      record,
      fiber: null,
      tracker,
      capabilities: new Map()
    }

    try {
      const normalized = await this.scheduler.schedule({
        id: `load:${pluginId}`,
        priority: record.origin === 'dsh_package' ? 'normal' : 'background',
        timeout_ms: this.loadTimeoutMs,
        run: () => this.importPluginModule(input.module_id, baseDir, input.bust_cache ?? false)
      })
      record.module = normalized.meta
      record.display_name = normalized.meta.name ?? record.display_name
      await this.mount(entry, normalized)
    } catch (error) {
      record.diagnostics.push({
        code: error instanceof PluginSystemError ? error.code : 'PLUGIN_LOAD_FAILED',
        severity: 'error',
        message: error instanceof Error ? error.message : String(error),
        detail: toJsonValue(error instanceof PluginSystemError ? error.detail : describeError(error))
      })
      record.metrics.failures += 1
      this.mounted.set(pluginId, entry)
      this.writeLog('error', `plugin "${pluginId}" failed to load`, toJsonValue(describeError(error)))
      return this.describe(entry)
    }

    record.metrics.load_ms = Date.now() - startedAt
    record.loaded_at = new Date().toISOString()
    this.mounted.set(pluginId, entry)
    this.syncDependencyDiagnostics(entry)
    this.writeLog('info', `plugin "${pluginId}" loaded as ${this.stateOf(entry)}`, {
      module_id: input.module_id,
      load_ms: record.metrics.load_ms
    })
    return this.describe(entry)
  }

  /** 加载 dsh 包：有 `dsh.bundle.patch` 时按组合层展开，否则加载包入口。 */
  async loadPackage(packageDir: string, layerId?: string | null): Promise<PluginDescriptor[]> {
    this.assertAlive()
    const manifest = readDshManifest(packageDir, this.hostVersion)
    const resolvedLayerId = layerId ?? `package:${manifest.package_name ?? packageDir}`

    if (manifest.compatible && manifest.bundle_patch && existsSync(manifest.bundle_patch)) {
      const layer = loadPatchLayer(manifest.bundle_patch, resolvedLayerId)
      this.layerInfos.push({
        layer_id: resolvedLayerId,
        source: manifest.bundle_patch,
        row_id: null,
        plugin_module: manifest.package_name ?? packageDir,
        applied: true
      })
      return this.loadRows(layer.rows)
    }

    return [
      await this.load({
        module_id: resolvePackageEntry(packageDir),
        plugin_id: manifest.package_name,
        base_dir: packageDir,
        manifest,
        origin: 'dsh_package',
        layer_id: resolvedLayerId
      })
    ]
  }

  /** 加载一个 `cordis.yml` / `cordis.patch.yml` 组合层。 */
  async loadPatchFile(filePath: string, layerId?: string | null): Promise<PluginDescriptor[]> {
    this.assertAlive()
    const resolvedLayerId = layerId ?? `patch:${filePath}`
    const layer = loadPatchLayer(filePath, resolvedLayerId)
    return this.loadRows(layer.rows)
  }

  /** 按组合行批量加载；并发由调度器统一控制。 */
  async loadRows(rows: PluginCompositionRow[]): Promise<PluginDescriptor[]> {
    const enabled = rows.filter((row) => !row.disabled && row.module_id.length > 0)
    const results = await Promise.all(
      enabled.map((row) =>
        this.load({
          module_id: row.module_id,
          plugin_id: row.row_id,
          config: row.config,
          origin: 'dsh_patch_row',
          layer_id: row.layer_id,
          base_dir: row.source.startsWith('<') ? this.workspaceRoot : dirname(row.source)
        })
      )
    )
    return results
  }

  /** 组合层合并（insert 与覆盖），后层按行 id 胜出。 */
  applyLayers(layerFiles: string[]): PluginCompositionRow[] {
    const layers = layerFiles.map((filePath, index) =>
      loadPatchLayer(filePath, `layer-${index}:${filePath}`)
    )
    return applyCompositionLayers(layers)
  }

  async unload(pluginId: PluginId): Promise<void> {
    const entry = this.requireEntry(pluginId)
    await this.unmount(entry)
    this.mounted.delete(pluginId)
    this.writeLog('info', `plugin "${pluginId}" unloaded`, null)
  }

  async reload(pluginId: PluginId, config?: JsonObject | null): Promise<PluginDescriptor> {
    const entry = this.requireEntry(pluginId)
    const startedAt = Date.now()
    const previous = entry.record
    await this.unmount(entry)
    this.mounted.delete(pluginId)

    const descriptor = await this.load({
      module_id: previous.module_id,
      plugin_id: previous.plugin_id,
      config: config ?? previous.config,
      isolation: previous.isolation,
      origin: previous.origin,
      manifest: previous.manifest,
      layer_id: previous.layer_id,
      bust_cache: true
    })
    const reloaded = this.mounted.get(previous.plugin_id)
    if (reloaded) {
      reloaded.record.metrics.last_reload_ms = Date.now() - startedAt
      reloaded.record.metrics.reload_count = previous.metrics.reload_count + 1
    }
    return reloaded ? this.describe(reloaded) : descriptor
  }

  async configure(pluginId: PluginId, config: JsonObject): Promise<PluginDescriptor> {
    const entry = this.requireEntry(pluginId)
    const next = this.resolveConfig(config, entry.record.module_id)
    const descriptor = await this.reload(pluginId, next)
    if (descriptor.state === 'failed') {
      throw new PluginSystemError(
        'PLUGIN_LOAD_FAILED',
        `Plugin "${pluginId}" rejected its new configuration`,
        descriptor.diagnostics
      )
    }
    return descriptor
  }

  async setEnabled(pluginId: PluginId, enabled: boolean): Promise<PluginDescriptor> {
    const entry = this.mounted.get(pluginId)
    if (!entry) {
      throw new PluginSystemError('PLUGIN_NOT_FOUND', `Unknown plugin "${pluginId}"`)
    }
    if (entry.record.enabled === enabled) {
      return this.describe(entry)
    }
    if (!enabled) {
      await this.unmount(entry)
      entry.record.enabled = false
      entry.record.loaded_at = null
      return this.describe(entry)
    }
    entry.record.enabled = true
    this.mounted.delete(pluginId)
    return this.load({
      module_id: entry.record.module_id,
      plugin_id: pluginId,
      config: entry.record.config,
      isolation: entry.record.isolation,
      origin: entry.record.origin,
      manifest: entry.record.manifest,
      layer_id: entry.record.layer_id,
      bust_cache: true
    })
  }

  list(filter?: {
    state?: PluginLifecycleState[] | null
    include_disabled?: boolean
  }): PluginDescriptor[] {
    const includeDisabled = filter?.include_disabled ?? true
    return [...this.mounted.values()]
      .map((entry) => this.describe(entry))
      .filter((descriptor) => (includeDisabled ? true : descriptor.enabled))
      .filter((descriptor) =>
        filter?.state && filter.state.length > 0 ? filter.state.includes(descriptor.state) : true
      )
      .sort((left, right) => left.plugin_id.localeCompare(right.plugin_id))
  }

  inspect(pluginId: PluginId): {
    plugin: PluginDescriptor
    config_fields: PluginConfigField[]
    layers: PluginLayerInfo[]
  } {
    const entry = this.requireEntry(pluginId)
    return {
      plugin: this.describe(entry),
      config_fields: describeConfigFields(entry.record.module?.Config),
      layers: this.layerInfos.filter(
        (layer) =>
          layer.layer_id === entry.record.layer_id ||
          layer.row_id === entry.record.plugin_id ||
          layer.plugin_module === entry.record.module_id
      )
    }
  }

  listCapabilities(pluginId?: PluginId | null): PluginCapabilityDescriptor[] {
    return [...this.capabilities.values()]
      .filter((entry) => (pluginId ? entry.plugin_id === pluginId : true))
      .map((entry) => entry.descriptor)
  }

  /** 所有已注册能力（供 NL 编排使用）。 */
  capabilityEntries(): CapabilityEntry[] {
    return [...this.capabilities.values()]
  }

  async invokeCapability(
    pluginId: PluginId,
    capabilityId: string,
    input: JsonObject
  ): Promise<JsonValue> {
    const entry = this.mounted.get(pluginId)
    if (!entry) {
      throw new PluginSystemError('PLUGIN_NOT_FOUND', `Unknown plugin "${pluginId}"`)
    }
    const capability = entry.capabilities.get(capabilityId)
    if (!capability) {
      throw new PluginSystemError(
        'PLUGIN_NOT_FOUND',
        `Plugin "${pluginId}" has no capability "${capabilityId}"`
      )
    }
    if (typeof capability.handler !== 'function') {
      throw new PluginSystemError(
        'PLUGIN_INVOCATION_FAILED',
        `Capability "${capabilityId}" has no handler`
      )
    }

    const startedAt = Date.now()
    try {
      const output = await capability.handler(
        input,
        capabilityContext(pluginId, capabilityId, this.bridge())
      )
      entry.record.metrics.invocations += 1
      entry.record.metrics.total_invocation_ms += Date.now() - startedAt
      return toJsonValue(output)
    } catch (error) {
      entry.record.metrics.failures += 1
      throw new PluginSystemError(
        'PLUGIN_INVOCATION_FAILED',
        error instanceof Error ? error.message : String(error),
        toJsonValue(describeError(error))
      )
    }
  }

  metrics() {
    const states = [...this.mounted.values()].map((entry) => this.stateOf(entry))
    return {
      scheduler: this.scheduler.getMetrics(),
      plugins: {
        total: states.length,
        active: states.filter((state) => state === 'active').length,
        waiting: states.filter((state) => state === 'waiting_dependencies').length,
        failed: states.filter((state) => state === 'failed').length,
        disabled: states.filter((state) => state === 'disabled').length
      },
      concurrency_limit: this.scheduler.limit,
      generated_modules: this.generated.size
    }
  }

  /** 注册运行时生成模块（供 codegen/injector 使用）。 */
  registerGeneratedModule(record: GeneratedModuleRecord): void {
    this.generated.set(record.module_id, record)
  }

  async dispose(): Promise<void> {
    if (this.disposed) {
      return
    }
    this.disposed = true
    this.scheduler.drain()
    for (const entry of [...this.mounted.values()]) {
      await this.unmount(entry)
    }
    this.mounted.clear()
    this.capabilities.clear()
    await this.root.fiber.dispose()
  }

  /* ------------------------------------------------------------------ */
  /* 内部实现                                                            */
  /* ------------------------------------------------------------------ */

  private bridge(): PluginHostBridge {
    return {
      attachCapabilities: () => undefined,
      listCapabilities: (pluginId) => this.listCapabilities(pluginId),
      invoke: (pluginId, capabilityId, input) => this.invokeCapability(pluginId, capabilityId, input),
      log: (level, message, data) => this.writeLog(level, message, data)
    }
  }

  private async importPluginModule(
    moduleId: string,
    baseDir: string,
    bustCache: boolean
  ): Promise<NormalizedPlugin> {
    const specifier = moduleId.startsWith('data:')
      ? moduleId
      : `${pathToFileURL(resolveModuleSpecifier(moduleId, baseDir)).href}${
          bustCache ? `?v=${Date.now()}` : ''
        }`

    const namespace = (await import(specifier)) as Record<string, unknown>
    return normalizePluginModule(namespace)
  }

  private async mount(entry: MountedPlugin, normalized: NormalizedPlugin): Promise<void> {
    const tracker = entry.tracker
    const wrappable = normalized.wrappable_apply
    const pluginValue = wrappable
      ? {
          name: normalized.meta.name ?? entry.record.plugin_id,
          Config: normalized.meta.Config as never,
          inject: normalizeInject(normalized.meta.inject),
          provide: normalized.meta.provide,
          apply: (ctx: Context, config: unknown) => {
            const guarded = createGuardedContext(ctx, tracker)
            const result = wrappable.call(normalized.meta, guarded, config)
            if (typeof result === 'function') {
              return result
            }
            if (result && typeof (result as { then?: unknown }).then === 'function') {
              return result
            }
            return undefined
          }
        }
      : normalized.plugin

    const fiber = this.root.plugin(
      pluginValue as Parameters<Context['plugin']>[0],
      entry.record.config as never
    )
    const outcome = await raceWithTimeout(fiber, this.loadTimeoutMs)
    entry.fiber = fiber

    if (outcome === 'failed') {
      entry.record.diagnostics.push({
        code: 'PLUGIN_APPLY_FAILED',
        severity: 'error',
        message: '插件 apply 抛出异常，fiber 未进入 ACTIVE',
        detail: null
      })
      return
    }

    if (normalized.meta.capabilities && normalized.meta.capabilities.length > 0) {
      this.registerCapabilityDeclarations(entry, normalized.meta.capabilities)
    }
    entry.record.metrics.effect_count = tracker.snapshot().effects
  }

  private async unmount(entry: MountedPlugin): Promise<void> {
    const fiber = entry.fiber
    entry.fiber = null
    if (fiber) {
      try {
        await fiber.dispose()
      } catch (error) {
        entry.record.diagnostics.push({
          code: 'PLUGIN_DISPOSE_FAILED',
          severity: 'warning',
          message: error instanceof Error ? error.message : String(error),
          detail: null
        })
      }
    }
    for (const capabilityId of entry.capabilities.keys()) {
      this.capabilities.delete(capabilityId)
    }
    entry.capabilities.clear()
    entry.record.metrics.effect_count = entry.tracker.snapshot().effects
  }

  private registerCapabilityDeclarations(
    entry: MountedPlugin,
    declarations: PluginCapabilityDeclaration[]
  ): void {
    for (const [index, declaration] of declarations.entries()) {
      const descriptor = describeCapability(entry.record.plugin_id, declaration, index)
      try {
        entry.tracker.addCapability()
      } catch (error) {
        entry.record.diagnostics.push({
          code: 'CAPABILITY_BUDGET_EXCEEDED',
          severity: 'error',
          message: error instanceof Error ? error.message : String(error),
          detail: null
        })
        break
      }
      entry.capabilities.set(descriptor.capability_id, declaration)
      this.capabilities.set(descriptor.capability_id, {
        plugin_id: entry.record.plugin_id,
        declaration,
        descriptor
      })
    }
  }

  private syncDependencyDiagnostics(entry: MountedPlugin): void {
    if (this.stateOf(entry) !== 'waiting_dependencies') {
      return
    }
    for (const dependency of this.dependenciesOf(entry)) {
      if (!dependency.satisfied) {
        entry.record.diagnostics.push({
          code: 'MISSING_DEPENDENCY',
          severity: 'warning',
          message: `插件依赖的服务 "${dependency.service}" 尚未注册，fiber 保持在 PENDING`,
          detail: { service: dependency.service }
        })
      }
    }
  }

  private dependenciesOf(entry: MountedPlugin): Array<{ service: string; satisfied: boolean }> {
    const inject = entry.record.module?.inject
    const names = Array.isArray(inject)
      ? inject
      : inject && typeof inject === 'object'
        ? Object.keys(inject)
        : []
    return names.map((service) => ({ service, satisfied: this.hasService(service) }))
  }

  private hasService(name: string): boolean {
    try {
      return this.root.get(name) !== undefined
    } catch {
      return false
    }
  }

  private stateOf(entry: MountedPlugin): PluginLifecycleState {
    if (!entry.record.enabled) {
      return 'disabled'
    }
    if (entry.record.diagnostics.some((diagnostic) => diagnostic.severity === 'error')) {
      return 'failed'
    }
    const fiber = entry.fiber
    if (!fiber) {
      return 'registered'
    }
    switch (fiber.state) {
      case FIBER_ACTIVE:
        return 'active'
      case FIBER_LOADING:
        return 'loading'
      case FIBER_FAILED:
        return 'failed'
      case FIBER_PENDING:
        return 'waiting_dependencies'
      default:
        return 'unloading'
    }
  }

  private describe(entry: MountedPlugin): PluginDescriptor {
    const record = entry.record
    const totalInvocations = record.metrics.invocations
    return {
      plugin_id: record.plugin_id,
      module_id: record.module_id,
      display_name: record.display_name,
      version: record.version,
      state: this.stateOf(entry),
      enabled: record.enabled,
      origin: record.origin,
      isolation: record.isolation,
      config: record.config,
      dependencies: this.dependenciesOf(entry),
      provides: normalizeProvide(record.module?.provide),
      capabilities: [...entry.capabilities.keys()]
        .map((capabilityId) => this.capabilities.get(capabilityId)?.descriptor)
        .filter((descriptor): descriptor is PluginCapabilityDescriptor => !!descriptor),
      manifest: record.manifest,
      diagnostics: record.diagnostics,
      metrics: {
        load_ms: record.metrics.load_ms,
        last_reload_ms: record.metrics.last_reload_ms,
        reload_count: record.metrics.reload_count,
        invocations: totalInvocations,
        failures: record.metrics.failures,
        effect_count: entry.tracker.snapshot().effects,
        avg_invocation_ms:
          totalInvocations === 0
            ? null
            : Math.round((record.metrics.total_invocation_ms / totalInvocations) * 100) / 100
      },
      loaded_at: record.loaded_at
    }
  }

  private resolveConfig(config: JsonObject, moduleId: string): JsonObject {
    const resolved = resolveJsExpressions(config, { ctx: this.root })
    if (!isPlainObject(resolved)) {
      throw new PluginSystemError(
        'PLUGIN_MANIFEST_INVALID',
        `Plugin "${moduleId}" config must be an object`
      )
    }
    return toJsonObject(resolved)
  }

  private tryReadManifest(moduleId: string, baseDir: string): PluginManifestInfo | null {
    if (moduleId.startsWith('data:')) {
      return null
    }
    try {
      const resolved = resolveModuleSpecifier(moduleId, baseDir)
      const packageDir = findPackageDir(resolved)
      if (!packageDir) {
        return null
      }
      const packageManifest = readPackageManifest(packageDir)
      // 仅当模块就是该包的入口，或该包显式声明了 dsh 清单时，才把祖先 package.json
      // 当作插件清单；避免把工作区/用户目录的 package.json 误判为插件包。
      const ownEntry = resolvePackageEntryLoose(packageDir)
      const isOwnEntry = ownEntry !== null && resolve(ownEntry) === resolve(resolved)
      if (!isOwnEntry && !packageManifest?.dsh) {
        return null
      }
      return readDshManifest(packageDir, this.hostVersion)
    } catch {
      return null
    }
  }

  private requireEntry(pluginId: PluginId): MountedPlugin {
    const entry = this.mounted.get(pluginId)
    if (!entry) {
      throw new PluginSystemError('PLUGIN_NOT_FOUND', `Unknown plugin "${pluginId}"`)
    }
    return entry
  }

  private assertAlive(): void {
    if (this.disposed) {
      throw new PluginSystemError('PLUGIN_LOAD_FAILED', 'Plugin host has been disposed')
    }
  }

  private writeLog(level: LogLevel, message: string, data: unknown): void {
    this.log?.(level, message, data)
  }
}

/* ---------------------------------------------------------------------- */
/* 模块归一化与辅助函数                                                     */
/* ---------------------------------------------------------------------- */

const CLASS_SYNTAX = /^\s*class\s/

/**
 * 归一化 dsh 插件模块，支持：
 * - 命名导出 `apply`（函数插件）；
 * - 默认导出对象（`{ name, apply }`）；
 * - 默认导出类（Service 插件），交给 Cordis 直接构造。
 */
export function normalizePluginModule(namespace: Record<string, unknown>): NormalizedPlugin {
  const defaultExport = namespace.default

  if (typeof defaultExport === 'function' && !('apply' in defaultExport)) {
    const asClass = CLASS_SYNTAX.test(Function.prototype.toString.call(defaultExport))
    if (asClass) {
      return {
        plugin: defaultExport,
        meta: readFunctionMeta(defaultExport as unknown as LoadedPluginModule),
        wrappable_apply: null
      }
    }
    const callable = defaultExport as unknown as (ctx: Context, config: unknown) => unknown
    return {
      plugin: {
        name: readFunctionMeta(callable as unknown as LoadedPluginModule).name,
        inject: readFunctionMeta(callable as unknown as LoadedPluginModule).inject,
        Config: readFunctionMeta(callable as unknown as LoadedPluginModule).Config,
        apply: callable
      },
      meta: readFunctionMeta(callable as unknown as LoadedPluginModule),
      wrappable_apply: callable
    }
  }

  if (isPlainObject(defaultExport) && typeof defaultExport.apply === 'function') {
    const objectPlugin = defaultExport as Record<string, unknown>
    const apply = objectPlugin.apply as (ctx: Context, config: unknown) => unknown
    return {
      plugin: { ...objectPlugin, apply },
      meta: {
        name: typeof objectPlugin.name === 'string' ? objectPlugin.name : undefined,
        Config: objectPlugin.Config,
        inject: objectPlugin.inject as LoadedPluginModule['inject'],
        provide: objectPlugin.provide as LoadedPluginModule['provide'],
        apply,
        capabilities: Array.isArray(objectPlugin.capabilities)
          ? (objectPlugin.capabilities as PluginCapabilityDeclaration[])
          : undefined
      },
      wrappable_apply: apply.bind(objectPlugin)
    }
  }

  if (typeof namespace.apply === 'function') {
    const apply = namespace.apply as (ctx: Context, config: unknown) => unknown
    return {
      plugin: {
        name: typeof namespace.name === 'string' ? namespace.name : undefined,
        inject: namespace.inject,
        Config: namespace.Config,
        provide: namespace.provide,
        apply
      },
      meta: {
        name: typeof namespace.name === 'string' ? namespace.name : undefined,
        inject: namespace.inject as LoadedPluginModule['inject'],
        provide: namespace.provide as LoadedPluginModule['provide'],
        Config: namespace.Config,
        apply,
        capabilities: Array.isArray(namespace.capabilities)
          ? (namespace.capabilities as PluginCapabilityDeclaration[])
          : undefined
      },
      wrappable_apply: apply
    }
  }

  return {
    plugin: undefined,
    meta: {
      name: typeof namespace.name === 'string' ? namespace.name : 'unnamed',
      inject: namespace.inject as LoadedPluginModule['inject'],
      provide: namespace.provide as LoadedPluginModule['provide'],
      Config: namespace.Config
    },
    wrappable_apply: null
  }
}

function readFunctionMeta(fn: LoadedPluginModule): LoadedPluginModule {
  return {
    name: fn.name,
    Config: fn.Config,
    inject: fn.inject,
    provide: fn.provide,
    capabilities: fn.capabilities
  }
}

function normalizeInject(inject: LoadedPluginModule['inject']): string[] {
  if (!inject) {
    return []
  }
  return Array.isArray(inject) ? inject : Object.keys(inject)
}

function normalizeProvide(provide: LoadedPluginModule['provide']): string[] {
  if (!provide) {
    return []
  }
  return Array.isArray(provide) ? provide : [provide]
}

function raceWithTimeout(
  fiber: Fiber & PromiseLike<Fiber>,
  timeoutMs: number
): Promise<'settled' | 'failed' | 'timeout'> {
  return new Promise((resolve) => {
    let done = false
    const finish = (value: 'settled' | 'failed' | 'timeout') => {
      if (done) {
        return
      }
      done = true
      resolve(value)
    }
    const timer = setTimeout(() => finish('timeout'), timeoutMs)
    timer.unref?.()
    void Promise.resolve(fiber as unknown as PromiseLike<unknown>).then(
      () => {
        clearTimeout(timer)
        finish('settled')
      },
      () => {
        clearTimeout(timer)
        finish('failed')
      }
    )
  })
}

/** 从入口文件向上查找最近的 package.json 目录。 */
function findPackageDir(entryPath: string): string | null {
  let current = statSync(entryPath, { throwIfNoEntry: false })?.isDirectory()
    ? entryPath
    : dirname(entryPath)
  for (let depth = 0; depth < 8; depth += 1) {
    if (existsSync(join(current, 'package.json'))) {
      return current
    }
    const parent = dirname(current)
    if (parent === current) {
      return null
    }
    current = parent
  }
  return null
}

function describeConfigFields(schema: unknown): PluginConfigField[] {
  // Schemastery 的 schema 是可调用函数，标准 Schema 则是对象，两者都要接受。
  if (!schema || (typeof schema !== 'object' && typeof schema !== 'function')) {
    return []
  }
  const dict = (schema as { dict?: unknown }).dict
  if (!dict || typeof dict !== 'object') {
    return []
  }
  const fields: PluginConfigField[] = []
  for (const [key, inner] of Object.entries(dict as Record<string, unknown>)) {
    const meta = (inner as { meta?: Record<string, unknown> } | null)?.meta ?? {}
    const defaultValue = readDefault(inner)
    fields.push({
      key,
      type: inferType(meta, defaultValue),
      required: meta.required === true,
      default: toJsonValue(defaultValue),
      description: typeof meta.description === 'string' ? meta.description : null,
      enum_values: readEnumValues(meta)
    })
  }
  return fields
}

function readDefault(schema: unknown): unknown {
  if (typeof schema !== 'function') {
    return null
  }
  try {
    return (schema as (value: unknown) => unknown)(undefined)
  } catch {
    return null
  }
}

function inferType(meta: Record<string, unknown>, defaultValue: unknown): PluginConfigField['type'] {
  const declared = typeof meta.type === 'string' ? meta.type : null
  if (declared === 'string' || declared === 'number' || declared === 'boolean') {
    return declared
  }
  if (Array.isArray(defaultValue)) {
    return 'array'
  }
  if (defaultValue !== null && typeof defaultValue === 'object') {
    return 'object'
  }
  if (typeof defaultValue === 'string') {
    return 'string'
  }
  if (typeof defaultValue === 'number') {
    return 'number'
  }
  if (typeof defaultValue === 'boolean') {
    return 'boolean'
  }
  return 'unknown'
}

function readEnumValues(meta: Record<string, unknown>): string[] | null {
  const dict = meta.dict
  if (Array.isArray(dict)) {
    return dict.filter((value): value is string => typeof value === 'string')
  }
  if (dict && typeof dict === 'object') {
    return Object.keys(dict as Record<string, unknown>)
  }
  return null
}

export function inlineModuleId(code: string): string {
  return `inline:${createHash('sha1').update(code).digest('hex').slice(0, 12)}`
}

export function findPackageDirOfModule(moduleFile: string): string | null {
  return findPackageDir(moduleFile)
}

export function packageEntryIfPresent(packageDir: string): string | null {
  if (!readPackageManifest(packageDir)) {
    return null
  }
  return resolvePackageEntry(packageDir)
}
