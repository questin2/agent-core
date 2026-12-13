import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MockCodegenProvider, validateModuleCode } from '../src/capabilities/codegen'
import { PluginSystem } from '../src'
import { PluginSystemError } from '../src/errors'

const fixtures = resolve(import.meta.dirname, 'fixtures')

async function createSystem(): Promise<PluginSystem> {
  return PluginSystem.create({ workspace_root: fixtures, host_version: '0.3.0' })
}

describe('codex 能力层：代码生成与运行时注入', () => {
  it('Mock 生成器产出通过静态校验的 dsh 插件模块', async () => {
    const codegen = new MockCodegenProvider()
    const result = await codegen.generate({
      prompt: '统计订单数量并返回汇总',
      kind: 'capability',
      plugin_id: null,
      inject: []
    })

    expect(result.generated_by).toBe('mock')
    expect(result.validation.syntax_ok).toBe(true)
    expect(result.code).toContain('export function apply')
    expect(result.code).toContain('export const capabilities')
  })

  it('静态校验拒绝缺少 apply 的模块', () => {
    const validation = validateModuleCode('export const name = "x"\n')
    expect(validation.syntax_ok).toBe(false)
    expect(validation.issues.length).toBeGreaterThan(0)
  })

  it('生成并注入的插件与普通插件享有同一生命周期', async () => {
    const system = await createSystem()
    try {
      const result = await system.injector.injectFromPrompt(
        {
          prompt: '统计订单数量',
          kind: 'capability',
          plugin_id: null,
          inject: []
        },
        { plugin_id: 'generated-stats' }
      )

      expect(result.plugin.state).toBe('active')
      expect(result.plugin.origin).toBe('inline_generated')
      expect(result.plugin.capabilities.some((capability) => capability.name === 'run')).toBe(true)
      expect(system.metrics().generated_modules).toBe(1)

      await system.unload('generated-stats')
      expect(system.list({ include_disabled: true }).plugins).toHaveLength(0)
    } finally {
      await system.dispose()
    }
  })

  it('非法源码在注入前被拒绝', async () => {
    const system = await createSystem()
    try {
      await expect(
        system.injector.injectCode('export const name = "broken"\n', { plugin_id: 'broken-gen' })
      ).rejects.toBeInstanceOf(PluginSystemError)
      expect(system.list({ include_disabled: true }).plugins).toHaveLength(0)
    } finally {
      await system.dispose()
    }
  })

  it('hotSwap 用新代码替换同一 plugin_id 的能力', async () => {
    const system = await createSystem()
    try {
      await system.injector.injectCode(
        `export const name = 'swap'
export const capabilities = [{ name: 'v1', summary: 'v1', handler: () => ({ v: 1 }) }]
export function apply() {}
`,
        { plugin_id: 'swap' }
      )
      expect(system.capabilities('swap').capabilities.map((capability) => capability.name)).toEqual(['v1'])

      const swapped = await system.injector.hotSwap(
        'swap',
        `export const name = 'swap'
export const capabilities = [{ name: 'v2', summary: 'v2', handler: () => ({ v: 2 }) }]
export function apply() {}
`
      )
      expect(swapped.state).toBe('active')
      expect(system.capabilities('swap').capabilities.map((capability) => capability.name)).toEqual(['v2'])
    } finally {
      await system.dispose()
    }
  })

  it('isolation=guarded 时受控上下文不改变插件行为', async () => {
    const system = await createSystem()
    try {
      const descriptor = await system.injector.injectCode(
        `export const name = 'guarded-demo'
export function apply(ctx) {
  ctx.effect(() => () => {})
  ctx.provide('guardedService', { ok: true })
}
`,
        { plugin_id: 'guarded-demo', isolation: 'guarded' }
      )
      expect(descriptor.state).toBe('active')
      expect(descriptor.metrics.effect_count).toBeGreaterThan(0)
    } finally {
      await system.dispose()
    }
  })
})
