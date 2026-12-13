import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { PluginDescriptor, PluginInvocationResult } from '@agent-demo/protocol'
import { TestCore } from '../helpers/test-core'

const PLUGIN_SOURCE = `/** dsh 形态插件：name + capabilities + apply。 */
export const name = 'rpc-greeter'

export const capabilities = [
  {
    name: 'greet',
    summary: '按名字生成问候语',
    triggers: ['问候', 'greet'],
    parameters: [{ name: 'name', type: 'string', required: true }],
    handler(input) {
      return { greeting: 'Hello, ' + input.name }
    }
  }
]

export function apply(ctx) {
  ctx.effect(() => () => {})
}
`

describe('Plugin JSON-RPC integration', () => {
  it('loads a dsh-style plugin, exposes capabilities, invokes it and unloads it', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'agent-core-plugin-'))
    const token = randomBytes(32).toString('hex')
    let core: TestCore | null = null

    try {
      core = await TestCore.start({ dataDir, token })
      await core.waitFor((method) => method === 'core.ready')
      await core.authenticate()

      const modulePath = join(core.workspaceRoot, 'rpc-greeter.js')
      writeFileSync(modulePath, PLUGIN_SOURCE, 'utf8')

      const changed = core.waitFor(
        (method, params) =>
          method === 'plugin.changed' &&
          (params as { plugin_id?: string }).plugin_id === 'rpc-greeter'
      )

      const loaded = (await core.connection.sendRequest('plugin.load', {
        module_id: modulePath,
        plugin_id: 'rpc-greeter',
        config: null,
        isolation: 'in_process'
      })) as PluginDescriptor

      expect(loaded.state).toBe('active')
      expect(loaded.capabilities.map((capability) => capability.name)).toEqual(['greet'])
      await changed

      const list = (await core.connection.sendRequest('plugin.list', {
        state: null,
        include_disabled: true
      })) as { plugins: PluginDescriptor[] }
      expect(list.plugins.some((plugin) => plugin.plugin_id === 'rpc-greeter')).toBe(true)

      const capabilities = (await core.connection.sendRequest(
        'plugin.capabilities.list',
        { plugin_id: 'rpc-greeter' }
      )) as { capabilities: Array<{ capability_id: string }> }
      expect(capabilities.capabilities).toHaveLength(1)

      const invocation = (await core.connection.sendRequest('plugin.invoke', {
        text: '问候 name=张三',
        plugin_id: 'rpc-greeter',
        parameters: null,
        execute: true
      })) as PluginInvocationResult
      expect(invocation.error).toBeNull()
      expect(invocation.executed_steps[0]?.status).toBe('completed')
      expect((invocation.executed_steps[0]?.output as { greeting?: string }).greeting).toContain('张三')

      const orchestration = (await core.connection.sendRequest('plugin.orchestrate', {
        text: '问候 name=李四',
        max_steps: 3,
        execute: false
      })) as PluginInvocationResult
      expect(orchestration.plan.length).toBe(1)
      expect(orchestration.executed_steps).toHaveLength(0)

      const codegen = (await core.connection.sendRequest('plugin.codegen', {
        prompt: '统计订单',
        kind: 'capability',
        plugin_id: null,
        inject: []
      })) as { validation: { syntax_ok: boolean } }
      expect(codegen.validation.syntax_ok).toBe(true)

      const metrics = (await core.connection.sendRequest('plugin.metrics', {})) as {
        plugins: { active: number }
        scheduler: { completed: number }
        concurrency_limit: number
      }
      expect(metrics.plugins.active).toBe(1)
      expect(metrics.scheduler.completed).toBeGreaterThanOrEqual(1)
      expect(metrics.concurrency_limit).toBeGreaterThan(0)

      const unloaded = (await core.connection.sendRequest('plugin.unload', {
        plugin_id: 'rpc-greeter'
      })) as { unloaded: boolean }
      expect(unloaded.unloaded).toBe(true)

      await expect(
        core.connection.sendRequest('plugin.inspect', { plugin_id: 'rpc-greeter' })
      ).rejects.toMatchObject({ code: 3001 })
    } finally {
      if (core) {
        await core.stop()
        core.cleanup()
      }
      rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
    }
  })

  it('loads a dsh bundle through plugin.loadBundle', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'agent-core-bundle-'))
    const token = randomBytes(32).toString('hex')
    let core: TestCore | null = null

    try {
      core = await TestCore.start({ dataDir, token })
      await core.waitFor((method) => method === 'core.ready')
      await core.authenticate()

      const bundleDir = join(core.workspaceRoot, 'rpc-bundle')
      mkdirSync(bundleDir, { recursive: true })
      writeFileSync(
        join(bundleDir, 'package.json'),
        JSON.stringify({
          name: '@local/rpc-bundle',
          version: '1.0.0',
          type: 'module',
          main: 'index.js',
          dsh: { bundle: { patch: './cordis.patch.yml' }, client: { platform: 'web', inject: [] } }
        }),
        'utf8'
      )
      writeFileSync(
        join(bundleDir, 'index.js'),
        "export const name = 'rpc-bundle-row'\nexport function apply(ctx) { ctx.effect(() => () => {}) }\n",
        'utf8'
      )
      writeFileSync(
        join(bundleDir, 'cordis.patch.yml'),
        '- insert:\n    - id: rpc-bundle-row\n      name: ./index.js\n',
        'utf8'
      )

      const result = (await core.connection.sendRequest('plugin.loadBundle', {
        package_dir: bundleDir,
        layer_id: null
      })) as { plugins: PluginDescriptor[] }

      expect(result.plugins).toHaveLength(1)
      expect(result.plugins[0]?.plugin_id).toBe('rpc-bundle-row')
      expect(result.plugins[0]?.origin).toBe('dsh_patch_row')
      expect(result.plugins[0]?.state).toBe('active')

      await core.connection.sendRequest('plugin.unload', { plugin_id: 'rpc-bundle-row' })
    } finally {
      if (core) {
        await core.stop()
        core.cleanup()
      }
      rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
    }
  })
})
