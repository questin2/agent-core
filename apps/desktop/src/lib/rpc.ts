import type { JsonValue, RpcMethod, RpcParams, RpcResultOf } from '@agent-demo/protocol'
import {
  describeRpcError,
  type RpcEnvelopeError,
  type RpcErrorGuidance
} from '../../shared/rpc-envelope'

/**
 * 渲染进程侧的结构化通道错误。
 *
 * 通道改造前只能拿到 `Error.message`，无法按错误码分支；
 * 现在 code / reason / data 都随信封抵达，UI 可以精确提示与决定是否可重试。
 */
export class AgentRpcError extends Error {
  readonly code: number
  readonly reason: string | null
  readonly data: JsonValue | null
  readonly guidance: RpcErrorGuidance

  constructor(error: RpcEnvelopeError) {
    super(error.message)
    this.name = 'AgentRpcError'
    this.code = error.code
    this.reason = error.reason
    this.data = error.data
    this.guidance = describeRpcError(error.code)
  }

  /** 桥接超时：Core 可能仍在执行，不能当作业务失败处理。 */
  get isTimeout(): boolean {
    return this.reason === 'request_timeout'
  }

  /** 可直接展示的“结论 + 下一步”文案。 */
  get displayMessage(): string {
    return `${this.guidance.title}：${this.message}`
  }
}

/** 唯一允许的 RPC 入口：解包信封，失败时抛出 AgentRpcError。 */
export async function request<M extends RpcMethod>(
  method: M,
  params: RpcParams<M>
): Promise<RpcResultOf<M>> {
  const envelope = await window.agentApi.request(method, params)
  if (envelope.ok) {
    return envelope.result
  }
  throw new AgentRpcError(envelope.error)
}

/** 统一把未知异常转成可展示文案，避免各组件各自猜错误结构。 */
export function describeError(error: unknown): string {
  if (error instanceof AgentRpcError) {
    return error.displayMessage
  }
  return error instanceof Error ? error.message : String(error)
}
