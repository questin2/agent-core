import { RPC_ERROR_CODES, type JsonValue } from '@agent-demo/protocol'

/**
 * 通道层结构化错误。
 *
 * 背景：Electron IPC 只能安全透传 `Error.message`，Core 返回的 JSON-RPC
 * 错误码（1009 / 1013 / -32602 等）与 data.reason 会在通道上丢失，
 * 导致前端无法区分“会话失效”“状态冲突”“字段不合法”。
 * 因此主进程统一返回本信封，渲染进程再解包成可判断的错误对象。
 */
export interface RpcEnvelopeError {
  /** JSON-RPC 错误码，可能是负数（协议层）或 1xxx/2xxx/3xxx（业务层）。 */
  code: number
  message: string
  /** Core data.reason，用于区分同码不同因，例如 request_timeout。 */
  reason: string | null
  /** Core data.detail，保持 JSON 可序列化。 */
  data: JsonValue | null
}

export type RpcEnvelope<T> = { ok: true; result: T } | { ok: false; error: RpcEnvelopeError }

/** 默认请求超时；与历史行为保持一致，避免改变既有交互节奏。 */
export const DEFAULT_REQUEST_TIMEOUT_MS = 15_000

/**
 * 方法级超时白名单。
 *
 * 只对“后端确实需要更长时间”的方法放宽，其余保持 15s。
 * 未列出的方法一律走默认值，新增方法不会因为忘记登记而变慢。
 */
export const REQUEST_TIMEOUT_OVERRIDES: Readonly<Record<string, number>> = {
  // 真实网络探测：允许 60s，主进程比 UI 早失败会让用户误判为未执行。
  'model.testConnection': 65_000,
  // 插件基准测试按轮次执行，可能持续数十秒。
  'plugin.benchmark': 120_000,
  // 插件代码生成可能调用外部 CLI。
  'plugin.codegen': 90_000,
  // 真实 Reasoner 单轮对话在长任务上会超过 15s。
  'task.create': 30_000,
  'task.start': 30_000,
  'task.retry': 30_000
}

export function resolveRequestTimeout(method: string): number {
  return REQUEST_TIMEOUT_OVERRIDES[method] ?? DEFAULT_REQUEST_TIMEOUT_MS
}

export interface RpcErrorGuidance {
  /** 面向用户的一句话结论。 */
  title: string
  /** 可执行的下一步建议。 */
  hint: string
  retryable: boolean
}

/**
 * 错误码 → 用户可执行提示。
 * 未登记的错误码回退到 E_RPC_UNKNOWN，不阻断渲染。
 */
const ERROR_GUIDANCE: Readonly<Record<number, RpcErrorGuidance>> = {
  [RPC_ERROR_CODES.taskNotFound]: {
    title: '任务不存在',
    hint: '任务可能已被删除，刷新任务列表后重试。',
    retryable: false
  },
  [RPC_ERROR_CODES.stepNotFound]: {
    title: '步骤不存在',
    hint: '重新加载任务详情以同步最新步骤树。',
    retryable: false
  },
  [RPC_ERROR_CODES.nodeNotFound]: {
    title: '执行节点不存在',
    hint: '重新加载任务详情以同步最新拓扑。',
    retryable: false
  },
  [RPC_ERROR_CODES.artifactNotFound]: {
    title: '产物不存在',
    hint: '刷新产物列表后重试。',
    retryable: false
  },
  [RPC_ERROR_CODES.revisionNotFound]: {
    title: '产物版本不存在',
    hint: '刷新产物列表以获取最新版本。',
    retryable: false
  },
  [RPC_ERROR_CODES.commentNotFound]: {
    title: '评论不存在',
    hint: '评论可能已被删除，刷新评论列表。',
    retryable: false
  },
  [RPC_ERROR_CODES.approvalNotFound]: {
    title: '审批单不存在',
    hint: '刷新审批中心后重试。',
    retryable: false
  },
  [RPC_ERROR_CODES.pauseNotFound]: {
    title: '挂起记录不存在',
    hint: '该节点已恢复执行，刷新任务详情。',
    retryable: false
  },
  [RPC_ERROR_CODES.invalidState]: {
    title: '当前状态不允许该操作',
    hint: '操作可能已提交或任务已结束，刷新任务状态后再决定。',
    retryable: false
  },
  [RPC_ERROR_CODES.forkNotAllowed]: {
    title: '该步骤不支持分叉',
    hint: '换一个已完成步骤，或直接重跑任务。',
    retryable: false
  },
  [RPC_ERROR_CODES.revisionConflict]: {
    title: '配置已被修改',
    hint: '重新拉取最新配置，确认后再保存。',
    retryable: true
  },
  [RPC_ERROR_CODES.coreNotReady]: {
    title: '内核未就绪',
    hint: '等待内核重启完成，或手动重启内核。',
    retryable: true
  },
  [RPC_ERROR_CODES.unauthorized]: {
    title: '会话已失效',
    hint: '重新完成本地认证后重试。',
    retryable: true
  },
  [RPC_ERROR_CODES.engineError]: {
    title: '内核执行失败',
    hint: '查看运行日志与节点错误详情。',
    retryable: true
  },
  [RPC_ERROR_CODES.pluginNotFound]: {
    title: '插件不存在',
    hint: '刷新插件列表后重试。',
    retryable: false
  },
  [RPC_ERROR_CODES.pluginLoadFailed]: {
    title: '插件加载失败',
    hint: '检查插件入口文件与依赖是否完整。',
    retryable: false
  },
  [RPC_ERROR_CODES.pluginIncompatible]: {
    title: '插件版本不兼容',
    hint: '升级插件或调整 dsh 兼容版本。',
    retryable: false
  },
  [RPC_ERROR_CODES.pluginInvocationFailed]: {
    title: '插件调用失败',
    hint: '查看插件日志与返回的错误详情。',
    retryable: true
  },
  [RPC_ERROR_CODES.pluginConflict]: {
    title: '插件冲突',
    hint: '先卸载同名插件再重试。',
    retryable: false
  },
  [RPC_ERROR_CODES.parseError]: {
    title: '请求格式错误',
    hint: '属于通道内部错误，请重试或重启内核。',
    retryable: true
  },
  [RPC_ERROR_CODES.invalidRequest]: {
    title: '非法请求',
    hint: '属于通道内部错误，请重试或重启内核。',
    retryable: false
  },
  [RPC_ERROR_CODES.methodNotFound]: {
    title: '内核不支持该方法',
    hint: '前端与内核版本不一致，请同步升级。',
    retryable: false
  },
  [RPC_ERROR_CODES.invalidParams]: {
    title: '参数不合法',
    hint: '按字段提示修正后重试。',
    retryable: false
  },
  [RPC_ERROR_CODES.internalError]: {
    title: '内核内部错误',
    hint: '查看运行日志定位失败原因。',
    retryable: true
  }
}

export const UNKNOWN_ERROR_GUIDANCE: RpcErrorGuidance = {
  title: '调用失败',
  hint: '刷新后重试，必要时查看运行日志。',
  retryable: true
}

export function describeRpcError(code: number): RpcErrorGuidance {
  return ERROR_GUIDANCE[code] ?? UNKNOWN_ERROR_GUIDANCE
}

interface ResponseErrorLike {
  code: number
  message: string
  data?: unknown
}

function isResponseErrorLike(error: unknown): error is ResponseErrorLike {
  return (
    typeof error === 'object' &&
    error !== null &&
    typeof (error as { code?: unknown }).code === 'number' &&
    typeof (error as { message?: unknown }).message === 'string'
  )
}

function normalizeCoreData(data: unknown): {
  reason: string | null
  detail: JsonValue | null
} {
  if (typeof data !== 'object' || data === null) {
    return { reason: null, detail: null }
  }
  const record = data as Record<string, unknown>
  const reason = typeof record.reason === 'string' ? record.reason : null
  const detail = record.detail
  const serializable =
    detail === undefined || detail === null ? null : (detail as JsonValue)
  return { reason, detail: serializable }
}

/** Core 抛出的 ResponseError → 信封错误，保留 code 与 data.reason。 */
export function toEnvelopeError(error: unknown): RpcEnvelopeError {
  if (isResponseErrorLike(error)) {
    const { reason, detail } = normalizeCoreData(error.data)
    return { code: error.code, message: error.message, reason, data: detail }
  }

  const message = error instanceof Error ? error.message : String(error)

  // 桥接自身超时：Core 可能仍在执行，必须与“业务失败”区分。
  if (/timed out after/i.test(message)) {
    return {
      code: RPC_ERROR_CODES.internalError,
      message,
      reason: 'request_timeout',
      data: null
    }
  }

  // Core 子进程未就绪 / 已退出。
  if (/Core is not ready/i.test(message)) {
    return {
      code: RPC_ERROR_CODES.coreNotReady,
      message,
      reason: 'core_not_ready',
      data: null
    }
  }

  return {
    code: RPC_ERROR_CODES.internalError,
    message,
    reason: 'channel_error',
    data: null
  }
}
