import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import type {
  AgentError,
  JsonObject,
  JsonValue,
  McpCallRecord,
  McpServerConfig,
  McpServerInfo,
  McpServerSnapshot,
  McpServerStatus,
  McpToolDescriptor
} from '@agent-demo/protocol'
import { RPC_ERROR_CODES } from '@agent-demo/protocol'
import type { AppDatabase } from '../db/database'
import { CoreRpcError, invalidParams } from '../jsonrpc/errors'
import { createId, nowIso } from '../utils/id'

/** MCP 目前稳定在 2024-11-05；对端返回更高版本时按对端协商结果记录。 */
const MCP_PROTOCOL_VERSION = '2024-11-05'
const STDERR_TAIL_LIMIT = 24
const RESULT_PREVIEW_LIMIT = 800

const INHERITED_ENV_KEYS = [
  'PATH',
  'Path',
  'PATHEXT',
  'HOME',
  'USERPROFILE',
  'SystemRoot',
  'SYSTEMROOT',
  'TEMP',
  'TMP',
  'LANG',
  'LC_ALL'
]

interface RpcReply {
  jsonrpc?: string
  id?: number | string
  method?: string
  params?: unknown
  result?: unknown
  error?: { code: number; message: string; data?: unknown }
}

interface PendingCall {
  resolve: (value: unknown) => void
  reject: (reason: Error) => void
  timer: NodeJS.Timeout
}

interface Connection {
  child: ChildProcessWithoutNullStreams
  pending: Map<number, PendingCall>
  buffer: string
  nextId: number
  protocolVersion: string | null
  serverInfo: McpServerInfo | null
  tools: McpToolDescriptor[]
  stderr: string[]
}

/**
 * MCP（Model Context Protocol）stdio 客户端。
 *
 * 设计取舍：
 * 1. 每个 Server 一条长驻子进程，配置持久化在 SQLite，连接是显式动作；
 * 2. 换行分帧的 JSON-RPC 2.0，请求带超时，超时/退出都会把连接置为 error；
 * 3. 子进程只拿到白名单环境变量，避免把整份 process.env（含密钥）递给对端；
 * 4. Windows 下 npx/uvx 是 .cmd，必须 shell 启动，否则 spawn 直接 ENOENT；
 * 5. 所有工具调用落 mcp_calls 审计表，供设置页与后续权限联动读取。
 */
export class McpService {
  private readonly db: AppDatabase
  private readonly log: (
    level: 'debug' | 'info' | 'warn' | 'error',
    scope: string,
    message: string,
    data?: JsonValue
  ) => void
  private readonly configs = new Map<string, McpServerConfig>()
  private readonly connections = new Map<string, Connection>()
  private readonly statuses = new Map<string, McpServerStatus>()
  private readonly errors = new Map<string, AgentError | null>()
  private readonly connectedAt = new Map<string, string | null>()
  private readonly stats = new Map<
    string,
    { calls: number; failures: number; totalLatency: number; lastCallAt: string | null }
  >()

  constructor(options: {
    db: AppDatabase
    log: (
      level: 'debug' | 'info' | 'warn' | 'error',
      scope: string,
      message: string,
      data?: JsonValue
    ) => void
  }) {
    this.db = options.db
    this.log = options.log
    this.loadConfigs()
  }

  private loadConfigs(): void {
    const rows = this.db.raw
      .prepare('SELECT server_id, config_json FROM mcp_servers ORDER BY server_id')
      .all() as Array<{ server_id: string; config_json: string }>
    for (const row of rows) {
      try {
        const config = JSON.parse(row.config_json) as McpServerConfig
        this.configs.set(config.server_id, config)
        this.statuses.set(config.server_id, 'stopped')
        this.errors.set(config.server_id, null)
        this.connectedAt.set(config.server_id, null)
        this.stats.set(config.server_id, {
          calls: 0,
          failures: 0,
          totalLatency: 0,
          lastCallAt: null
        })
      } catch {
        this.log('warn', 'mcp', 'MCP 配置解析失败，已跳过', {
          server_id: row.server_id
        })
      }
    }
  }

  private persist(config: McpServerConfig): void {
    const now = nowIso()
    this.db.raw
      .prepare(
        `INSERT INTO mcp_servers (server_id, config_json, created_at, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(server_id) DO UPDATE SET
           config_json = excluded.config_json,
           updated_at = excluded.updated_at`
      )
      .run(config.server_id, JSON.stringify(config), now, now)
  }

  private requireConfig(serverId: string): McpServerConfig {
    const config = this.configs.get(serverId)
    if (!config) {
      throw new CoreRpcError(
        RPC_ERROR_CODES.mcpServerNotFound,
        `MCP server not found: ${serverId}`,
        { reason: 'mcp_server_not_found' }
      )
    }
    return config
  }

  private connectionError(
    serverId: string,
    code: string,
    message: string,
    retryable: boolean
  ): AgentError {
    return {
      code,
      message,
      retryable,
      source: 'tool',
      detail: { server_id: serverId }
    }
  }

  listServers(): { servers: McpServerSnapshot[]; generated_at: string } {
    const servers = [...this.configs.values()]
      .sort((left, right) => left.server_id.localeCompare(right.server_id))
      .map((config) => this.snapshot(config))
    return { servers, generated_at: nowIso() }
  }

  private snapshot(config: McpServerConfig): McpServerSnapshot {
    const connection = this.connections.get(config.server_id) ?? null
    const stats = this.stats.get(config.server_id)
    const status = this.statuses.get(config.server_id) ?? 'stopped'
    return {
      config,
      status,
      protocol_version: connection?.protocolVersion ?? null,
      server_info: connection?.serverInfo ?? null,
      tools: connection?.tools ?? [],
      last_error: this.errors.get(config.server_id) ?? null,
      connected_at: this.connectedAt.get(config.server_id) ?? null,
      stderr_tail: connection?.stderr.slice(-STDERR_TAIL_LIMIT) ?? [],
      stats: {
        calls: stats?.calls ?? 0,
        failures: stats?.failures ?? 0,
        avg_latency_ms:
          stats && stats.calls > 0
            ? Math.round(stats.totalLatency / stats.calls)
            : null,
        last_call_at: stats?.lastCallAt ?? null
      }
    }
  }

  upsertServer(config: McpServerConfig): McpServerSnapshot {
    if (this.connections.has(config.server_id)) {
      throw invalidParams(
        `MCP server ${config.server_id} 正在运行，请先断开再修改配置`,
        'mcp_server_busy'
      )
    }
    this.configs.set(config.server_id, config)
    this.statuses.set(config.server_id, this.statuses.get(config.server_id) ?? 'stopped')
    this.errors.set(config.server_id, this.errors.get(config.server_id) ?? null)
    this.connectedAt.set(config.server_id, this.connectedAt.get(config.server_id) ?? null)
    if (!this.stats.has(config.server_id)) {
      this.stats.set(config.server_id, {
        calls: 0,
        failures: 0,
        totalLatency: 0,
        lastCallAt: null
      })
    }
    this.persist(config)
    this.log('info', 'mcp', 'MCP Server 配置已保存', {
      server_id: config.server_id,
      command: config.command
    })
    return this.snapshot(config)
  }

  removeServer(serverId: string): { removed: boolean } {
    this.requireConfig(serverId)
    this.disconnect(serverId)
    this.configs.delete(serverId)
    this.statuses.delete(serverId)
    this.errors.delete(serverId)
    this.connectedAt.delete(serverId)
    this.stats.delete(serverId)
    this.db.raw.prepare('DELETE FROM mcp_servers WHERE server_id = ?').run(serverId)
    this.log('info', 'mcp', 'MCP Server 已删除', { server_id: serverId })
    return { removed: true }
  }

  async connect(serverId: string): Promise<McpServerSnapshot> {
    const config = this.requireConfig(serverId)
    if (!config.enabled) {
      throw invalidParams(`MCP server ${serverId} 已停用`, 'mcp_server_disabled')
    }
    if (this.connections.has(serverId)) {
      return this.snapshot(config)
    }

    this.statuses.set(serverId, 'starting')
    this.errors.set(serverId, null)

    const env: Record<string, string> = {}
    for (const key of INHERITED_ENV_KEYS) {
      const value = process.env[key]
      if (value !== undefined) {
        env[key] = value
      }
    }
    Object.assign(env, config.env)

    let child: ChildProcessWithoutNullStreams
    try {
      // Windows 下 npx / uvx 实际是 .cmd 包装，必须经 shell 才能解析；
      // 经 shell 时自行加引号，避免可执行文件路径带空格（Program Files）被切断。
      // 该配置由本机用户提供，权限等价于终端，不构成新的信任边界。
      if (process.platform === 'win32') {
        const quoted = [config.command, ...config.args].map(quoteForShell).join(' ')
        child = spawn(quoted, {
          cwd: config.cwd ?? undefined,
          env,
          stdio: ['pipe', 'pipe', 'pipe'],
          shell: true,
          windowsHide: true
        })
      } else {
        child = spawn(config.command, config.args, {
          cwd: config.cwd ?? undefined,
          env,
          stdio: ['pipe', 'pipe', 'pipe'],
          windowsHide: true
        })
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.statuses.set(serverId, 'error')
      this.errors.set(
        serverId,
        this.connectionError(serverId, 'mcp.spawn_failed', message, false)
      )
      throw new CoreRpcError(
        RPC_ERROR_CODES.mcpServerUnavailable,
        `无法启动 MCP Server：${message}`,
        { reason: 'mcp_spawn_failed' }
      )
    }

    const connection: Connection = {
      child,
      pending: new Map(),
      buffer: '',
      nextId: 1,
      protocolVersion: null,
      serverInfo: null,
      tools: [],
      stderr: []
    }
    this.connections.set(serverId, connection)

    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => this.onStdout(serverId, chunk))
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk: string) => {
      for (const line of chunk.split(/\r?\n/)) {
        const trimmed = line.trim()
        if (trimmed.length > 0) {
          connection.stderr.push(trimmed.slice(0, 400))
          if (connection.stderr.length > STDERR_TAIL_LIMIT * 2) {
            connection.stderr.shift()
          }
        }
      }
    })

    child.on('error', (error) => {
      this.failConnection(serverId, 'mcp.process_error', error.message)
    })

    child.on('exit', (code, signal) => {
      const active = this.connections.get(serverId)
      if (!active) {
        return
      }
      this.connections.delete(serverId)
      // 主动 disconnect 时已经把状态写成 stopped，这里只处理意外退出。
      if (this.statuses.get(serverId) !== 'stopped') {
        const detail = `exit=${code ?? 'null'} signal=${signal ?? 'null'}`
        this.failConnection(serverId, 'mcp.process_exited', detail)
      }
      for (const pending of active.pending.values()) {
        clearTimeout(pending.timer)
        pending.reject(new Error('MCP 进程已退出'))
      }
      active.pending.clear()
    })

    try {
      const initResult = (await this.request(serverId, 'initialize', {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: 'agent-core', version: '0.4.0' }
      })) as {
        protocolVersion?: string
        serverInfo?: McpServerInfo
      }
      connection.protocolVersion =
        typeof initResult?.protocolVersion === 'string'
          ? initResult.protocolVersion
          : MCP_PROTOCOL_VERSION
      connection.serverInfo =
        initResult && typeof initResult.serverInfo === 'object'
          ? {
              name: String(initResult.serverInfo.name ?? 'unknown'),
              version: String(initResult.serverInfo.version ?? '0.0.0')
            }
          : null

      this.notify(serverId, 'notifications/initialized', {})

      if (config.auto_discover_tools) {
        connection.tools = await this.listToolsInternal(serverId)
      }

      this.statuses.set(serverId, 'ready')
      this.connectedAt.set(serverId, nowIso())
      this.log('info', 'mcp', 'MCP Server 已连接', {
        server_id: serverId,
        protocol_version: connection.protocolVersion,
        tools: connection.tools.length
      })
      return this.snapshot(config)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.failConnection(serverId, 'mcp.handshake_failed', message)
      this.killConnection(serverId)
      throw new CoreRpcError(
        RPC_ERROR_CODES.mcpHandshakeFailed,
        `MCP 握手失败：${message}`,
        { reason: 'mcp_handshake_failed' }
      )
    }
  }

  disconnect(serverId: string): McpServerSnapshot {
    const config = this.requireConfig(serverId)
    const connection = this.connections.get(serverId)
    if (!connection) {
      this.statuses.set(serverId, 'stopped')
      return this.snapshot(config)
    }
    this.statuses.set(serverId, 'stopped')
    this.connections.delete(serverId)
    for (const pending of connection.pending.values()) {
      clearTimeout(pending.timer)
      pending.reject(new Error('MCP 连接已断开'))
    }
    connection.pending.clear()
    try {
      connection.child.kill()
    } catch {
      // 进程可能已经退出，忽略 kill 失败。
    }
    this.connectedAt.set(serverId, null)
    this.log('info', 'mcp', 'MCP Server 已断开', { server_id: serverId })
    return this.snapshot(config)
  }

  async listTools(serverId: string): Promise<McpToolDescriptor[]> {
    this.requireConfig(serverId)
    if (!this.connections.has(serverId)) {
      throw new CoreRpcError(
        RPC_ERROR_CODES.mcpServerUnavailable,
        `MCP server ${serverId} 尚未连接`,
        { reason: 'mcp_not_connected' }
      )
    }
    const tools = await this.listToolsInternal(serverId)
    const connection = this.connections.get(serverId)
    if (connection) {
      connection.tools = tools
    }
    return tools
  }

  private async listToolsInternal(serverId: string): Promise<McpToolDescriptor[]> {
    const tools: McpToolDescriptor[] = []
    let cursor: string | null = null
    for (let page = 0; page < 10; page += 1) {
      const result = (await this.request(serverId, 'tools/list', cursor ? { cursor } : {})) as {
        tools?: Array<{
          name?: unknown
          description?: unknown
          inputSchema?: unknown
        }>
        nextCursor?: unknown
      }
      for (const tool of result?.tools ?? []) {
        if (typeof tool?.name !== 'string') {
          continue
        }
        tools.push({
          name: tool.name,
          description:
            typeof tool.description === 'string' ? tool.description : null,
          input_schema: (tool.inputSchema ?? null) as JsonValue | null
        })
      }
      if (typeof result?.nextCursor !== 'string' || result.nextCursor.length === 0) {
        break
      }
      cursor = result.nextCursor
    }
    return tools
  }

  async callTool(params: {
    server_id: string
    tool_name: string
    arguments: JsonObject
    task_id: string | null
    timeout_ms: number | null
  }): Promise<McpCallRecord> {
    const config = this.requireConfig(params.server_id)
    if (!this.connections.has(params.server_id)) {
      throw new CoreRpcError(
        RPC_ERROR_CODES.mcpServerUnavailable,
        `MCP server ${params.server_id} 尚未连接`,
        { reason: 'mcp_not_connected' }
      )
    }

    const startedAt = nowIso()
    const startedMs = Date.now()
    let record: McpCallRecord
    try {
      const result = (await this.request(
        params.server_id,
        'tools/call',
        { name: params.tool_name, arguments: params.arguments },
        params.timeout_ms ?? config.request_timeout_ms
      )) as { content?: unknown; isError?: unknown }

      const latency = Date.now() - startedMs
      record = {
        call_id: createId('mcpcall'),
        server_id: params.server_id,
        tool_name: params.tool_name,
        arguments: params.arguments,
        status: 'completed',
        task_id: params.task_id,
        started_at: startedAt,
        completed_at: nowIso(),
        latency_ms: latency,
        result_preview: preview(result),
        is_error: result?.isError === true,
        error: null
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const latency = Date.now() - startedMs
      record = {
        call_id: createId('mcpcall'),
        server_id: params.server_id,
        tool_name: params.tool_name,
        arguments: params.arguments,
        status: 'failed',
        task_id: params.task_id,
        started_at: startedAt,
        completed_at: nowIso(),
        latency_ms: latency,
        result_preview: null,
        is_error: true,
        error: this.connectionError(
          params.server_id,
          'mcp.tool_call_failed',
          message,
          true
        )
      }
    }

    this.persistCall(record)
    const stats = this.stats.get(params.server_id)
    if (stats) {
      stats.calls += 1
      if (record.status === 'failed') {
        stats.failures += 1
      }
      stats.totalLatency += record.latency_ms
      stats.lastCallAt = record.started_at
    }
    return record
  }

  private persistCall(record: McpCallRecord): void {
    this.db.raw
      .prepare(
        `INSERT INTO mcp_calls
          (call_id, server_id, tool_name, status, task_id, started_at, completed_at, latency_ms, record_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        record.call_id,
        record.server_id,
        record.tool_name,
        record.status,
        record.task_id,
        record.started_at,
        record.completed_at,
        record.latency_ms,
        JSON.stringify(record)
      )
  }

  listCalls(params: {
    server_id: string | null
    limit: number
  }): McpCallRecord[] {
    const rows = params.server_id
      ? (this.db.raw
          .prepare(
            `SELECT record_json FROM mcp_calls WHERE server_id = ?
             ORDER BY started_at DESC LIMIT ?`
          )
          .all(params.server_id, params.limit) as Array<{ record_json: string }>)
      : (this.db.raw
          .prepare(
            `SELECT record_json FROM mcp_calls ORDER BY started_at DESC LIMIT ?`
          )
          .all(params.limit) as Array<{ record_json: string }>)
    const calls: McpCallRecord[] = []
    for (const row of rows) {
      try {
        calls.push(JSON.parse(row.record_json) as McpCallRecord)
      } catch {
        // 单条记录损坏不影响列表。
      }
    }
    return calls
  }

  dispose(): void {
    for (const serverId of [...this.connections.keys()]) {
      try {
        this.disconnect(serverId)
      } catch {
        // 关闭阶段忽略任何错误。
      }
    }
  }

  /* ============================ 传输层 ============================ */

  private onStdout(serverId: string, chunk: string): void {
    const connection = this.connections.get(serverId)
    if (!connection) {
      return
    }
    connection.buffer += chunk
    let index = connection.buffer.indexOf('\n')
    while (index >= 0) {
      const line = connection.buffer.slice(0, index).trim()
      connection.buffer = connection.buffer.slice(index + 1)
      if (line.length > 0) {
        this.onMessage(serverId, line)
      }
      index = connection.buffer.indexOf('\n')
    }
    // 单行超过 4MB 视为协议错位，直接丢弃，避免内存被撑爆。
    if (connection.buffer.length > 4 * 1024 * 1024) {
      connection.buffer = ''
      this.failConnection(serverId, 'mcp.frame_overflow', '单条报文超过 4MB')
    }
  }

  private onMessage(serverId: string, line: string): void {
    const connection = this.connections.get(serverId)
    if (!connection) {
      return
    }
    let message: RpcReply
    try {
      message = JSON.parse(line) as RpcReply
    } catch {
      this.log('warn', 'mcp', '收到非 JSON 报文，已忽略', {
        server_id: serverId,
        preview: line.slice(0, 120)
      })
      return
    }
    if (message.id === undefined) {
      // 对端通知（例如 notifications/tools/list_changed）暂不改变连接状态。
      return
    }
    const id = typeof message.id === 'number' ? message.id : Number(message.id)
    const pending = connection.pending.get(id)
    if (!pending) {
      return
    }
    connection.pending.delete(id)
    clearTimeout(pending.timer)
    if (message.error) {
      pending.reject(
        new Error(`${message.error.message} (code ${message.error.code})`)
      )
      return
    }
    pending.resolve(message.result ?? null)
  }

  private request(
    serverId: string,
    method: string,
    params: JsonObject,
    timeoutMs?: number
  ): Promise<unknown> {
    const connection = this.connections.get(serverId)
    const config = this.configs.get(serverId)
    if (!connection || !config) {
      return Promise.reject(new Error(`MCP server ${serverId} 未连接`))
    }
    const id = connection.nextId
    connection.nextId += 1
    const timeout = timeoutMs ?? config.request_timeout_ms

    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        connection.pending.delete(id)
        reject(new Error(`MCP 请求超时（${timeout}ms）：${method}`))
      }, timeout)

      connection.pending.set(id, { resolve, reject, timer })
      const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params })
      connection.child.stdin.write(`${payload}\n`, (error) => {
        if (!error) {
          return
        }
        connection.pending.delete(id)
        clearTimeout(timer)
        reject(new Error(`写入 MCP 进程失败：${error.message}`))
      })
    })
  }

  private notify(serverId: string, method: string, params: JsonObject): void {
    const connection = this.connections.get(serverId)
    if (!connection) {
      return
    }
    connection.child.stdin.write(
      `${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`
    )
  }

  private failConnection(serverId: string, code: string, message: string): void {
    this.statuses.set(serverId, 'error')
    this.errors.set(serverId, this.connectionError(serverId, code, message, true))
    this.log('error', 'mcp', 'MCP 连接异常', {
      server_id: serverId,
      code,
      message
    })
  }

  private killConnection(serverId: string): void {
    const connection = this.connections.get(serverId)
    if (!connection) {
      return
    }
    this.connections.delete(serverId)
    for (const pending of connection.pending.values()) {
      clearTimeout(pending.timer)
      pending.reject(new Error('MCP 连接已关闭'))
    }
    connection.pending.clear()
    try {
      connection.child.kill()
    } catch {
      // 忽略。
    }
  }
}

/** 经 shell 启动时给单个参数加引号，保留含空格的路径。 */
function quoteForShell(value: string): string {
  if (!/[\s"]/.test(value)) {
    return value
  }
  return `"${value.replace(/"/g, '\\"')}"`
}

function preview(value: unknown): string | null {
  if (value === null || value === undefined) {
    return null
  }
  try {
    const text =
      typeof value === 'string' ? value : JSON.stringify(value) ?? String(value)
    return text.slice(0, RESULT_PREVIEW_LIMIT)
  } catch {
    return null
  }
}
