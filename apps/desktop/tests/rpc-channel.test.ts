import { describe, expect, it } from 'vitest'
import { RPC_ERROR_CODES } from '@agent-demo/protocol'
import {
  DEFAULT_REQUEST_TIMEOUT_MS,
  describeRpcError,
  resolveRequestTimeout,
  toEnvelopeError,
  UNKNOWN_ERROR_GUIDANCE,
  type RpcEnvelope
} from '../shared/rpc-envelope'
import { AgentRpcError, request } from '../src/lib/rpc'

describe('通道层 · 超时白名单', () => {
  it('未登记的方法使用默认超时', () => {
    expect(resolveRequestTimeout('task.get')).toBe(DEFAULT_REQUEST_TIMEOUT_MS)
    expect(resolveRequestTimeout('workspace.tree')).toBe(DEFAULT_REQUEST_TIMEOUT_MS)
  })

  it('长任务方法放宽超时，且不少于默认值', () => {
    expect(resolveRequestTimeout('model.testConnection')).toBeGreaterThan(
      DEFAULT_REQUEST_TIMEOUT_MS
    )
    expect(resolveRequestTimeout('plugin.benchmark')).toBeGreaterThan(
      resolveRequestTimeout('model.testConnection')
    )
    for (const method of ['plugin.codegen', 'task.create', 'task.retry']) {
      expect(resolveRequestTimeout(method)).toBeGreaterThanOrEqual(DEFAULT_REQUEST_TIMEOUT_MS)
    }
  })
})

describe('通道层 · 错误信封', () => {
  it('保留 Core 的 code、reason 与 detail', () => {
    const error = toEnvelopeError({
      code: RPC_ERROR_CODES.invalidParams,
      message: 'unknown_line_ids: new:99',
      data: { reason: 'unknown_line_ids', detail: { line_ids: ['new:99'] }, task_id: 't1' }
    })

    expect(error.code).toBe(RPC_ERROR_CODES.invalidParams)
    expect(error.reason).toBe('unknown_line_ids')
    expect(error.data).toEqual({ line_ids: ['new:99'] })
    expect(error.message).toContain('unknown_line_ids')
  })

  it('桥接超时映射为 request_timeout，便于 UI 提示“可能仍在执行”', () => {
    const error = toEnvelopeError(new Error('Core request timed out after 15000ms: task.get'))
    expect(error.code).toBe(RPC_ERROR_CODES.internalError)
    expect(error.reason).toBe('request_timeout')
  })

  it('内核未就绪映射为 1012', () => {
    const error = toEnvelopeError(new Error('Core is not ready (state=starting)'))
    expect(error.code).toBe(RPC_ERROR_CODES.coreNotReady)
    expect(error.reason).toBe('core_not_ready')
  })

  it('未知异常也能得到可展示的信封，不抛二次错误', () => {
    const error = toEnvelopeError('boom')
    expect(error.code).toBe(RPC_ERROR_CODES.internalError)
    expect(error.reason).toBe('channel_error')
    expect(error.message).toBe('boom')
  })

  it('没有 data 的 ResponseError 不产生 undefined 字段', () => {
    const error = toEnvelopeError({ code: RPC_ERROR_CODES.taskNotFound, message: 'not found' })
    expect(error.reason).toBeNull()
    expect(error.data).toBeNull()
  })
})

describe('通道层 · 错误码映射', () => {
  it('1024 冲突类错误给出可重试提示', () => {
    const guidance = describeRpcError(RPC_ERROR_CODES.revisionConflict)
    expect(guidance.retryable).toBe(true)
    expect(guidance.hint).toContain('重新拉取')
  })

  it('状态冲突与鉴权失效都有独立文案', () => {
    expect(describeRpcError(RPC_ERROR_CODES.invalidState).title).toContain('状态')
    expect(describeRpcError(RPC_ERROR_CODES.unauthorized).title).toContain('会话')
  })

  it('未登记错误码回退到统一提示', () => {
    expect(describeRpcError(999_999)).toEqual(UNKNOWN_ERROR_GUIDANCE)
  })
})

describe('通道层 · 渲染侧解包', () => {
  function installBridge(response: RpcEnvelope<unknown>): void {
    ;(globalThis as unknown as { window: unknown }).window = {
      agentApi: {
        request: async () => response
      }
    }
  }

  it('成功信封直接返回 result', async () => {
    installBridge({ ok: true, result: { tasks: [] } })
    await expect(
      request('task.list', { workspace_root: null, status: null, limit: 10, cursor: null })
    ).resolves.toEqual({ tasks: [] })
  })

  it('失败信封抛出带 code / reason / guidance 的结构化错误', async () => {
    installBridge({
      ok: false,
      error: {
        code: RPC_ERROR_CODES.invalidState,
        message: 'Task is already completed',
        reason: 'task_terminal',
        data: null
      }
    })

    const error = await request('task.cancel', { task_id: 't1', reason: null }).catch(
      (caught: unknown) => caught
    )

    expect(error).toBeInstanceOf(AgentRpcError)
    const rpcError = error as AgentRpcError
    expect(rpcError.code).toBe(RPC_ERROR_CODES.invalidState)
    expect(rpcError.reason).toBe('task_terminal')
    expect(rpcError.isTimeout).toBe(false)
    expect(rpcError.displayMessage).toContain('当前状态不允许该操作')
  })

  it('超时可被 UI 识别，不误判为业务失败', async () => {
    installBridge({
      ok: false,
      error: {
        code: RPC_ERROR_CODES.internalError,
        message: 'Core request timed out after 15000ms: task.get',
        reason: 'request_timeout',
        data: null
      }
    })

    const error = (await request('task.get', { task_id: 't1' }).catch(
      (caught: unknown) => caught
    )) as AgentRpcError
    expect(error.isTimeout).toBe(true)
  })
})

describe('通道层 · 稳定性回归', () => {
  it('批量转换 20000 次错误信封不出现异常或明显退化', () => {
    const started = Date.now()
    for (let index = 0; index < 20_000; index += 1) {
      const envelope = toEnvelopeError({
        code: index % 2 === 0 ? RPC_ERROR_CODES.invalidState : RPC_ERROR_CODES.unauthorized,
        message: `probe-${index}`,
        data: { reason: 'probe', detail: { index } }
      })
      if (envelope.code === 0) {
        throw new Error('unexpected code')
      }
    }
    // 纯内存转换，阈值放宽到 2s 以避免 CI 抖动误报。
    expect(Date.now() - started).toBeLessThan(2_000)
  })
})
