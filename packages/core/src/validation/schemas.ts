import { z } from 'zod'
import type { JsonValue } from '@agent-demo/protocol'

const jsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(jsonValueSchema),
    z.record(z.string(), jsonValueSchema)
  ])
)

export const jsonObjectSchema = z.record(z.string(), jsonValueSchema)

const idSchema = z.string().min(1)
const isoStringSchema = z.string().min(1)
const nullableIdSchema = idSchema.nullable()
const nullableStringSchema = z.string().nullable()

export const emptyParamsSchema = z.object({})

export const taskIdParamsSchema = z.strictObject({
  task_id: idSchema
})

export const authAuthenticateParamsSchema = z.strictObject({
  token: z.string().min(1)
})

/* ========================================================================== */
/* Context                                                                    */
/* ========================================================================== */

const contextContentSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('text'),
    text: z.string()
  }),
  z.object({
    type: z.literal('image'),
    mime_type: z.string(),
    data_uri: nullableStringSchema,
    file_path: nullableStringSchema,
    width: z.number().int().nullable(),
    height: z.number().int().nullable()
  }),
  z.object({
    type: z.literal('file_ref'),
    file_path: z.string(),
    start_line: z.number().int().nullable(),
    end_line: z.number().int().nullable(),
    content_hash: nullableStringSchema
  }),
  z.object({
    type: z.literal('selection'),
    file_path: z.string(),
    start_line: z.number().int(),
    end_line: z.number().int(),
    text: z.string(),
    language: nullableStringSchema
  }),
  z.object({
    type: z.literal('terminal'),
    command: nullableStringSchema,
    output: z.string(),
    exit_code: z.number().int().nullable()
  })
])

const contextMetadataSchema = z.object({
  size_bytes: z.number().int().nullable(),
  truncated: z.boolean(),
  origin_app: nullableStringSchema,
  cursor: z
    .object({
      file_path: z.string(),
      line: z.number().int(),
      column: z.number().int()
    })
    .nullable(),
  extra: jsonObjectSchema.nullable()
})

export const contextPayloadSchema = z.object({
  context_id: idSchema,
  source: z.enum([
    'clipboard',
    'screenshot',
    'selection',
    'file',
    'terminal',
    'browser',
    'global_input',
    'manual'
  ]),
  label: z.string(),
  mime_type: z.string(),
  created_at: isoStringSchema,
  content: contextContentSchema,
  metadata: contextMetadataSchema
})

/* ========================================================================== */
/* Mock engine options                                                        */
/* ========================================================================== */

export const mockEngineOptionsSchema = z.object({
  seed: z.number().int().nullable(),
  step_delay_ms: z.number().int().min(0).max(60_000),
  approval_mode: z.enum(['ask_all_writes', 'ask_first_write', 'never_ask']),
  failure_rate: z.number().min(0).max(1),
  parallel_branch_count: z.number().int().min(2).max(8)
})

/* ========================================================================== */
/* Task / Step                                                                */
/* ========================================================================== */

export const createTaskParamsSchema = z.strictObject({
  title: z.string().nullable(),
  prompt: z.string().min(1),
  workspace_root: z.string().min(1),
  context: z.array(contextPayloadSchema).nullable(),
  permission_policy: z.enum(['readonly', 'ask', 'auto_safe']).nullable(),
  mock: mockEngineOptionsSchema.partial().nullable(),
  auto_start: z.boolean()
})

export const taskStartParamsSchema = z.strictObject({
  task_id: idSchema
})

export const listTasksParamsSchema = z.strictObject({
  workspace_root: z.string().nullable(),
  status: z
    .array(
      z.enum([
        'queued',
        'planning',
        'running',
        'paused',
        'waiting_approval',
        'completed',
        'failed',
        'cancelled'
      ])
    )
    .nullable(),
  limit: z.number().int().positive().max(200).nullable(),
  cursor: z.string().nullable()
})

export const taskRenameParamsSchema = z.strictObject({
  task_id: idSchema,
  title: z.string().min(1)
})

export const taskCancelParamsSchema = z.strictObject({
  task_id: idSchema,
  reason: nullableStringSchema
})

export const taskInjectContextParamsSchema = z.strictObject({
  task_id: idSchema,
  step_id: nullableIdSchema,
  contexts: z.array(contextPayloadSchema).min(1)
})

export const taskEventsReplayParamsSchema = z.strictObject({
  task_id: idSchema,
  since_sequence: z.number().int().min(0),
  limit: z.number().int().positive().max(5000).nullable()
})

export const taskPauseParamsSchema = z.strictObject({
  task_id: idSchema,
  reason: nullableStringSchema
})

export const taskResumeParamsSchema = z.strictObject({
  task_id: idSchema
})

export const taskRetryParamsSchema = z.strictObject({
  task_id: idSchema,
  from_step_id: nullableIdSchema,
  prompt: nullableStringSchema
})

export const eventsReplayParamsSchema = z.strictObject({
  after_event_id: nullableIdSchema,
  task_id: nullableIdSchema,
  limit: z.number().int().positive().max(2000).nullable()
})

/* ========================================================================== */
/* Thread（会话线程）                                                          */
/* ========================================================================== */

export const listThreadsParamsSchema = z.strictObject({
  workspace_root: nullableStringSchema,
  limit: z.number().int().positive().max(200).nullable()
})

export const createThreadParamsSchema = z.strictObject({
  title: nullableStringSchema,
  prompt: z.string().min(1),
  workspace_root: z.string().min(1),
  permission_policy: z.enum(['readonly', 'ask', 'auto_safe']).nullable(),
  context: z.array(contextPayloadSchema).nullable(),
  auto_start: z.boolean()
})

export const threadGetParamsSchema = z.strictObject({
  thread_id: idSchema
})

export const threadSendParamsSchema = z.strictObject({
  thread_id: idSchema,
  text: z.string().min(1).max(40_000),
  permission_policy: z.enum(['readonly', 'ask', 'auto_safe']).nullable()
})

export const threadInterruptParamsSchema = z.strictObject({
  thread_id: idSchema,
  reason: nullableStringSchema
})

export const workspaceTreeParamsSchema = z.strictObject({
  path: nullableStringSchema,
  depth: z.number().int().min(1).max(6).nullable(),
  limit: z.number().int().positive().max(5000).nullable(),
  include_files: z.boolean()
})

export const workspaceReadFileParamsSchema = z.strictObject({
  path: z.string().min(1),
  max_bytes: z.number().int().positive().max(4_000_000).nullable()
})

export const stepStateGetParamsSchema = z.strictObject({
  task_id: idSchema,
  step_id: idSchema
})

export const forkStepParamsSchema = z.strictObject({
  task_id: idSchema,
  from_step_id: idSchema,
  mode: z.enum(['retry', 'branch', 'parallel']),
  branch_name: nullableStringSchema,
  parallel_branch_count: z.number().int().min(2).max(8).nullable(),
  override_prompt: nullableStringSchema,
  override_context: z.array(contextPayloadSchema).nullable(),
  override_model_route_id: nullableStringSchema,
  note: nullableStringSchema
})

export const nodeResumeActionSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('approve'),
    remember: z.enum(['once', 'session', 'always']).nullable()
  }),
  z.object({
    type: z.literal('reject'),
    reason: nullableStringSchema
  }),
  z.object({
    type: z.literal('modify'),
    modified_params: jsonObjectSchema.nullable(),
    modified_prompt: nullableStringSchema,
    reason: nullableStringSchema
  }),
  z.object({
    type: z.literal('continue')
  })
])

export const resumeNodeParamsSchema = z.strictObject({
  task_id: idSchema,
  node_id: idSchema,
  pause_id: idSchema,
  action: nodeResumeActionSchema
})

export const breakpointTargetSchema = z.object({
  type: z.enum(['node', 'node_type', 'step']),
  node_id: nullableIdSchema,
  node_type: z
    .enum(['plan', 'agent', 'sub_agent', 'tool', 'hook', 'review'])
    .nullable(),
  step_id: nullableIdSchema
})

export const breakpointSetParamsSchema = z.strictObject({
  task_id: idSchema,
  target: breakpointTargetSchema,
  enabled: z.boolean(),
  note: nullableStringSchema
})

export const breakpointListParamsSchema = z.strictObject({
  task_id: idSchema
})

/* ========================================================================== */
/* Permission                                                                 */
/* ========================================================================== */

const permissionActionConcreteSchema = z.enum([
  'file_read',
  'file_write',
  'file_delete',
  'shell_exec',
  'network_request',
  'model_call',
  'mcp_tool'
])

const permissionActionTypeSchema = z.union([
  permissionActionConcreteSchema,
  z.literal('*')
])

const permissionRuleSchema = z.object({
  rule_id: idSchema,
  description: nullableStringSchema,
  action_type: permissionActionTypeSchema,
  pattern: nullableStringSchema,
  decision: z.enum(['allow', 'ask', 'deny']),
  risk_max: z.enum(['safe', 'moderate', 'dangerous']).nullable(),
  enabled: z.boolean()
})

const autoApproveRuleSchema = z.object({
  rule_id: idSchema,
  description: nullableStringSchema,
  action_type: permissionActionTypeSchema,
  pattern: nullableStringSchema,
  risk_max: z.enum(['safe', 'moderate', 'dangerous']).nullable(),
  enabled: z.boolean()
})

const approvalExemptionSchema = z.object({
  exemption_id: idSchema,
  description: nullableStringSchema,
  actor: z.enum(['agent', 'user', 'system', '*']),
  action_type: permissionActionTypeSchema,
  path_patterns: z.array(z.string().min(1)),
  enabled: z.boolean()
})

export const permissionConfigSchema = z.object({
  default_policy: z.enum(['readonly', 'ask', 'auto_safe']),
  rules: z.array(permissionRuleSchema),
  allowlist: z.object({
    commands: z.array(z.string()),
    paths: z.array(z.string()),
    hosts: z.array(z.string())
  }),
  workspace_root: z.string(),
  auto_approve_rules: z.array(autoApproveRuleSchema).default([]),
  exemptions: z.array(approvalExemptionSchema).default([])
})

export const permissionConfigGetParamsSchema = z.strictObject({
  task_id: nullableIdSchema
})

export const permissionConfigUpdateParamsSchema = z.strictObject({
  task_id: nullableIdSchema,
  config: permissionConfigSchema
})

export const permissionPendingListParamsSchema = z.strictObject({
  task_id: nullableIdSchema
})

export const fileApprovalRequestParamsSchema = z.strictObject({
  task_id: idSchema,
  file_path: z.string().min(1),
  artifact_id: nullableIdSchema,
  revision_id: nullableIdSchema,
  action_type: permissionActionConcreteSchema.nullable(),
  risk: z.enum(['safe', 'moderate', 'dangerous']).nullable(),
  reason: z.string().min(1).max(2000)
})

export const fileApprovalListParamsSchema = z.strictObject({
  task_id: nullableIdSchema,
  file_path: nullableStringSchema,
  status: z
    .enum(['pending', 'approved', 'rejected', 'cancelled'])
    .nullable(),
  limit: z.number().int().positive().max(500).nullable()
})

export const fileApprovalDecideParamsSchema = z.strictObject({
  approval_id: idSchema,
  decision: z.enum(['approve', 'reject']),
  note: nullableStringSchema
})

/* ========================================================================== */
/* Artifact review                                                            */
/* ========================================================================== */

export const reviewAnchorSchema = z.discriminatedUnion('target', [
  z.object({
    target: z.literal('diff'),
    file_path: z.string(),
    hunk_id: nullableStringSchema,
    side: z.enum(['old', 'new']),
    start_line: z.number().int(),
    end_line: z.number().int(),
    selected_text: nullableStringSchema,
    line_ids: z.array(z.string())
  }),
  z.object({
    target: z.literal('document'),
    file_path: nullableStringSchema,
    start_line: z.number().int(),
    end_line: z.number().int(),
    selected_text: nullableStringSchema
  }),
  z.object({
    target: z.literal('file'),
    file_path: nullableStringSchema
  })
])

export const artifactListParamsSchema = z.strictObject({
  task_id: idSchema,
  branch_id: nullableIdSchema,
  step_id: nullableIdSchema
})

export const artifactGetParamsSchema = z.strictObject({
  artifact_id: idSchema,
  revision_id: nullableIdSchema
})

export const artifactCommentCreateParamsSchema = z.strictObject({
  artifact_id: idSchema,
  revision_id: idSchema,
  anchor: reviewAnchorSchema,
  body: z.string().min(1),
  severity: z.enum(['note', 'issue', 'blocker'])
})

export const artifactCommentReplyParamsSchema = z.strictObject({
  comment_id: idSchema,
  body: z.string().min(1)
})

export const artifactCommentUpdateParamsSchema = z.strictObject({
  comment_id: idSchema,
  body: z.string().min(1).optional(),
  status: z.enum(['open', 'resolved', 'dismissed']).optional(),
  severity: z.enum(['note', 'issue', 'blocker']).optional()
})

export const artifactCommentDeleteParamsSchema = z.strictObject({
  comment_id: idSchema
})

export const artifactReviewSubmitParamsSchema = z.strictObject({
  task_id: idSchema,
  artifact_id: idSchema,
  revision_id: idSchema,
  comment_ids: z.array(idSchema).nullable(),
  instruction: nullableStringSchema,
  intent: z.enum(['revise', 'regenerate', 'explain'])
})

export const artifactReviewDecideParamsSchema = z.strictObject({
  artifact_id: idSchema,
  revision_id: idSchema,
  decision: z.enum(['approve', 'reject']),
  note: nullableStringSchema
})

/* ========================================================================== */
/* Model router                                                               */
/* ========================================================================== */

const modelCapabilitiesSchema = z.object({
  streaming: z.boolean(),
  tool_calling: z.boolean(),
  vision: z.boolean(),
  reasoning: z.boolean(),
  prompt_caching: z.boolean()
})

const modelPricingSchema = z.object({
  input_per_million_usd: z.number(),
  output_per_million_usd: z.number(),
  cached_input_per_million_usd: z.number().nullable()
})

const modelDescriptorSchema = z.object({
  model_id: z.string().min(1),
  display_name: z.string(),
  context_window_tokens: z.number().int().positive(),
  max_output_tokens: z.number().int().positive(),
  capabilities: modelCapabilitiesSchema,
  tags: z.array(
    z.enum(['reasoning', 'fast', 'code', 'vision', 'long_context', 'cheap'])
  ),
  pricing: modelPricingSchema.nullable()
})

const providerBaseShape = {
  provider_id: z.string().min(1),
  display_name: z.string(),
  enabled: z.boolean(),
  models: z.array(modelDescriptorSchema)
}

const modelProviderSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('mock'),
    ...providerBaseShape,
    latency_ms: z.number().int().min(0),
    simulate_failures: z.boolean()
  }),
  z.object({
    kind: z.literal('openai_compatible'),
    ...providerBaseShape,
    base_url: z.string().min(1),
    api_key_ref: z.string().min(1),
    organization: nullableStringSchema,
    headers: z.record(z.string(), z.string())
  }),
  z.object({
    kind: z.literal('anthropic'),
    ...providerBaseShape,
    base_url: z.string().min(1),
    api_key_ref: z.string().min(1),
    anthropic_version: z.string().min(1),
    headers: z.record(z.string(), z.string())
  })
])

const modelRequestParametersSchema = z.object({
  temperature: z.number().min(0).max(2).nullable(),
  top_p: z.number().min(0).max(1).nullable(),
  max_output_tokens: z.number().int().positive().nullable(),
  stop: z.array(z.string()).nullable(),
  seed: z.number().int().nullable()
})

const modelRouteFallbackSchema = z.object({
  provider_id: z.string().min(1),
  model_id: z.string().min(1),
  parameters: modelRequestParametersSchema.nullable(),
  on: z.array(
    z.enum([
      'rate_limit',
      'timeout',
      'server_error',
      'context_overflow',
      'auth_error'
    ])
  )
})

const modelRouteSchema = z.object({
  route_id: z.string().min(1),
  role: z.enum([
    'plan',
    'code',
    'review',
    'sub_agent',
    'chat',
    'summarize',
    'title'
  ]),
  display_name: z.string(),
  provider_id: z.string().min(1),
  model_id: z.string().min(1),
  parameters: modelRequestParametersSchema,
  fallback: z.array(modelRouteFallbackSchema),
  enabled: z.boolean()
})

const arenaConfigSchema = z.object({
  enabled: z.boolean(),
  mode: z.enum(['parallel', 'sequential']),
  contestants: z.array(
    z.object({
      contestant_id: z.string().min(1),
      label: z.string(),
      route_id: z.string().min(1)
    })
  ),
  judge_route_id: nullableStringSchema
})

export const modelRouterConfigSchema = z.object({
  revision: z.number().int().min(0),
  providers: z.array(modelProviderSchema),
  routes: z.array(modelRouteSchema),
  default_route_id: z.string().min(1),
  role_route_ids: z.record(z.string(), z.string()),
  node_type_overrides: z.record(z.string(), z.string()),
  arena: arenaConfigSchema
})

export const modelConfigUpdateParamsSchema = z.strictObject({
  config: modelRouterConfigSchema,
  expected_revision: z.number().int().min(0).nullable()
})

export const modelInvocationListParamsSchema = z.strictObject({
  task_id: nullableIdSchema,
  limit: z.number().int().positive().max(1000).nullable()
})

export const modelUsageSummaryParamsSchema = z.strictObject({
  task_id: nullableIdSchema,
  group_by: z.enum(['task', 'model', 'provider', 'route', 'day']),
  from: nullableStringSchema,
  to: nullableStringSchema,
  limit: z.number().int().positive().max(500).nullable()
})

export const modelTestConnectionParamsSchema = z.strictObject({
  provider_id: z.string().min(1),
  model_id: nullableStringSchema,
  api_key: nullableStringSchema,
  timeout_ms: z.number().int().min(500).max(60_000).nullable()
})

export const modelApiKeySetParamsSchema = z.strictObject({
  provider_id: z.string().min(1),
  api_key: z.string().min(8).max(4096)
})

export const modelApiKeyDeleteParamsSchema = z.strictObject({
  provider_id: z.string().min(1)
})

export const modelApiKeyStatusParamsSchema = z.strictObject({
  provider_id: nullableIdSchema
})

/* ========================================================================== */
/* Runtime                                                                    */
/* ========================================================================== */

export const runtimeShutdownParamsSchema = z.strictObject({
  force: z.boolean()
})

export const runtimeLogsListParamsSchema = z.strictObject({
  limit: z.number().int().positive().max(500).nullable(),
  level: z.enum(['debug', 'info', 'warn', 'error']).nullable()
})

/* ========================================================================== */
/* Plugin system                                                              */
/* ========================================================================== */

const pluginLifecycleStateSchema = z.enum([
  'registered',
  'loading',
  'active',
  'waiting_dependencies',
  'failed',
  'disabled',
  'unloading'
])

export const pluginListParamsSchema = z.strictObject({
  state: z.array(pluginLifecycleStateSchema).nullable(),
  include_disabled: z.boolean()
})

export const pluginInspectParamsSchema = z.strictObject({
  plugin_id: idSchema
})

export const pluginLoadParamsSchema = z.strictObject({
  module_id: z.string().min(1),
  plugin_id: nullableIdSchema,
  config: jsonObjectSchema.nullable(),
  isolation: z.enum(['in_process', 'guarded'])
})

export const pluginUnloadParamsSchema = z.strictObject({
  plugin_id: idSchema
})

export const pluginLoadBundleParamsSchema = z.strictObject({
  package_dir: z.string().min(1),
  layer_id: nullableStringSchema
})

export const pluginReloadParamsSchema = z.strictObject({
  plugin_id: idSchema,
  config: jsonObjectSchema.nullable()
})

export const pluginEnableParamsSchema = z.strictObject({
  plugin_id: idSchema,
  enabled: z.boolean()
})

export const pluginConfigureParamsSchema = z.strictObject({
  plugin_id: idSchema,
  config: jsonObjectSchema
})

export const pluginCapabilitiesListParamsSchema = z.strictObject({
  plugin_id: nullableIdSchema
})

export const pluginInvokeParamsSchema = z.strictObject({
  text: z.string().min(1),
  plugin_id: nullableIdSchema,
  parameters: jsonObjectSchema.nullable(),
  execute: z.boolean()
})

export const pluginOrchestrateParamsSchema = z.strictObject({
  text: z.string().min(1),
  max_steps: z.number().int().min(1).max(10),
  execute: z.boolean()
})

export const pluginCodegenParamsSchema = z.strictObject({
  prompt: z.string().min(1),
  kind: z.enum(['plugin_skeleton', 'capability', 'hook']),
  plugin_id: nullableIdSchema,
  inject: z.array(z.string())
})

export const pluginCompletionParamsSchema = z.strictObject({
  prefix: z.string(),
  plugin_id: nullableIdSchema,
  limit: z.number().int().positive().max(100)
})

export const pluginBenchmarkParamsSchema = z.strictObject({
  iterations: z.number().int().min(1).max(50),
  plugin_count: z.number().int().min(2).max(64)
})

/* ========================================================================== */
/* MCP                                                                        */
/* ========================================================================== */

export const mcpServerConfigSchema = z.strictObject({
  server_id: z.string().min(1).max(64),
  display_name: z.string().min(1).max(120),
  transport: z.literal('stdio'),
  command: z.string().min(1),
  args: z.array(z.string()),
  env: z.record(z.string(), z.string()),
  cwd: nullableStringSchema,
  enabled: z.boolean(),
  auto_discover_tools: z.boolean(),
  request_timeout_ms: z.number().int().min(1000).max(600_000)
})

export const mcpServerListParamsSchema = z.object({})

export const mcpServerUpsertParamsSchema = z.strictObject({
  config: mcpServerConfigSchema
})

export const mcpServerIdParamsSchema = z.strictObject({
  server_id: z.string().min(1).max(64)
})

export const mcpToolCallParamsSchema = z.strictObject({
  server_id: z.string().min(1).max(64),
  tool_name: z.string().min(1).max(200),
  arguments: jsonObjectSchema,
  task_id: nullableIdSchema,
  timeout_ms: z.number().int().min(1000).max(600_000).nullable()
})

export const mcpCallsListParamsSchema = z.strictObject({
  server_id: z.string().min(1).max(64).nullable(),
  limit: z.number().int().min(1).max(200)
})

/* ========================================================================== */
/* Arena                                                                      */
/* ========================================================================== */

export const arenaStatusParamsSchema = z.object({})

export const arenaRunParamsSchema = z.strictObject({
  prompt: z.string().min(1).max(20_000),
  route_ids: z.array(z.string().min(1)).min(1).max(8),
  judge_route_id: nullableIdSchema,
  max_output_tokens: z.number().int().min(16).max(8192).nullable(),
  temperature: z.number().min(0).max(2).nullable(),
  task_id: nullableIdSchema
})

export const arenaRunsListParamsSchema = z.strictObject({
  limit: z.number().int().min(1).max(100)
})
