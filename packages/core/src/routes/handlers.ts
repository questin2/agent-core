import type { RpcMethod, RpcParams, RpcResultOf } from '@agent-demo/protocol'
import type { ArenaService } from '../arena/arena-service'
import type { AuthService } from '../auth/auth-service'
import type { MockEngine } from '../engine/mock-engine'
import type { McpService } from '../mcp/mcp-service'
import type { PluginService } from '../plugins/plugin-service'

export type RouteHandlerMap = {
  [M in RpcMethod]: (
    params: RpcParams<M>
  ) => RpcResultOf<M> | Promise<RpcResultOf<M>>
}

export interface RouteHandlerDeps {
  engine: MockEngine
  auth: AuthService
  plugins: PluginService
  mcp: McpService
  arena: ArenaService
  shutdown: () => void
}

export function createRouteHandlers(deps: RouteHandlerDeps): RouteHandlerMap {
  const { engine, auth, plugins, mcp, arena, shutdown } = deps

  return {
    'auth.authenticate': (params) => auth.authenticate(params.token),
    'auth.status': () => auth.getStatus(),
    'auth.logout': () => auth.logout(),

    'runtime.ping': () => engine.ping(),
    'runtime.status': () => engine.getRuntimeStatus(),
    'runtime.logs.list': (params) => engine.listRuntimeLogs(params),
    'runtime.shutdown': () => {
      shutdown()
      return { accepted: true }
    },

    'task.create': (params) => engine.createTask(params),
    'task.start': (params) => engine.startTask(params),
    'task.list': (params) => engine.listTasks(params),
    'task.get': (params) => engine.getTask(params.task_id),
    'task.rename': (params) => engine.renameTask(params),
    'task.cancel': (params) => engine.cancelTask(params),
    'task.pause': (params) => engine.pauseTask(params),
    'task.resume': (params) => engine.resumeTask(params.task_id),
    'task.retry': (params) => engine.retryTask(params),
    'task.delete': (params) => engine.deleteTask(params),
    'task.injectContext': (params) => engine.injectContext(params),
    'task.events.replay': (params) => engine.replayEvents(params),
    'events.replay': (params) => engine.replayAllEvents(params),

    'thread.list': (params) => engine.listThreads(params),
    'thread.create': (params) => engine.createThread(params),
    'thread.get': (params) => engine.getThread(params.thread_id),
    'thread.send': (params) => engine.sendThreadMessage(params),
    'thread.interrupt': (params) => engine.interruptThread(params),

    'provider.list': () => engine.listProviders(),

    'workspace.info': () => engine.getWorkspaceInfo(),
    'workspace.tree': (params) => engine.getWorkspaceTree(params),
    'workspace.readFile': (params) => engine.readWorkspaceFile(params),

    'step.tree.get': (params) => engine.getStepTree(params.task_id),
    'step.state.get': (params) => engine.getStepState(params),
    'step.fork': (params) => engine.forkStep(params),
    'rpc.resume_node': (params) => engine.resumeNode(params),

    'breakpoint.set': (params) => engine.setBreakpoint(params),
    'breakpoint.list': (params) => engine.listBreakpoints(params.task_id),

    'permission.config.get': (params) =>
      engine.getPermissionConfig(params.task_id),
    'permission.config.update': (params) =>
      engine.updatePermissionConfig(params.config),
    'permission.pending.list': (params) =>
      engine.listPendingPermissions(params.task_id),
    'approval.file.request': (params) => engine.requestFileApproval(params),
    'approval.file.list': (params) => engine.listFileApprovals(params),
    'approval.file.decide': (params) => engine.decideFileApproval(params),

    'artifact.list': (params) => engine.listArtifacts(params),
    'artifact.get': (params) => engine.getArtifact(params),
    'artifact.comment.create': (params) => engine.createComment(params),
    'artifact.comment.reply': (params) => engine.replyComment(params),
    'artifact.comment.update': (params) => engine.updateComment(params),
    'artifact.comment.delete': (params) =>
      engine.deleteComment(params.comment_id),
    'artifact.review.submit': (params) => engine.submitReview(params),
    'artifact.review.decide': (params) => engine.decideReview(params),

    'model.config.get': () => engine.getModelConfig(),
    'model.config.update': (params) =>
      engine.updateModelConfig(params.config, params.expected_revision),
    'model.invocations.list': (params) => engine.listModelInvocations(params),
    'model.usage.summary': (params) => engine.summarizeModelUsage(params),
    'model.testConnection': (params) => engine.testModelConnection(params),
    'model.apiKey.set': (params) => engine.setModelApiKey(params),
    'model.apiKey.delete': (params) => engine.deleteModelApiKey(params),
    'model.apiKey.status': (params) => engine.getModelApiKeyStatus(params),

    'plugin.list': (params) => plugins.list(params),
    'plugin.inspect': (params) => plugins.inspect(params.plugin_id),
    'plugin.load': (params) => plugins.load(params),
    'plugin.loadBundle': (params) => plugins.loadBundle(params.package_dir, params.layer_id),
    'plugin.unload': (params) => plugins.unload(params.plugin_id),
    'plugin.reload': (params) => plugins.reload(params.plugin_id, params.config),
    'plugin.enable': (params) => plugins.enable(params.plugin_id, params.enabled),
    'plugin.configure': (params) => plugins.configure(params.plugin_id, params.config),
    'plugin.capabilities.list': (params) => plugins.capabilities(params.plugin_id),
    'plugin.invoke': (params) => plugins.invoke(params),
    'plugin.orchestrate': (params) =>
      plugins.orchestrate(params.text, params.max_steps, params.execute),
    'plugin.codegen': (params) => plugins.codegen(params),
    'plugin.completion': (params) =>
      plugins.completion(params.prefix, params.plugin_id, params.limit),
    'plugin.metrics': () => plugins.metrics(),
    'plugin.benchmark': (params) => plugins.benchmark(params.iterations, params.plugin_count),

    'mcp.server.list': () => mcp.listServers(),
    'mcp.server.upsert': (params) => mcp.upsertServer(params.config),
    'mcp.server.remove': (params) => mcp.removeServer(params.server_id),
    'mcp.server.connect': (params) => mcp.connect(params.server_id),
    'mcp.server.disconnect': (params) => mcp.disconnect(params.server_id),
    'mcp.tool.list': async (params) => ({
      server_id: params.server_id,
      tools: await mcp.listTools(params.server_id)
    }),
    'mcp.tool.call': (params) => mcp.callTool(params),
    'mcp.calls.list': (params) => ({ calls: mcp.listCalls(params) }),

    'arena.status': () => arena.status(),
    'arena.run': (params) => arena.run(params),
    'arena.runs.list': (params) => ({ runs: arena.listRuns(params.limit) })
  }
}
