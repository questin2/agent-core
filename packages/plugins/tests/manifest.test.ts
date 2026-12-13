import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  applyCompositionLayers,
  isJsExpression,
  parsePatchLayer,
  readDshManifest,
  resolvePackageEntry,
  resolveModuleSpecifier,
  satisfiesDshRange
} from '../src'

const fixtures = resolve(import.meta.dirname, 'fixtures')
const decorationDir = join(fixtures, 'dsh-decoration')
const messageQuotesDir = join(fixtures, 'dsh-message-quotes')

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), 'agent-plugins-'))
}

describe('dsh 包清单解析', () => {
  it('解析官方 decoration 组合包的 dsh 清单', () => {
    const manifest = readDshManifest(decorationDir, '0.3.0')

    expect(manifest.package_name).toBe('@local/my-decoration')
    expect(manifest.version).toBe('1.0.0')
    expect(manifest.entry.endsWith('index.js')).toBe(true)
    expect(manifest.bundle_patch?.endsWith('cordis.patch.yml')).toBe(true)
    expect(manifest.client_platform).toBe('web')
    expect(manifest.client_inject).toContain('@deepseek-ai/dsh-client-ui-conversation')
    expect(manifest.compatible).toBe(true)
  })

  it('解析真实 dsh 宿主插件（message-quotes）的包名', () => {
    const manifest = readDshManifest(messageQuotesDir, '0.3.0')
    expect(manifest.package_name).toBe('@deepseek-ai/dsh-message-quotes')
    expect(manifest.client_platform).toBe('web')
    // 未构建的源码包：入口按清单解析，但文件尚不存在。
    expect(manifest.entry.replace(/\\/g, '/').endsWith('lib/index.js')).toBe(true)
  })

  it('engines.dsh 不满足时标记不兼容', () => {
    const dir = tempDir()
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({ name: 'future-plugin', version: '1.0.0', main: 'index.js', engines: { dsh: '>=99.0.0' } })
    )
    writeFileSync(join(dir, 'index.js'), 'export function apply() {}\n')

    const manifest = readDshManifest(dir, '0.3.0')
    expect(manifest.compatible).toBe(false)
    expect(satisfiesDshRange('^0.2.0 || ^0.3.0', '0.3.0')).toBe(true)
  })

  it('按 exports 条件解析入口，并支持 ESM-only 包', () => {
    const dir = tempDir()
    mkdirSync(join(dir, 'dist'))
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({
        name: 'esm-only-plugin',
        type: 'module',
        exports: { '.': { import: './dist/index.js', default: './dist/index.js' } }
      })
    )
    writeFileSync(join(dir, 'dist', 'index.js'), 'export function apply() {}\n')

    expect(resolvePackageEntry(dir).replace(/\\/g, '/').endsWith('dist/index.js')).toBe(true)
    expect(resolveModuleSpecifier('./dist/index.js', dir).replace(/\\/g, '/').endsWith('index.js')).toBe(true)
  })
})

describe('dsh 组合层（cordis.patch.yml）', () => {
  it('解析 insert 行、disabled 与配置', () => {
    const layer = parsePatchLayer(
      `- insert:
  - id: my-decoration
    name: '@local/my-decoration'
  - id: off
    name: './off.js'
    disabled: true
`,
      join(fixtures, 'dsh-decoration', 'cordis.patch.yml'),
      'layer-test'
    )

    expect(layer.rows).toHaveLength(2)
    expect(layer.rows[0]?.row_id).toBe('my-decoration')
    expect(layer.rows[0]?.module_id).toBe('@local/my-decoration')
    expect(layer.rows[1]?.disabled).toBe(true)
  })

  it('后层按行 id 覆盖，config 整体替换而非深合并', () => {
    const first = parsePatchLayer(
      `- insert:
  - id: target
    name: './target.js'
    config:
      a: 1
      b: 2
`,
      '<layer-1>',
      'layer-1'
    )
    const second = parsePatchLayer(
      `- id: target
  config:
    b: 3
`,
      '<layer-2>',
      'layer-2'
    )

    const rows = applyCompositionLayers([first, second])
    expect(rows).toHaveLength(1)
    expect(rows[0]?.config).toEqual({ b: 3 })
  })

  it('保留 !!js 表达式并在挂载时求值', () => {
    const layer = parsePatchLayer(
      `- insert:
  - id: js-row
    name: './js.js'
    config:
      port: !!js "ctx.port ?? 8080"
`,
      '<layer-js>',
      'layer-js'
    )
    const value = layer.rows[0]?.config.port
    expect(isJsExpression(value)).toBe(true)
  })
})
