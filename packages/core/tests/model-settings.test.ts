import { describe, expect, it } from 'vitest'
import { RPC_ERROR_CODES } from '@agent-demo/protocol'
import type { ModelProviderConfig } from '@agent-demo/protocol'
import { AppDatabase } from '../src/db/database'
import { SqliteTaskPersistence } from '../src/db/repositories/sqlite-task-persistence'
import { CoreRpcError } from '../src/jsonrpc/errors'
import { MockEngine, type CoreNotifier } from '../src/engine/mock-engine'

const silentNotify: CoreNotifier = () => {}

function createEngine(fetchImpl?: typeof fetch): { engine: MockEngine } {
  const db = new AppDatabase(':memory:')
  const persistence = new SqliteTaskPersistence(db)
  const engine = new MockEngine({
    notify: silentNotify,
    workspaceRoot: process.cwd(),
    coreVersion: 'test',
    persistence,
    ...(fetchImpl ? { fetchImpl } : {})
  })
  return { engine }
}

async function waitFor(predicate: () => boolean, timeoutMs = 8000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate()) {
      return
    }
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  throw new Error('waitFor timed out')
}

const OPENAI_MODEL = {
  model_id: 'gpt-4o-mini',
  display_name: 'GPT-4o mini',
  context_window_tokens: 128_000,
  max_output_tokens: 4096,
  capabilities: {
    streaming: true,
    tool_calling: true,
    vision: true,
    reasoning: false,
    prompt_caching: true
  },
  tags: ['fast' as const, 'cheap' as const],
  pricing: {
    input_per_million_usd: 0.15,
    output_per_million_usd: 0.6,
    cached_input_per_million_usd: null
  }
}

function addOpenAiProvider(engine: MockEngine, baseUrl: string): void {
  const current = engine.getModelConfig()
  const provider: ModelProviderConfig = {
    kind: 'openai_compatible',
    provider_id: 'openai',
    display_name: 'OpenAI',
    enabled: true,
    base_url: baseUrl,
    api_key_ref: 'keychain:openai',
    organization: null,
    headers: {},
    models: [OPENAI_MODEL]
  }

  engine.updateModelConfig(
    {
      ...current,
      providers: [...current.providers, provider]
    },
    current.revision
  )
}

describe('模型用量与费用聚合', () => {
  it('按模型聚合 token，且无定价的调用不计入 cost_usd', async () => {
    const { engine } = createEngine()
    const detail = engine.createTask({
      prompt: '修改 greet 函数',
      workspace_root: process.cwd(),
      title: null,
      context: null,
      permission_policy: 'auto_safe',
      auto_start: true,
      mock: { step_delay_ms: 5 }
    })
    const taskId = detail.task.task_id

    await waitFor(() => engine.getTask(taskId).task.status === 'completed')

    const invocations = engine.listModelInvocations({ task_id: taskId, limit: null })
      .invocations
    const summary = engine.summarizeModelUsage({
      task_id: taskId,
      group_by: 'model',
      from: null,
      to: null,
      limit: null
    })

    expect(invocations.length).toBeGreaterThan(0)
    expect(summary.group_by).toBe('model')
    expect(summary.totals.invocation_count).toBe(invocations.length)
    expect(summary.totals.total_tokens).toBeGreaterThan(0)
    // Mock 模型的 pricing 为 null：费用必须保持 0，并单独标记为无定价。
    expect(summary.totals.cost_usd).toBe(0)
    expect(summary.totals.unpriced_invocation_count).toBe(invocations.length)
    expect(summary.rows[0]?.key).toBe('mock-reasoner')
    expect(summary.rows[0]?.label).toBe('Mock Reasoner')
  })

  it('支持日期分组与时间窗过滤', async () => {
    const { engine } = createEngine()
    const detail = engine.createTask({
      prompt: '重构 logger',
      workspace_root: process.cwd(),
      title: null,
      context: null,
      permission_policy: 'auto_safe',
      auto_start: true,
      mock: { step_delay_ms: 5 }
    })
    const taskId = detail.task.task_id
    await waitFor(() => engine.getTask(taskId).task.status === 'completed')

    const byDay = engine.summarizeModelUsage({
      task_id: taskId,
      group_by: 'day',
      from: null,
      to: null,
      limit: null
    })
    expect(byDay.rows[0]?.key).toMatch(/^\d{4}-\d{2}-\d{2}$/)

    const outside = engine.summarizeModelUsage({
      task_id: taskId,
      group_by: 'day',
      from: '2000-01-01T00:00:00.000Z',
      to: '2000-01-02T00:00:00.000Z',
      limit: null
    })
    expect(outside.totals.invocation_count).toBe(0)
    expect(outside.rows).toEqual([])
  })

  it('limit 截断分组行数，totals 仍覆盖全部调用', async () => {
    const { engine } = createEngine()
    const first = engine.createTask({
      prompt: '任务一',
      workspace_root: process.cwd(),
      title: null,
      context: null,
      permission_policy: 'auto_safe',
      auto_start: true,
      mock: { step_delay_ms: 5 }
    })
    const second = engine.createTask({
      prompt: '任务二',
      workspace_root: process.cwd(),
      title: null,
      context: null,
      permission_policy: 'auto_safe',
      auto_start: true,
      mock: { step_delay_ms: 5 }
    })
    await waitFor(
      () =>
        engine.getTask(first.task.task_id).task.status === 'completed' &&
        engine.getTask(second.task.task_id).task.status === 'completed'
    )

    const summary = engine.summarizeModelUsage({
      task_id: null,
      group_by: 'task',
      from: null,
      to: null,
      limit: 1
    })
    expect(summary.rows).toHaveLength(1)
    expect(summary.totals.invocation_count).toBeGreaterThan(
      summary.rows[0]?.invocation_count ?? 0
    )
  })

  it('未知 task_id 返回 taskNotFound', () => {
    const { engine } = createEngine()
    expect(() =>
      engine.summarizeModelUsage({
        task_id: 'task_missing',
        group_by: 'task',
        from: null,
        to: null,
        limit: null
      })
    ).toThrowError(/Task not found/)
  })
})

describe('模型 API Key 内存托管', () => {
  it('只回传掩码，删除后立即失效', () => {
    const { engine } = createEngine()
    const apiKey = 'sk-test-1234567890abcdef'

    const status = engine.setModelApiKey({ provider_id: 'mock', api_key: apiKey })
    expect(status.configured).toBe(true)
    expect(status.api_key_ref).toBe('memory:mock')
    expect(status.masked_key).toBe('sk-t...cdef')
    expect(JSON.stringify(status)).not.toContain(apiKey)

    const all = engine.getModelApiKeyStatus({ provider_id: null })
    expect(all.configured_provider_ids).toContain('mock')
    expect(JSON.stringify(all)).not.toContain(apiKey)

    expect(engine.deleteModelApiKey({ provider_id: 'mock' })).toEqual({ deleted: true })
    expect(engine.getModelApiKeyStatus({ provider_id: 'mock' }).keys[0]?.configured).toBe(
      false
    )
    expect(engine.deleteModelApiKey({ provider_id: 'mock' })).toEqual({ deleted: false })
  })

  it('未知 Provider 返回 invalidParams', () => {
    const { engine } = createEngine()

    try {
      engine.setModelApiKey({ provider_id: 'nope', api_key: 'sk-1234567890abcd' })
      throw new Error('should have thrown')
    } catch (error) {
      expect(error).toBeInstanceOf(CoreRpcError)
      expect((error as CoreRpcError).code).toBe(RPC_ERROR_CODES.invalidParams)
    }
  })
})

describe('模型连通性测试', () => {
  it('Mock Provider 不发网络请求直接返回可用', async () => {
    const fetchImpl = (() => {
      throw new Error('mock provider should not call fetch')
    }) as unknown as typeof fetch
    const { engine } = createEngine(fetchImpl)

    const result = await engine.testModelConnection({
      provider_id: 'mock',
      model_id: null,
      api_key: null,
      timeout_ms: null
    })

    expect(result.ok).toBe(true)
    expect(result.endpoint).toBe('mock://local')
    expect(result.http_status).toBeNull()
    expect(result.model_id).toBe('mock-reasoner')
  })

  it('OpenAI 兼容 Provider 命中 /chat/completions 并携带 Key', async () => {
    const calls: Array<{ url: string; headers: Record<string, string>; body: string }> = []
    const fetchImpl = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      calls.push({
        url: String(input),
        headers: (init?.headers ?? {}) as Record<string, string>,
        body: String(init?.body ?? '')
      })
      return new Response('{"id":"ok"}', { status: 200 })
    }) as typeof fetch

    const { engine } = createEngine(fetchImpl)
    addOpenAiProvider(engine, 'https://api.example.com/v1')

    const result = await engine.testModelConnection({
      provider_id: 'openai',
      model_id: 'gpt-4o-mini',
      api_key: 'sk-live-abcdef123456',
      timeout_ms: 3000
    })

    expect(result.ok).toBe(true)
    expect(result.endpoint).toBe('https://api.example.com/v1/chat/completions')
    expect(result.http_status).toBe(200)
    expect(calls).toHaveLength(1)
    expect(calls[0]?.headers.authorization).toBe('Bearer sk-live-abcdef123456')
    expect(calls[0]?.body).toContain('"model":"gpt-4o-mini"')
    expect(JSON.stringify(result)).not.toContain('sk-live-abcdef123456')
  })

  it('401 映射为不可重试的 model.unauthorized', async () => {
    const fetchImpl = (async () =>
      new Response('{"error":{"message":"invalid api key"}}', {
        status: 401
      })) as typeof fetch

    const { engine } = createEngine(fetchImpl)
    addOpenAiProvider(engine, 'https://api.example.com/v1')

    const result = await engine.testModelConnection({
      provider_id: 'openai',
      model_id: null,
      api_key: 'sk-wrong-key-123456',
      timeout_ms: 3000
    })

    expect(result.ok).toBe(false)
    expect(result.http_status).toBe(401)
    expect(result.error?.code).toBe('model.unauthorized')
    expect(result.error?.retryable).toBe(false)
    expect(result.error?.source).toBe('model')
  })

  it('缺少 Key 时直接返回 model.missing_api_key 且不发请求', async () => {
    let called = false
    const fetchImpl = (async () => {
      called = true
      return new Response('{}', { status: 200 })
    }) as unknown as typeof fetch

    const { engine } = createEngine(fetchImpl)
    addOpenAiProvider(engine, 'https://api.example.com/v1')

    const result = await engine.testModelConnection({
      provider_id: 'openai',
      model_id: null,
      api_key: null,
      timeout_ms: 3000
    })

    expect(result.ok).toBe(false)
    expect(result.error?.code).toBe('model.missing_api_key')
    expect(called).toBe(false)
  })

  it('超时被中断并标记为可重试的 model.timeout', async () => {
    const fetchImpl = ((_input: Parameters<typeof fetch>[0], init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new Error('aborted'))
        })
      })) as typeof fetch

    const { engine } = createEngine(fetchImpl)
    addOpenAiProvider(engine, 'https://api.example.com/v1')

    const result = await engine.testModelConnection({
      provider_id: 'openai',
      model_id: null,
      api_key: 'sk-slow-key-1234567',
      timeout_ms: 50
    })

    expect(result.ok).toBe(false)
    expect(result.error?.code).toBe('model.timeout')
    expect(result.error?.retryable).toBe(true)
  })
})
