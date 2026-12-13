import { readFileSync } from 'node:fs'
import { isAbsolute, resolve } from 'node:path'
import { parseDocument } from 'yaml'
import type { JsonObject, JsonValue } from '@agent-demo/protocol'
import type { PluginCompositionLayer, PluginCompositionRow } from '../types'

/** `!!js` 表达式在解析阶段保留为标记，挂载时再求值。 */
const JS_EXPRESSION_KEY = '__cordis_js_expression__'

const layerDiagnostics = new Map<string, string[]>()

export interface JsExpression {
  [JS_EXPRESSION_KEY]: string
}

export function isJsExpression(value: unknown): value is JsExpression {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as Record<string, unknown>)[JS_EXPRESSION_KEY] === 'string'
  )
}

const jsTag = {
  // YAML 的 `!!js` 展开为 tag:yaml.org,2002:js，customTags 必须使用完整 tag。
  tag: 'tag:yaml.org,2002:js',
  resolve(value: string): JsExpression {
    return { [JS_EXPRESSION_KEY]: value }
  }
}

interface RawRow {
  id?: unknown
  name?: unknown
  config?: unknown
  disabled?: unknown
  inject?: unknown
}

function asRows(item: unknown): RawRow[] {
  if (!item || typeof item !== 'object') {
    return []
  }
  const record = item as Record<string, unknown>
  if (Array.isArray(record.insert)) {
    return record.insert.filter((row): row is RawRow => !!row && typeof row === 'object')
  }
  if (typeof record.id === 'string') {
    return [record as RawRow]
  }
  return []
}

function toJsonValue(value: unknown): JsonValue {
  if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value
  }
  if (Array.isArray(value)) {
    return value.map((item) => toJsonValue(item))
  }
  if (typeof value === 'object') {
    const output: Record<string, JsonValue> = {}
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      output[key] = toJsonValue(item)
    }
    return output
  }
  return null
}

function toConfig(value: unknown, diagnostics: string[], rowId: string): JsonObject {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {}
  }
  if (isJsExpression(value)) {
    diagnostics.push(`row "${rowId}" 的 config 整体是 !!js 表达式，将在挂载时求值。`)
    return { [JS_EXPRESSION_KEY]: (value as JsExpression)[JS_EXPRESSION_KEY] }
  }
  return toJsonValue(value) as JsonObject
}

/**
 * 解析一层 `cordis.yml` / `cordis.patch.yml`。
 *
 * 支持 dsh 组合层的两种条目：
 * - `- insert: [{ id, name, config, disabled, inject }]`；
 * - `- id, config?, disabled?, inject?`（覆盖已有行）。
 *
 * 模块路径相对该 patch 文件解析（与 dsh launcher 一致）。
 */
export function parsePatchLayer(
  yamlText: string,
  sourcePath: string,
  layerId: string
): PluginCompositionLayer {
  const diagnostics: string[] = []
  const document = parseDocument(yamlText, {
    customTags: [jsTag],
    prettyErrors: false
  })
  const baseDir = sourcePath.startsWith('<') ? process.cwd() : resolve(sourcePath, '..')

  if (document.errors.length > 0) {
    throw new Error(
      `Invalid patch YAML at ${sourcePath}: ${document.errors.map((error) => error.message).join('; ')}`
    )
  }

  const parsed = document.toJS() as unknown
  const items = Array.isArray(parsed) ? parsed : []
  const rows: PluginCompositionRow[] = []

  for (const item of items) {
    for (const raw of asRows(item)) {
      const rowId = typeof raw.id === 'string' ? raw.id : null
      if (!rowId) {
        diagnostics.push(`忽略缺少 id 的组合行（来自 ${sourcePath}）。`)
        continue
      }
      const moduleId = typeof raw.name === 'string' ? raw.name : ''
      if (!moduleId) {
        diagnostics.push(`组合行 "${rowId}" 未声明 name，按覆盖行处理。`)
      }
      const disabled =
        raw.disabled === true || (isJsExpression(raw.disabled) && raw.disabled[JS_EXPRESSION_KEY] === 'true')
      const inject = Array.isArray(raw.inject)
        ? raw.inject.filter((value): value is string => typeof value === 'string')
        : []

      rows.push({
        row_id: rowId,
        module_id: moduleId
          ? isAbsolute(moduleId) || moduleId.startsWith('.')
            ? resolve(baseDir, moduleId)
            : moduleId
          : '',
        config: toConfig(raw.config, diagnostics, rowId),
        has_config: raw.config !== undefined,
        disabled,
        inject,
        layer_id: layerId,
        source: sourcePath
      })
    }
  }

  if (diagnostics.length > 0) {
    for (const message of diagnostics) {
      // 解析诊断由调用方汇总到插件诊断，这里只保留在层内。
      layerDiagnostics.set(layerId, [...(layerDiagnostics.get(layerId) ?? []), message])
    }
  }

  return { layer_id: layerId, source: sourcePath, rows }
}

export function takeLayerDiagnostics(layerId: string): string[] {
  const messages = layerDiagnostics.get(layerId) ?? []
  layerDiagnostics.delete(layerId)
  return messages
}

/** 从文件读取并解析一层 patch。 */
export function loadPatchLayer(filePath: string, layerId: string): PluginCompositionLayer {
  return parsePatchLayer(readFileSync(filePath, 'utf8'), filePath, layerId)
}

/**
 * 按层顺序组合 patch：后层按行 id 覆盖前层，`config` 整体替换而不是深合并。
 */
export function applyCompositionLayers(layers: PluginCompositionLayer[]): PluginCompositionRow[] {
  const byId = new Map<string, PluginCompositionRow>()
  for (const layer of layers) {
    for (const row of layer.rows) {
      const existing = byId.get(row.row_id)
      if (existing) {
        byId.set(row.row_id, {
          ...existing,
          module_id: row.module_id || existing.module_id,
          config: row.has_config ? row.config : existing.config,
          has_config: row.has_config || existing.has_config,
          disabled: row.disabled,
          inject: row.inject.length > 0 ? row.inject : existing.inject,
          layer_id: row.layer_id,
          source: row.source
        })
      } else {
        byId.set(row.row_id, row)
      }
    }
  }
  return [...byId.values()]
}

/**
 * 求值 `!!js` 表达式。与 dsh loader 相同，表达式作用域内提供 `ctx`。
 * 仅用于组合层中的显式 `!!js` 值。
 */
export function resolveJsExpressions(value: JsonValue, scope: { ctx: unknown }): JsonValue {
  if (isJsExpression(value)) {
    const expression = (value as JsExpression)[JS_EXPRESSION_KEY]
    try {
      const evaluator = new Function('ctx', `"use strict"; return (${expression})`)
      const result = evaluator(scope.ctx)
      return (result ?? null) as JsonValue
    } catch {
      return null
    }
  }
  if (Array.isArray(value)) {
    return value.map((item) => resolveJsExpressions(item, scope))
  }
  if (value && typeof value === 'object') {
    const output: Record<string, JsonValue> = {}
    for (const [key, item] of Object.entries(value)) {
      output[key] = resolveJsExpressions(item, scope)
    }
    return output
  }
  return value
}
