import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { PROTOCOL_VERSION } from '@agent-demo/protocol'
import { ROUTE_MANIFEST } from '../src/routes/manifest'
import type { RouteErrorDoc, RouteMeta } from '../src/routes/types'

const OUTPUT_PATH = fileURLToPath(
  new URL('../../../docs/RPC_API.md', import.meta.url)
)

const GROUP_ORDER = [
  'Auth',
  'Runtime',
  'Task',
  'Workspace',
  'Step',
  'Permission',
  'Artifact',
  'Model',
  'Plugin'
]

interface RouteEntry {
  method: string
  meta: RouteMeta
}

function anchorFor(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '')
}

function json(value: unknown): string {
  return JSON.stringify(value, null, 2)
}

function schemaFor(meta: RouteMeta): string {
  try {
    return json(z.toJSONSchema(meta.params, { io: 'input' }))
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return json({
      note: '该参数 Schema 无法自动转换为 JSON Schema',
      error: message
    })
  }
}

function errorTable(errors: RouteErrorDoc[]): string {
  if (errors.length === 0) {
    return '无额外业务错误码。'
  }
  const lines = [
    '| Code | Name | Description |',
    '|---:|---|---|',
    ...errors.map(
      (error) => `| ${error.code} | \`${error.name}\` | ${error.description} |`
    )
  ]
  return lines.join('\n')
}

function collectErrors(routes: RouteEntry[]): RouteErrorDoc[] {
  const byName = new Map<string, RouteErrorDoc>()
  for (const { meta } of routes) {
    for (const error of meta.errors) {
      byName.set(error.name, error)
    }
  }
  return [...byName.values()].sort(
    (left, right) => left.code - right.code || left.name.localeCompare(right.name)
  )
}

function renderRoute(entry: RouteEntry): string {
  const { method, meta } = entry
  const lines: string[] = []
  lines.push(`### \`${method}\``)
  lines.push('')
  lines.push(`**${meta.summary}**`)
  lines.push('')
  lines.push(`- 认证：${meta.auth ? '需要 `auth.authenticate` 会话' : '公开方法'}`)
  lines.push(`- 结果类型：\`${meta.result.type}\``)
  lines.push('')
  lines.push(meta.description)
  lines.push('')
  lines.push('#### 请求参数')
  lines.push('')
  lines.push('```json')
  lines.push(schemaFor(meta))
  lines.push('```')
  lines.push('')
  lines.push('#### 响应')
  lines.push('')
  lines.push(meta.result.description)
  lines.push('')
  lines.push('```json')
  lines.push(json(meta.result.example))
  lines.push('```')
  lines.push('')
  lines.push('#### 错误码')
  lines.push('')
  lines.push(errorTable(meta.errors))
  lines.push('')
  return lines.join('\n')
}

function main(): void {
  const entries = (
    Object.entries(ROUTE_MANIFEST) as Array<[string, RouteMeta]>
  ).map(([method, meta]) => ({ method, meta }))

  const groups = new Map<string, RouteEntry[]>()
  for (const entry of entries) {
    const list = groups.get(entry.meta.group) ?? []
    list.push(entry)
    groups.set(entry.meta.group, list)
  }

  const orderedGroups = [...groups.keys()].sort((left, right) => {
    const leftIndex = GROUP_ORDER.indexOf(left)
    const rightIndex = GROUP_ORDER.indexOf(right)
    return (
      (leftIndex === -1 ? 999 : leftIndex) -
      (rightIndex === -1 ? 999 : rightIndex)
    )
  })

  const lines: string[] = []
  lines.push('# Core JSON-RPC API')
  lines.push('')
  lines.push(
    '> 本文件由 `pnpm docs` 自动生成，请勿手工修改。协议类型唯一真实源位于 [packages/protocol/src/index.ts](../packages/protocol/src/index.ts)。'
  )
  lines.push('')
  lines.push(`- 协议版本：\`${PROTOCOL_VERSION}\``)
  lines.push('- 传输：stdin/stdout，LSP 风格 `Content-Length` 帧')
  lines.push('- 编码：UTF-8 JSON，JSON-RPC 2.0')
  lines.push('- 日志：Core 的日志只写 stderr，stdout 仅用于协议数据')
  lines.push('')

  lines.push('## 认证流程')
  lines.push('')
  lines.push(
    '1. Core 启动后发送 `core.ready` 通知，携带 `CoreHandshake`。'
  )
  lines.push(
    '2. Electron Main 从 `app.getPath(\'userData\')/core-auth-token` 读取本地 Bearer Token，并通过 `AGENT_CORE_AUTH_TOKEN` 注入 Core。'
  )
  lines.push(
    '3. Main 调用 `auth.authenticate`，参数为 `{ "token": "<token>" }`。成功后当前 stdio 会话才可调用其余受保护方法。'
  )
  lines.push(
    '4. renderer 永远不接触令牌；所有请求都经 Electron Main 转发。'
  )
  lines.push('')

  lines.push('## 统一报文格式')
  lines.push('')
  lines.push('请求：')
  lines.push('')
  lines.push('```json')
  lines.push(
    json({
      jsonrpc: '2.0',
      id: 1,
      method: 'task.create',
      params: {
        title: null,
        prompt: '修改 greet 函数',
        workspace_root: 'G:\\work\\demo',
        context: null,
        permission_policy: 'ask',
        mock: null,
        auto_start: true
      }
    })
  )
  lines.push('```')
  lines.push('')
  lines.push('成功响应：')
  lines.push('')
  lines.push('```json')
  lines.push(
    json({
      jsonrpc: '2.0',
      id: 1,
      result: {
        task: { task_id: 'task_abc', status: 'planning' }
      }
    })
  )
  lines.push('```')
  lines.push('')
  lines.push('失败响应：')
  lines.push('')
  lines.push('```json')
  lines.push(
    json({
      jsonrpc: '2.0',
      id: 1,
      error: {
        code: -32602,
        message: 'Invalid params for task.get',
        data: {
          reason: 'validation_failed',
          detail: {
            issues: [
              {
                code: 'invalid_type',
                path: ['task_id'],
                message: 'Invalid input: expected string, received undefined'
              }
            ]
          }
        }
      }
    })
  )
  lines.push('```')
  lines.push('')

  lines.push('## 错误码总表')
  lines.push('')
  lines.push(
    errorTable(collectErrors(entries))
  )
  lines.push('')
  lines.push(
    '标准 JSON-RPC 错误码还包括 `-32700` Parse error、`-32600` Invalid Request、`-32601` Method not found、`-32603` Internal error。'
  )
  lines.push('')

  lines.push('## 方法索引')
  lines.push('')
  for (const group of orderedGroups) {
    lines.push(`- **${group}**`)
    for (const entry of groups.get(group) ?? []) {
      lines.push(
        `  - [\`${entry.method}\`](#${anchorFor(entry.method)}) — ${entry.meta.summary}`
      )
    }
  }
  lines.push('')

  for (const group of orderedGroups) {
    lines.push(`## ${group}`)
    lines.push('')
    for (const entry of groups.get(group) ?? []) {
      lines.push(renderRoute(entry))
    }
  }

  mkdirSync(dirname(OUTPUT_PATH), { recursive: true })
  writeFileSync(OUTPUT_PATH, `${lines.join('\n')}\n`, 'utf8')
  process.stdout.write(
    `Generated ${OUTPUT_PATH} with ${entries.length} RPC methods\n`
  )
}

main()
