import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { PluginSystem } from '../src'
import { PluginSystemError } from '../src/errors'

const fixtures = resolve(import.meta.dirname, 'fixtures')
const tutorial = join(fixtures, 'tutorial')

async function createSystem(): Promise<PluginSystem> {
  return PluginSystem.create({
    workspace_root: fixtures,
    host_version: '0.3.0'
  })
}

describe('插件生命周期（dsh 兼容宿主）', () => {
  it('按 dsh 形态加载、列出、卸载插件', async () => {
    const system = await createSystem()
    try {
      const descriptor = await system.load({ module_id: join(tutorial, 'greeter.js'), plugin_id: 'greeter' })

      expect(descriptor.state).toBe('active')
      expect(descriptor.display_name).toBe('greeter')
      // 松散模块不应继承祖先目录的 package.json 清单。
      expect(descriptor.manifest).toBeNull()
      expect(descriptor.origin).toBe('local_module')
      expect(descriptor.capabilities.map((capability) => capability.name)).toEqual(['greet', 'count'])
      expect(descriptor.metrics.effect_count).toBeGreaterThan(0)

      const listed = system.list({ include_disabled: true })
      expect(listed.plugins.map((plugin) => plugin.plugin_id)).toContain('greeter')

      await system.unload('greeter')
      expect(system.list({ include_disabled: true }).plugins).toHaveLength(0)
    } finally {
      await system.dispose()
    }
  })

  it('重复加载同一插件返回冲突而不是覆盖', async () => {
    const system = await createSystem()
    try {
      await system.load({ module_id: join(tutorial, 'greeter.js'), plugin_id: 'greeter' })
      await expect(
        system.load({ module_id: join(tutorial, 'greeter.js'), plugin_id: 'greeter' })
      ).rejects.toBeInstanceOf(PluginSystemError)
    } finally {
      await system.dispose()
    }
  })

  it('reload / configure / enable / disable 保持同一 plugin_id', async () => {
    const system = await createSystem()
    try {
      await system.load({ module_id: join(tutorial, 'hello-schemastery.js'), plugin_id: 'hello' })

      const reloaded = await system.reload('hello')
      expect(reloaded.state).toBe('active')
      expect(reloaded.metrics.reload_count).toBe(1)
      expect(reloaded.metrics.last_reload_ms).not.toBeNull()

      const configured = await system.configure('hello', { greeting: 'Hi' })
      expect(configured.config.greeting).toBe('Hi')

      const disabled = await system.enable('hello', false)
      expect(disabled.state).toBe('disabled')
      expect(disabled.enabled).toBe(false)

      const enabled = await system.enable('hello', true)
      expect(enabled.state).toBe('active')
    } finally {
      await system.dispose()
    }
  })

  it('Config schema 由宿主校验并补齐默认值', async () => {
    const system = await createSystem()
    try {
      const descriptor = await system.load({
        module_id: join(tutorial, 'hello-schemastery.js'),
        plugin_id: 'hello'
      })
      expect(descriptor.state).toBe('active')

      const inspection = system.inspect('hello')
      const fields = inspection.config_fields
      expect(fields.map((field) => field.key).sort()).toEqual(['greeting', 'maxRetries', 'verbose'])
      const greeting = fields.find((field) => field.key === 'greeting')
      expect(greeting?.type).toBe('string')
      expect(greeting?.default).toBe('Hello')
    } finally {
      await system.dispose()
    }
  })

  it('apply 抛错时插件标记 failed 且不影响其他插件', async () => {
    const system = await createSystem()
    try {
      const broken = await system.load({ module_id: join(tutorial, 'broken.js'), plugin_id: 'broken' })
      expect(broken.state).toBe('failed')
      expect(broken.diagnostics.some((diagnostic) => diagnostic.code === 'PLUGIN_APPLY_FAILED')).toBe(true)

      const healthy = await system.load({ module_id: join(tutorial, 'greeter.js'), plugin_id: 'greeter' })
      expect(healthy.state).toBe('active')
    } finally {
      await system.dispose()
    }
  })

  it('inject 服务缺失时停在 waiting_dependencies，服务就绪后自动激活', async () => {
    const system = await createSystem()
    try {
      const dependent = await system.load({
        module_id: join(tutorial, 'dependent.js'),
        plugin_id: 'dependent'
      })
      expect(dependent.state).toBe('waiting_dependencies')
      expect(dependent.dependencies).toEqual([{ service: 'lateService', satisfied: false }])
      expect(dependent.diagnostics.some((diagnostic) => diagnostic.code === 'MISSING_DEPENDENCY')).toBe(true)

      await system.injector.injectCode(
        `export const name = 'provider'
export function apply(ctx) {
  ctx.provide('lateService', { ping: () => 'pong' })
}
`,
        { plugin_id: 'provider' }
      )

      await new Promise((resolveTick) => setTimeout(resolveTick, 20))
      const activated = system.list({ include_disabled: true }).plugins.find((plugin) => plugin.plugin_id === 'dependent')
      expect(activated?.state).toBe('active')
      expect(activated?.dependencies[0]?.satisfied).toBe(true)
    } finally {
      await system.dispose()
    }
  })
})
