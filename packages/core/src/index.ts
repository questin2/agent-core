import type {
  CoreHandshake,
  JsonValue,
  NotificationMethod,
  NotificationMethodMap
} from '@agent-demo/protocol'
import { PROTOCOL_VERSION } from '@agent-demo/protocol'
import { AuthService } from './auth/auth-service'
import {
  CORE_VERSION,
  resolveAuthSessionTtlMs,
  resolveAuthToken,
  resolveDatabasePath,
  resolveDshCompatVersion,
  resolveEventRetentionLimit,
  resolveWorkspaceRoot
} from './config'
import { AppDatabase } from './db/database'
import { SqliteTaskPersistence } from './db/repositories/sqlite-task-persistence'
import { MockEngine, type CoreNotifier } from './engine/mock-engine'
import { resolveReasonerProviderSpecs } from './reasoner/discovery'
import { ProviderScheduler, type ProviderSpec } from './reasoner/provider-scheduler'
import type { Reasoner } from './reasoner/types'
import { RpcRouter } from './jsonrpc/router'
import { JsonRpcServer } from './jsonrpc/server'
import { ArenaService } from './arena/arena-service'
import { McpService } from './mcp/mcp-service'
import { createRouteHandlers } from './routes/handlers'
import { ROUTE_MANIFEST } from './routes/manifest'
import { PluginService } from './plugins/plugin-service'

const workspaceRoot = resolveWorkspaceRoot()
const databasePath = resolveDatabasePath()
const authToken = resolveAuthToken()
const server = new JsonRpcServer(process.stdin, process.stdout)

const notify: CoreNotifier = <M extends NotificationMethod>(
  method: M,
  params: NotificationMethodMap[M]
): void => {
  void server.notify(method, params)
}

let database: AppDatabase
try {
  database = new AppDatabase(databasePath)
} catch (error) {
  const message = error instanceof Error ? error.stack ?? error.message : String(error)
  process.stderr.write(`[core] failed to open SQLite database: ${message}\n`)
  process.exit(1)
}

const persistence = new SqliteTaskPersistence(database, {
  eventRetentionLimit: resolveEventRetentionLimit()
})

/**
 * 引擎选择：`AGENT_CORE_ENGINE=codex` 时发现真实 Reasoner 节点并交由调度器执行，
 * 其余取值（含默认）保持 Mock 脚本流程，确保两条通道互不污染。
 */
let providerSpecs: ProviderSpec[] = []
let discoveryError: string | null = null
try {
  providerSpecs = resolveReasonerProviderSpecs()
} catch (error) {
  discoveryError = error instanceof Error ? error.message : String(error)
}

const reasoner: Reasoner | null = providerSpecs[0]?.reasoner ?? null

const providerScheduler = reasoner
  ? new ProviderScheduler({
      healthCheckIntervalMs: Number(
        process.env.AGENT_CORE_PROVIDER_HEALTH_INTERVAL_MS ?? 30_000
      ),
      onChange: (snapshot) => {
        void server.notify('provider.changed', snapshot)
      }
    })
  : null

if (providerScheduler) {
  providerScheduler.discoverProviders(providerSpecs)
  providerScheduler.startHealthChecks()
}

const engine = new MockEngine({
  notify,
  workspaceRoot,
  coreVersion: CORE_VERSION,
  persistence,
  reasoner,
  providerScheduler
})

if (discoveryError) {
  engine.recordRuntimeLog('error', 'provider', 'Provider discovery failed', {
    message: discoveryError
  })
  process.stderr.write(`[core] provider discovery failed: ${discoveryError}\n`)
}
const auth = new AuthService({
  token: authToken.token,
  sessionTtlMs: resolveAuthSessionTtlMs(),
  onLog: (level, message, data) => {
    engine.recordRuntimeLog(level, 'auth', message, data)
  }
})

const plugins = new PluginService({
  workspaceRoot,
  dshVersion: resolveDshCompatVersion(),
  notify: <M extends NotificationMethod>(method: M, params: NotificationMethodMap[M]): void => {
    void server.notify(method, params)
  },
  log: (level, scope, message, data) => {
    engine.recordRuntimeLog(level, scope, message, (data ?? undefined) as JsonValue | undefined)
  }
})

/**
 * MCP：stdio 子进程客户端 + 注册表 + 调用审计。
 * 配置落 SQLite（migration v5），进程生命周期跟随 Core，shutdown 时统一断开。
 */
const mcp = new McpService({
  db: database,
  log: (level, scope, message, data) => {
    engine.recordRuntimeLog(level, scope, message, data)
  }
})

/**
 * Arena：并行多路由对比。
 * 模型配置与密钥都从引擎取，Arena 自身不持有任何凭据。
 */
const arena = new ArenaService({
  db: database,
  getModelConfig: () => engine.getModelConfig(),
  resolveCredential: (providerId) => engine.getProviderCredential(providerId),
  log: (level, scope, message, data) => {
    engine.recordRuntimeLog(level, scope, message, data)
  }
})

let shuttingDown = false
const shutdown = (): void => {
  if (shuttingDown) {
    return
  }
  shuttingDown = true
  setTimeout(() => {
    mcp.dispose()
    void plugins.dispose().finally(() => {
      providerScheduler?.dispose()
      server.dispose()
      persistence.close()
      process.exit(0)
    })
  }, 50)
}

const router = new RpcRouter(
  server,
  auth,
  ROUTE_MANIFEST,
  createRouteHandlers({ engine, auth, plugins, mcp, arena, shutdown })
)
router.registerAll()

server.onClose(() => {
  process.stderr.write('[core] stdin closed, shutting down\n')
  shutdown()
})

const handshake: CoreHandshake = {
  protocol_version: PROTOCOL_VERSION,
  core_version: CORE_VERSION,
  engine: reasoner ? 'real' : 'mock',
  started_at: new Date().toISOString(),
  workspace_root: workspaceRoot,
  capabilities: {
    snapshots: true,
    forks: true,
    parallel_branches: true,
    breakpoints: true,
    permission_gate: true,
    artifacts: true,
    review_comments: true,
    model_router: true,
    arena: true,
    streaming: true,
    plugins: true,
    threads: true,
    provider_scheduler: providerScheduler !== null,
    mcp: true
  }
}

server.listen()
void server.notify('core.ready', handshake)
void server.notify('runtime.status.changed', engine.getRuntimeStatus())
engine.recordRuntimeLog('info', 'core', 'Core started', {
  protocol_version: PROTOCOL_VERSION,
  core_version: CORE_VERSION,
  workspace_root: workspaceRoot,
  db_path: databasePath
})

if (authToken.generated) {
  process.stderr.write(
    `[core] AGENT_CORE_AUTH_TOKEN not set; generated ephemeral dev token: ${authToken.token}\n`
  )
}

process.stderr.write(
  [
    `[core] ${reasoner ? `${reasoner.id} Reasoner` : 'MockEngine'} ready`,
    `protocol=${PROTOCOL_VERSION}`,
    `workspace=${workspaceRoot}`,
    `db=${databasePath}`,
    `auth=${authToken.generated ? 'generated' : 'env'}`
  ].join(' · ') + '\n'
)

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
