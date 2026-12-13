import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { PluginSystem } from '../src'

const fixtures = resolve(import.meta.dirname, 'fixtures')

function parallelPluginSource(index: number): string {
  return `/** 并行加载基线插件 ${index} */
export const name = 'parallel-${index}'
export const capabilities = [{
  name: 'ping',
  summary: '并行插件 ${index} 的健康检查',
  triggers: ['ping-${index}'],
  parameters: [],
  handler: () => ({ index: ${index} })
}]
export function apply(ctx) {
  ctx.effect(() => () => {})
}
`
}

function dataUrl(source: string): string {
  return `data:text/javascript;base64,${Buffer.from(source, 'utf8').toString('base64')}`
}

describe('多插件并行稳定性', () => {
  it('并发加载 12 个隔离插件后全部激活且可全部卸载', async () => {
    const system = await PluginSystem.create({
      workspace_root: fixtures,
      host_version: '0.3.0',
      concurrency: 4
    })

    try {
      const descriptors = await Promise.all(
        Array.from({ length: 12 }, (_, index) =>
          system.load({
            module_id: dataUrl(parallelPluginSource(index)),
            plugin_id: `parallel-${index}`,
            isolation: 'guarded'
          })
        )
      )

      expect(descriptors).toHaveLength(12)
      expect(descriptors.every((descriptor) => descriptor.state === 'active')).toBe(true)
      expect(descriptors.every((descriptor) => descriptor.metrics.effect_count === 1)).toBe(true)

      const metrics = system.metrics()
      expect(metrics.plugins.active).toBe(12)
      expect(metrics.plugins.failed).toBe(0)
      expect(metrics.concurrency_limit).toBe(4)
      expect(metrics.scheduler.completed).toBeGreaterThanOrEqual(12)

      const capabilities = system.capabilities(null).capabilities
      expect(capabilities).toHaveLength(12)
      expect(new Set(capabilities.map((capability) => capability.plugin_id)).size).toBe(12)

      await Promise.all(descriptors.map((descriptor) => system.unload(descriptor.plugin_id)))
      expect(system.list({ include_disabled: true }).plugins).toHaveLength(0)
      expect(system.metrics().plugins.total).toBe(0)
    } finally {
      await system.dispose()
    }
  })

  it('单插件失败不阻断并发批次中的其他插件', async () => {
    const system = await PluginSystem.create({
      workspace_root: fixtures,
      host_version: '0.3.0',
      concurrency: 4
    })

    try {
      const descriptors = await Promise.all([
        system.load({
          module_id: dataUrl(parallelPluginSource(1)),
          plugin_id: 'healthy-1',
          isolation: 'guarded'
        }),
        system.load({
          module_id: dataUrl(`export function apply() { throw new Error('boom') }\n`),
          plugin_id: 'broken-in-batch',
          isolation: 'guarded'
        }),
        system.load({
          module_id: dataUrl(parallelPluginSource(2)),
          plugin_id: 'healthy-2',
          isolation: 'guarded'
        })
      ])

      const states = Object.fromEntries(
        descriptors.map((descriptor) => [descriptor.plugin_id, descriptor.state])
      )
      expect(states['healthy-1']).toBe('active')
      expect(states['broken-in-batch']).toBe('failed')
      expect(states['healthy-2']).toBe('active')
      expect(system.metrics().plugins.failed).toBe(1)
    } finally {
      await system.dispose()
    }
  })
})
