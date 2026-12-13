import type { AgentError, JsonObject } from '@agent-demo/protocol'

/**
 * Reasoner 沙箱级别，语义对齐 codex CLI 的 `--sandbox`：
 * 第一阶段只开放 read-only，写入能力需等 S4 受控写入落地后显式开启。
 */
export type ReasonerSandbox = 'read-only' | 'workspace-write' | 'danger-full-access'

export interface ReasonerRequest {
  task_id: string
  /** 用户原始目标，非模板拼接。 */
  prompt: string
  /** Agent 的工作根目录，必须是真实存在的绝对路径。 */
  cwd: string
  sandbox: ReasonerSandbox
  /** null 表示使用 CLI 默认模型。 */
  model: string | null
  /** 续接已有会话；null 表示新建会话。 */
  session_id: string | null
  timeout_ms: number
  signal: AbortSignal
}

export interface ReasonerFileChange {
  path: string
  kind: string
}

/**
 * Reasoner 输出的归一化事件。
 * 这里是 Agent-Core 的内部语言，绝不把 CLI 原始事件直接透传给协议层。
 */
export type ReasonerEvent =
  | { type: 'session.started'; session_id: string }
  | { type: 'turn.started' }
  | { type: 'message.delta'; text: string }
  | { type: 'message.completed'; text: string }
  | { type: 'reasoning'; text: string }
  | { type: 'command.started'; call_id: string; command: string }
  | {
      type: 'command.completed'
      call_id: string
      command: string
      exit_code: number | null
      output: string
      ok: boolean
    }
  | { type: 'file.change'; call_id: string; changes: ReasonerFileChange[] }
  | { type: 'tool.item'; call_id: string; tool_name: string; item: JsonObject }
  | { type: 'notice'; message: string; retryable: boolean }
  | { type: 'completed'; text: string | null }
  | { type: 'failed'; error: AgentError }

export interface ReasonerDescription {
  id: string
  /** 二进制/后端是否真实可用，UI 用它决定是否给出 Mock/Live 标记。 */
  available: boolean
  version: string | null
  compat_version: string | null
  detail: string | null
}

export interface Reasoner {
  readonly id: string
  describe(): Promise<ReasonerDescription>
  run(request: ReasonerRequest): AsyncGenerator<ReasonerEvent, void, void>
}
