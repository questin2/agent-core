import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type {
  ArenaRunResult,
  ArenaStatus,
  McpCallRecord,
  McpServerSnapshot,
  McpToolDescriptor
} from '@agent-demo/protocol'
import { RPC_ERROR_CODES } from '@agent-demo/protocol'
import { TestCore } from '../helpers/test-core'

/**
 * 最小 MCP Server 夹具：换行分帧 JSON-RPC，实现 initialize / tools/list / tools/call。
 * 不依赖网络与 npm，验证的是 Core 侧真实的子进程握手与协议编解码。
 */
const MCP_FIXTURE = `'use strict'
let buffer = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => {
  buffer += chunk
  let index = buffer.indexOf('\\n')
  while (index >= 0) {
    const line = buffer.slice(0, index).trim()
    buffer = buffer.slice(index + 1)
    if (line.length > 0) handle(JSON.parse(line))
    index = buffer.indexOf('\\n')
  }
})
function send(message) {
  process.stdout.write(JSON.stringify(message) + '\\n')
}
function handle(message) {
  if (message.method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id: message.id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'echo-fixture', version: '1.0.0' }
      }
    })
    return
  }
  if (message.method === 'tools/list') {
    send({
      jsonrpc: '2.0',
      id: message.id,
      result: {
        tools: [
          {
            name: 'echo',
            description: 'Echo the provided text',
            inputSchema: {
              type: 'object',
              properties: { text: { type: 'string' } },
              required: ['text']
            }
          }
        ]
      }
    })
    return
  }
  if (message.method === 'tools/call') {
    send({
      jsonrpc: '2.0',
      id: message.id,
      result: {
        content: [{ type: 'text', text: String(message.params.arguments.text) }],
        isError: false
      }
    })
    return
  }
  if (message.id !== undefined) {
    send({ jsonrpc: '2.0', id: message.id, result: {} })
  }
}
`

describe('MCP 与 Arena 的 JSON-RPC 端到端', () => {
  let core: TestCore
  const serverId = 'echo-fixture'

  const send = async <T>(method: string, params: unknown): Promise<T> =>
    (await core.connection.sendRequest(method, params)) as T

  beforeAll(async () => {
    core = await TestCore.start()
    await core.authenticate()
    writeFileSync(
      join(core.workspaceRoot, 'mcp-fixture-server.cjs'),
      MCP_FIXTURE,
      'utf8'
    )
  })

  afterAll(async () => {
    await core.stop()
    core.cleanup()
  })

  it('upsert → connect → tools/call → 审计 → disconnect 全链路可用', async () => {
    const saved = await send<McpServerSnapshot>('mcp.server.upsert', {
      config: {
        server_id: serverId,
        display_name: 'echo-fixture',
        transport: 'stdio',
        command: process.execPath,
        args: [join(core.workspaceRoot, 'mcp-fixture-server.cjs')],
        env: {},
        cwd: null,
        enabled: true,
        auto_discover_tools: true,
        request_timeout_ms: 15000
      }
    })
    expect(saved.status).toBe('stopped')

    const connected = await send<McpServerSnapshot>('mcp.server.connect', {
      server_id: serverId
    })
    expect(connected.status).toBe('ready')
    expect(connected.protocol_version).toBe('2024-11-05')
    expect(connected.server_info?.name).toBe('echo-fixture')
    expect(connected.tools.map((tool) => tool.name)).toContain('echo')

    const tools = await send<{ server_id: string; tools: McpToolDescriptor[] }>(
      'mcp.tool.list',
      { server_id: serverId }
    )
    expect(tools.tools).toHaveLength(1)
    expect(tools.tools[0]?.input_schema).toMatchObject({ type: 'object' })

    const record = await send<McpCallRecord>('mcp.tool.call', {
      server_id: serverId,
      tool_name: 'echo',
      arguments: { text: 'hello-mcp' },
      task_id: null,
      timeout_ms: 5000
    })
    expect(record.status).toBe('completed')
    expect(record.is_error).toBe(false)
    expect(record.result_preview).toContain('hello-mcp')

    const audit = await send<{ calls: McpCallRecord[] }>('mcp.calls.list', {
      server_id: serverId,
      limit: 10
    })
    expect(audit.calls[0]?.tool_name).toBe('echo')

    const disconnected = await send<McpServerSnapshot>('mcp.server.disconnect', {
      server_id: serverId
    })
    expect(disconnected.status).toBe('stopped')

    await expect(
      send('mcp.tool.call', {
        server_id: serverId,
        tool_name: 'echo',
        arguments: { text: 'after-disconnect' },
        task_id: null,
        timeout_ms: 2000
      })
    ).rejects.toMatchObject({ code: RPC_ERROR_CODES.mcpServerUnavailable })
  })

  it('arena.status 反映真实可用性，arena.run 并行执行并落历史', async () => {
    const status = await send<ArenaStatus>('arena.status', {})
    expect(status.routes.length).toBeGreaterThan(0)
    const ready = status.routes.filter((route) => route.ready)
    expect(ready.length).toBeGreaterThan(0)

    const run = await send<ArenaRunResult>('arena.run', {
      prompt: '用一句话说明写前快照的价值。',
      route_ids: ready.slice(0, 2).map((route) => route.route_id),
      judge_route_id: null,
      max_output_tokens: 64,
      temperature: 0.2,
      task_id: null
    })
    expect(run.contestants.length).toBe(ready.slice(0, 2).length)
    expect(run.contestants.every((item) => item.status === 'completed')).toBe(true)
    expect(run.winner_route_id).not.toBeNull()
    expect(run.judge_note).toBe('fastest_success')

    const history = await send<{ runs: ArenaRunResult[] }>('arena.runs.list', {
      limit: 5
    })
    expect(history.runs[0]?.run_id).toBe(run.run_id)
  })

  it('arena.run 拒绝未知路由与空参赛列表', async () => {
    await expect(
      send('arena.run', {
        prompt: 'x',
        route_ids: [],
        judge_route_id: null,
        max_output_tokens: null,
        temperature: null,
        task_id: null
      })
    ).rejects.toMatchObject({ code: RPC_ERROR_CODES.invalidParams })

    await expect(
      send('arena.run', {
        prompt: 'x',
        route_ids: ['route-not-exist'],
        judge_route_id: null,
        max_output_tokens: null,
        temperature: null,
        task_id: null
      })
    ).rejects.toMatchObject({ code: RPC_ERROR_CODES.invalidParams })
  })
})
