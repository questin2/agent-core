import type {
  ArtifactReviewState,
  FileSnapshotEntry,
  ModelDescriptor,
  ModelRouteRole,
  ModelRouterConfig,
  PlanDocument,
  StateSnapshot,
  UnifiedDiff
} from '@agent-demo/protocol'
import { createId, hashString, nowIso } from '../utils/id'

export { DEFAULT_MOCK_OPTIONS } from '../domain/defaults'

export function createDefaultModelRouterConfig(): ModelRouterConfig {
  const capabilities = {
    streaming: true,
    tool_calling: true,
    vision: true,
    reasoning: true,
    prompt_caching: true
  }

  const models: ModelDescriptor[] = [
    {
      model_id: 'mock-reasoner',
      display_name: 'Mock Reasoner',
      context_window_tokens: 200_000,
      max_output_tokens: 8192,
      capabilities,
      tags: ['reasoning', 'code', 'long_context'],
      pricing: null
    }
  ]

  const provider = {
    kind: 'mock' as const,
    provider_id: 'mock',
    display_name: 'Mock Provider',
    enabled: true,
    latency_ms: 120,
    simulate_failures: false,
    models
  }

  const route = (routeId: string, role: ModelRouteRole, displayName: string) => ({
    route_id: routeId,
    role,
    display_name: displayName,
    provider_id: 'mock',
    model_id: 'mock-reasoner',
    parameters: {
      temperature: 0.2,
      top_p: null,
      max_output_tokens: 4096,
      stop: null,
      seed: null
    },
    fallback: [],
    enabled: true
  })

  const routes = [
    route('route-plan', 'plan', '规划 · 推理模型'),
    route('route-code', 'code', '编码 · 主力模型'),
    route('route-review', 'review', '审查 · 交叉验证模型'),
    route('route-chat', 'chat', '对话 · 默认模型'),
    route('route-summarize', 'summarize', '摘要 · 轻量模型'),
    route('route-title', 'title', '标题 · 轻量模型')
  ]

  return {
    revision: 1,
    providers: [provider],
    routes,
    default_route_id: 'route-chat',
    role_route_ids: {
      plan: 'route-plan',
      code: 'route-code',
      review: 'route-review',
      sub_agent: 'route-code',
      chat: 'route-chat',
      summarize: 'route-summarize',
      title: 'route-title'
    },
    node_type_overrides: {},
    arena: {
      enabled: false,
      mode: 'parallel',
      contestants: [],
      judge_route_id: null
    }
  }
}

export function createMockPlan(title: string): PlanDocument {
  const now = nowIso()
  return {
    plan_id: createId('plan'),
    title: `执行计划：${title}`,
    summary: '先分析任务，再派生 Sub-Agent 实施修改，最后生成可审查的 Diff Artifact。',
    revision: 1,
    created_at: now,
    updated_at: now,
    items: [
      {
        item_id: 'item-analyze',
        title: '分析任务与工作区',
        detail: '读取用户目标、上下文与相关文件。',
        status: 'running',
        node_id: null,
        depends_on: []
      },
      {
        item_id: 'item-implement',
        title: '派生 Sub-Agent 实施修改',
        detail: '由子代理执行文件修改，并经过 PermissionGate。',
        status: 'pending',
        node_id: null,
        depends_on: ['item-analyze']
      },
      {
        item_id: 'item-review',
        title: '生成并审查 Diff Artifact',
        detail: '输出可逐行评论的代码差异，等待用户审查。',
        status: 'pending',
        node_id: null,
        depends_on: ['item-implement']
      }
    ]
  }
}

/**
 * 生成用于 UI 审查的 Mock Unified Diff。
 * line_id 约定为 `${side}:${line_number}`，保证同一 revision 内稳定。
 */
/**
 * 将 PlanDocument 渲染为可审查的 Markdown 计划文档。
 * 行数稳定可预测，便于行级评论锚点。
 */
export function renderPlanMarkdown(plan: PlanDocument): string {
  const lines: string[] = [
    `# ${plan.title}`,
    '',
    plan.summary ?? '暂无摘要。',
    '',
    `> revision ${plan.revision} · ${plan.items.length} 个步骤`,
    '',
    '## 执行步骤',
    ''
  ]

  plan.items.forEach((item, index) => {
    const mark = item.status === 'completed' ? 'x' : ' '
    lines.push(`${index + 1}. [${mark}] **${item.title}** \`${item.status}\``)
    if (item.detail) {
      lines.push(`   - ${item.detail}`)
    }
  })

  lines.push(
    '',
    '## 验收标准',
    '',
    '- Diff 可以在 Artifacts 面板逐行评论',
    '- 评论可以打包发回 Agent 发起修订',
    '- 历史 Step 可以回溯并分叉重试',
    ''
  )

  return lines.join('\n')
}

export function createMockDiff(filePath: string, revision: number): UnifiedDiff {
  const isRevised = revision > 1
  const lines = isRevised
    ? [
        {
          line_id: 'new:1',
          kind: 'context' as const,
          old_line_number: 1,
          new_line_number: 1,
          content: 'export function greet(name: string) {'
        },
        {
          line_id: 'new:2',
          kind: 'addition' as const,
          old_line_number: null,
          new_line_number: 2,
          content: '  // Reviewed: keep greeting deterministic.'
        },
        {
          line_id: 'new:3',
          kind: 'addition' as const,
          old_line_number: null,
          new_line_number: 3,
          content: '  const message = `Hello, ${name}`;'
        },
        {
          line_id: 'new:4',
          kind: 'addition' as const,
          old_line_number: null,
          new_line_number: 4,
          content: '  return message.toUpperCase();'
        },
        {
          line_id: 'new:5',
          kind: 'context' as const,
          old_line_number: 2,
          new_line_number: 5,
          content: '}'
        }
      ]
    : [
        {
          line_id: 'new:1',
          kind: 'context' as const,
          old_line_number: 1,
          new_line_number: 1,
          content: 'export function greet(name: string) {'
        },
        {
          line_id: 'old:2',
          kind: 'deletion' as const,
          old_line_number: 2,
          new_line_number: null,
          content: '  return `Hello, ${name}`;'
        },
        {
          line_id: 'new:2',
          kind: 'addition' as const,
          old_line_number: null,
          new_line_number: 2,
          content: '  const message = `Hello, ${name}`;'
        },
        {
          line_id: 'new:3',
          kind: 'addition' as const,
          old_line_number: null,
          new_line_number: 3,
          content: '  return message.toUpperCase();'
        },
        {
          line_id: 'new:4',
          kind: 'context' as const,
          old_line_number: 3,
          new_line_number: 4,
          content: '}'
        }
      ]

  const oldLines = isRevised ? 2 : 3
  const newLines = isRevised ? 5 : 4
  const additions = isRevised ? 3 : 2
  const deletions = 1

  return {
    file_path: filePath,
    old_path: null,
    base_hash: hashString('mock-base-file'),
    target_hash: hashString(`mock-target-file-${revision}`),
    hunks: [
      {
        hunk_id: 'hunk-1',
        old_start: 1,
        old_lines: oldLines,
        new_start: 1,
        new_lines: newLines,
        header: `@@ -1,${oldLines} +1,${newLines} @@`,
        lines
      }
    ],
    stats: {
      additions,
      deletions,
      files_changed: 1
    },
    is_new_file: false,
    is_deleted_file: false,
    truncated: false
  }
}

export function createReviewState(
  status: ArtifactReviewState['status'] = 'in_review'
): ArtifactReviewState {
  return {
    status,
    open_comment_ids: [],
    resolved_comment_ids: [],
    reviewed_at: null,
    reviewed_by: null,
    decision_note: null
  }
}

export function createMockSnapshot(input: {
  taskId: string
  stepId: string
  branchId: string
  workspaceRoot: string
  artifactIds: string[]
  revision: number
}): StateSnapshot {
  const files: FileSnapshotEntry[] = [
    {
      path: 'packages/protocol/src/index.ts',
      change: 'unchanged',
      content_hash: hashString('protocol-v1'),
      size_bytes: 58_210,
      mode: '100644'
    },
    {
      path: 'packages/core/src/engine/mock-engine.ts',
      change: 'modified',
      content_hash: hashString(`core-engine-${input.revision}`),
      size_bytes: 24_100,
      mode: '100644'
    },
    {
      path: 'apps/desktop/src/App.tsx',
      change: input.revision > 0 ? 'modified' : 'unchanged',
      content_hash: hashString(`desktop-app-${input.revision}`),
      size_bytes: 8200,
      mode: '100644'
    }
  ]

  const snapshotHash = hashString(`${JSON.stringify(files)}:${input.stepId}:${input.revision}`)

  return {
    snapshot_hash: snapshotHash,
    task_id: input.taskId,
    step_id: input.stepId,
    branch_id: input.branchId,
    created_at: nowIso(),
    workspace_root: input.workspaceRoot,
    strategy: 'mock',
    file_count: files.length,
    total_bytes: files.reduce((total, file) => total + (file.size_bytes ?? 0), 0),
    files,
    artifact_ids: input.artifactIds,
    note: 'Phase 1 Mock snapshot'
  }
}
