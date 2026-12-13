import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, extname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import semver from 'semver'
import { z } from 'zod'
import type { PluginManifestInfo } from '@agent-demo/protocol'
import { PluginSystemError } from '../errors'

const dshFieldSchema = z
  .object({
    bundle: z
      .object({
        patch: z.union([z.string(), z.array(z.string())]).optional()
      })
      .optional(),
    profile: z
      .object({
        bundles: z.array(z.string()).optional()
      })
      .optional(),
    client: z
      .object({
        platform: z.string().optional(),
        inject: z.array(z.string()).optional(),
        immediately: z.boolean().optional()
      })
      .optional()
  })
  .optional()

const packageManifestSchema = z.looseObject({
  name: z.string().optional(),
  version: z.string().optional(),
  description: z.string().optional(),
  main: z.string().optional(),
  module: z.string().optional(),
  type: z.string().optional(),
  exports: z.unknown().optional(),
  engines: z
    .looseObject({
      dsh: z.string().optional(),
      node: z.string().optional()
    })
    .optional(),
  dsh: dshFieldSchema
})

export type DshPackageManifest = z.infer<typeof packageManifestSchema>

const ENTRY_EXTENSIONS = ['', '.js', '.mjs', '.cjs', '.ts', '.mts', '.cts']

/** 解析 `exports` 中的条件对象：按 default → import → node → require 的优先级取值。 */
function pickExportTarget(value: unknown): string | null {
  if (typeof value === 'string') {
    return value
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const picked = pickExportTarget(item)
      if (picked) {
        return picked
      }
    }
    return null
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    for (const key of ['default', 'import', 'node', 'require']) {
      const picked = pickExportTarget(record[key])
      if (picked) {
        return picked
      }
    }
  }
  return null
}

/** 读取包目录中的 package.json；不存在时返回 null。 */
export function readPackageManifest(packageDir: string): DshPackageManifest | null {
  const manifestPath = join(packageDir, 'package.json')
  if (!existsSync(manifestPath)) {
    return null
  }
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(manifestPath, 'utf8'))
  } catch {
    return null
  }
  const parsed = packageManifestSchema.safeParse(raw)
  return parsed.success ? parsed.data : null
}

/** 从 `exports` 中取出子路径（默认 `.`）对应的入口相对路径。 */
export function resolveExportTarget(
  manifest: DshPackageManifest,
  subpath = '.'
): string | null {
  const exportsField = manifest.exports
  if (typeof exportsField === 'string' && subpath === '.') {
    return exportsField
  }
  if (exportsField && typeof exportsField === 'object' && !Array.isArray(exportsField)) {
    const record = exportsField as Record<string, unknown>
    const hasSubpaths = Object.keys(record).some((key) => key.startsWith('.'))
    if (!hasSubpaths && subpath === '.') {
      return pickExportTarget(record)
    }
    return pickExportTarget(record[subpath])
  }
  return null
}

function firstExisting(basePath: string): string | null {
  for (const extension of ENTRY_EXTENSIONS) {
    const candidate = `${basePath}${extension}`
    if (existsSync(candidate)) {
      return candidate
    }
  }
  return null
}

/**
 * 解析包入口文件路径（不校验存在性）：
 * 声明了 exports/main 时按声明返回，即使产物尚未构建；否则回退 `index.*`。
 */
export function resolvePackageEntryLoose(packageDir: string, subpath = '.'): string | null {
  const manifest = readPackageManifest(packageDir)
  if (!manifest) {
    return null
  }

  const fromExports = resolveExportTarget(manifest, subpath)
  const declared = [fromExports, subpath === '.' ? manifest.module : null, subpath === '.' ? manifest.main : null]
    .filter((value): value is string => typeof value === 'string' && value.length > 0)
    .map((value) => resolve(packageDir, value))

  for (const candidate of declared) {
    const found = firstExisting(candidate)
    if (found) {
      return found
    }
  }
  if (declared.length > 0) {
    return declared[0] ?? null
  }

  return firstExisting(join(packageDir, 'index'))
}

/** 解析包入口文件；文件不存在或无法解析时抛出 PLUGIN_MANIFEST_INVALID。 */
export function resolvePackageEntry(packageDir: string, subpath = '.'): string {
  const found = resolvePackageEntryLoose(packageDir, subpath)
  if (found && existsSync(found)) {
    return found
  }
  throw new PluginSystemError(
    'PLUGIN_MANIFEST_INVALID',
    `Cannot resolve entry "${subpath}" of package at ${packageDir}`
  )
}

/** 解析 dsh 包清单（`dsh` 字段 + `engines.dsh`）。 */
export function readDshManifest(packageDir: string, hostVersion: string): PluginManifestInfo {
  const manifest = readPackageManifest(packageDir)
  if (!manifest) {
    throw new PluginSystemError(
      'PLUGIN_MANIFEST_INVALID',
      `No readable package.json in ${packageDir}`
    )
  }

  const entry =
    resolvePackageEntryLoose(packageDir) ?? resolve(packageDir, manifest.main ?? 'index.js')
  const patchField = manifest.dsh?.bundle?.patch ?? null
  const bundlePatch = Array.isArray(patchField) ? patchField[0] ?? null : patchField
  const enginesDsh = manifest.engines?.dsh ?? null
  const compatible = enginesDsh ? satisfiesDshRange(enginesDsh, hostVersion) : true

  return {
    package_name: manifest.name ?? null,
    version: manifest.version ?? null,
    description: manifest.description ?? null,
    entry,
    bundle_patch: bundlePatch ? resolve(packageDir, bundlePatch) : null,
    profile_bundles: manifest.dsh?.profile?.bundles ?? [],
    client_platform: manifest.dsh?.client?.platform ?? null,
    client_inject: manifest.dsh?.client?.inject ?? [],
    engines_dsh: enginesDsh,
    compatible
  }
}

/** `engines.dsh` 的 SemVer 兼容性判断；非法范围视为不兼容。 */
export function satisfiesDshRange(range: string, version: string): boolean {
  try {
    return semver.satisfies(version, range, { includePrerelease: true, loose: true })
  } catch {
    return false
  }
}

/**
 * 解析模块说明符：
 * 1. 绝对路径 / `file://` / 相对路径 → 文件路径；
 * 2. 包名 → 以 baseDir 为基准做 Node 解析；
 * 3. 解析失败抛 PLUGIN_LOAD_FAILED。
 */
export function resolveModuleSpecifier(moduleId: string, baseDir: string): string {
  if (isAbsolute(moduleId)) {
    return firstExisting(moduleId) ?? moduleId
  }
  if (moduleId.startsWith('file://')) {
    const filePath = fileURLToPath(moduleId)
    return firstExisting(filePath) ?? filePath
  }
  if (moduleId.startsWith('.')) {
    const candidate = resolve(baseDir, moduleId)
    return firstExisting(candidate) ?? candidate
  }

  try {
    const require = createRequire(pathToFileURL(join(baseDir, '__resolver__.cjs')).href)
    return require.resolve(moduleId)
  } catch {
    // ESM-only 包在 require 条件下会失败，回退到 import 条件解析。
  }

  try {
    return fileURLToPath(import.meta.resolve(moduleId, pathToFileURL(join(baseDir, '__resolver__.mjs')).href))
  } catch (error) {
    throw new PluginSystemError(
      'PLUGIN_LOAD_FAILED',
      `Cannot resolve plugin module "${moduleId}" from ${baseDir}`,
      error
    )
  }
}

/** 插件身份：优先显式 plugin_id，否则由模块说明符推导稳定 ID。 */
export function derivePluginId(moduleId: string, explicit?: string | null): string {
  if (explicit && explicit.trim().length > 0) {
    return explicit
  }
  if (moduleId.startsWith('@')) {
    return moduleId
  }
  const base = isAbsolute(moduleId) ? basenameWithoutExtension(moduleId) : moduleId
  return base
    .replace(/\\/g, '/')
    .replace(/\/index$/, '')
    .replace(/[^a-zA-Z0-9._@/-]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

export function basenameWithoutExtension(filePath: string): string {
  const name = filePath.replace(/\\/g, '/').split('/').pop() ?? filePath
  const extension = extname(name)
  return extension ? name.slice(0, -extension.length) : name
}

/** 判断目录是否是一个可加载的 dsh 包（含 dsh 字段或 package.json）。 */
export function isDshPackageDir(packageDir: string): boolean {
  const manifest = readPackageManifest(join(packageDir))
  return manifest !== null
}

/** 包目录的显示名：dsh 包名，或目录名。 */
export function displayNameOf(packageDir: string): string {
  const manifest = readPackageManifest(packageDir)
  return manifest?.name ?? basenameWithoutExtension(packageDir)
}

export function packageParentDir(packageDir: string): string {
  return dirname(packageDir)
}
