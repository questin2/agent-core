import { describe, expect, it } from 'vitest'
import {
  artifactCommentCreateParamsSchema,
  createTaskParamsSchema,
  modelConfigUpdateParamsSchema,
  resumeNodeParamsSchema
} from '../src/validation/schemas'

const validCreateTask = {
  title: null,
  prompt: '修改 greet 函数',
  workspace_root: 'G:\\work\\demo',
  context: null,
  permission_policy: 'ask',
  mock: null,
  auto_start: true
}

describe('Zod route param schemas', () => {
  it('accepts a valid task.create payload', () => {
    const parsed = createTaskParamsSchema.safeParse(validCreateTask)
    expect(parsed.success).toBe(true)
  })

  it('rejects empty prompts and invalid permission policies', () => {
    expect(
      createTaskParamsSchema.safeParse({ ...validCreateTask, prompt: '' }).success
    ).toBe(false)
    expect(
      createTaskParamsSchema.safeParse({
        ...validCreateTask,
        permission_policy: 'yolo'
      }).success
    ).toBe(false)
  })

  it('accepts approve/reject/modify resume actions', () => {
    for (const action of [
      { type: 'approve', remember: null },
      { type: 'reject', reason: 'no' },
      {
        type: 'modify',
        modified_params: { path: 'src/app.ts' },
        modified_prompt: '只改 greet',
        reason: 'tweak'
      },
      { type: 'continue' }
    ]) {
      const parsed = resumeNodeParamsSchema.safeParse({
        task_id: 'task_1',
        node_id: 'node_1',
        pause_id: 'pause_1',
        action
      })
      expect(parsed.success).toBe(true)
    }

    expect(
      resumeNodeParamsSchema.safeParse({
        task_id: 'task_1',
        node_id: 'node_1',
        pause_id: 'pause_1',
        action: { type: 'unknown' }
      }).success
    ).toBe(false)
  })

  it('accepts a diff line anchor for artifact comments', () => {
    const parsed = artifactCommentCreateParamsSchema.safeParse({
      artifact_id: 'artifact_1',
      revision_id: 'revision_1',
      body: '建议补充空值保护',
      severity: 'issue',
      anchor: {
        target: 'diff',
        file_path: 'src/app.ts',
        hunk_id: 'hunk-1',
        side: 'new',
        start_line: 2,
        end_line: 3,
        selected_text: 'const message = ...',
        line_ids: ['new:2', 'new:3']
      }
    })
    expect(parsed.success).toBe(true)
  })

  it('validates model router config shape', () => {
    const valid = {
      config: {
        revision: 1,
        providers: [],
        routes: [],
        default_route_id: 'route-chat',
        role_route_ids: {},
        node_type_overrides: {},
        arena: {
          enabled: false,
          mode: 'parallel',
          contestants: [],
          judge_route_id: null
        }
      },
      expected_revision: null
    }

    expect(modelConfigUpdateParamsSchema.safeParse(valid).success).toBe(true)
    expect(
      modelConfigUpdateParamsSchema.safeParse({
        ...valid,
        config: {
          ...valid.config,
          providers: [
            {
              kind: 'unsupported',
              provider_id: 'x',
              display_name: 'x',
              enabled: true,
              models: []
            }
          ]
        }
      }).success
    ).toBe(false)
  })
})
