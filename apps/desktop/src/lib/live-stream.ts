export interface LiveStreamState {
  nodeId: string
  messageId: string
  text: string
  done: boolean
}

export interface StreamDeltaInput {
  nodeId: string
  messageId: string | null
  /** 同一 message 内的分片序号，用于去重；缺失时无法去重。 */
  chunkIndex: number | null
  delta: string
  done: boolean
}

export interface StreamApplyResult {
  state: LiveStreamState | null
  /** true 表示该分片已处理过，被丢弃。 */
  duplicate: boolean
}

/**
 * 把上游 node.output.delta 合并为一条可渲染的流。
 * 纯函数：seen 集合由调用方持有，便于在 React 中用 ref 保存而不触发重渲染。
 */
export function applyStreamDelta(
  current: LiveStreamState | null,
  input: StreamDeltaInput,
  seen: Set<string>
): StreamApplyResult {
  if (!input.messageId) {
    return { state: current, duplicate: false }
  }

  if (input.chunkIndex !== null) {
    const key = `${input.messageId}:${input.chunkIndex}`
    if (seen.has(key)) {
      return { state: current, duplicate: true }
    }
    seen.add(key)
  }

  if (current && current.messageId === input.messageId) {
    if (!input.delta && !input.done) {
      return { state: current, duplicate: false }
    }
    return {
      state: {
        ...current,
        text: current.text + input.delta,
        done: current.done || input.done
      },
      duplicate: false
    }
  }

  return {
    state: {
      nodeId: input.nodeId,
      messageId: input.messageId,
      text: input.delta,
      done: input.done
    },
    duplicate: false
  }
}
