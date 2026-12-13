import { cpSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { PluginSystem } from '../src'

const fixtures = resolve(import.meta.dirname, 'fixtures')

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), 'agent-plugins-compat-'))
}

/** 模拟 dsh profile 安装：包目录 + node_modules 链接，使包名可被 Node 解析。 */
function installBundle(fixtureName: string, packageName: string): string {
  const dir = tempDir()
  cpSync(join(fixtures, fixtureName), dir, { recursive: true })
  const linkParent = join(dir, 'node_modules', ...packageName.split('/'))
  mkdirSync(join(linkParent, '..'), { recursive: true })
  symlinkSync(dir, linkParent, 'junction')
  return dir
}

async function createSystem(): Promise<PluginSystem> {
  return PluginSystem.create({ workspace_root: fixtures, host_version: '0.3.0' })
}

describe('真实 dsh 插件兼容性', () => {
  it('按 dsh.bundle.patch 安装并运行官方组合包模板', async () => {
    const system = await createSystem()
    const packageDir = installBundle('dsh-decoration', '@local/my-decoration')
    try {
      const descriptors = await system.host.loadPackage(packageDir)
      expect(descriptors).toHaveLength(1)

      const decoration = descriptors[0]!
      expect(decoration.plugin_id).toBe('my-decoration')
      expect(decoration.origin).toBe('dsh_patch_row')
      expect(decoration.state).toBe('active')
      expect(decoration.module_id).toBe('@local/my-decoration')
      // 通过 node_modules 解析到已安装的包，能读到完整 dsh 清单。
      expect(decoration.manifest?.package_name).toBe('@local/my-decoration')
      expect(decoration.manifest?.bundle_patch?.endsWith('cordis.patch.yml')).toBe(true)

      const inspection = system.inspect('my-decoration')
      expect(inspection.layers.length).toBeGreaterThan(0)
    } finally {
      await system.dispose()
    }
  })

  it('组合行引用未安装的包时给出可诊断的失败，而不是崩溃', async () => {
    const system = await createSystem()
    const packageDir = installBundle('dsh-mcp-bundle', '@local/demo-mcp')
    try {
      const descriptors = await system.host.loadPackage(packageDir)
      expect(descriptors).toHaveLength(1)
      const row = descriptors[0]!
      expect(row.plugin_id).toBe('demo-mcp')
      expect(row.state).toBe('failed')
      expect(row.diagnostics.some((diagnostic) => diagnostic.code === 'PLUGIN_LOAD_FAILED')).toBe(true)
    } finally {
      await system.dispose()
    }
  })

  it('engines.dsh 不满足时拒绝激活', async () => {
    const system = await createSystem()
    const dir = tempDir()
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({
        name: 'future-plugin',
        version: '1.0.0',
        main: 'index.js',
        engines: { dsh: '>=99.0.0' }
      })
    )
    writeFileSync(join(dir, 'index.js'), 'export function apply() {}\n')
    try {
      const descriptor = await system.load({ module_id: join(dir, 'index.js') })
      expect(descriptor.state).toBe('failed')
      expect(descriptor.diagnostics.some((diagnostic) => diagnostic.code === 'ENGINES_DSH_MISMATCH')).toBe(true)
      expect(descriptor.manifest?.compatible).toBe(false)
    } finally {
      await system.dispose()
    }
  })

  it('加载真实 dsh 宿主插件的 TS 源码模块', async () => {
    const system = await createSystem()
    try {
      const descriptor = await system.load({
        module_id: join(fixtures, 'dsh-message-quotes', 'index.ts'),
        plugin_id: 'message-quotes'
      })
      expect(descriptor.state).toBe('active')
    } finally {
      await system.dispose()
    }
  })
})
