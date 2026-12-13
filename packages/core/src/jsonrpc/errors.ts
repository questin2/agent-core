import type { RpcErrorData } from '@agent-demo/protocol'
import { RPC_ERROR_CODES } from '@agent-demo/protocol'

export class CoreRpcError extends Error {
  readonly code: number
  readonly data: Partial<RpcErrorData>

  constructor(code: number, message: string, data: Partial<RpcErrorData> = {}) {
    super(message)
    this.name = 'CoreRpcError'
    this.code = code
    this.data = data
  }
}

export function taskNotFound(taskId: string): CoreRpcError {
  return new CoreRpcError(RPC_ERROR_CODES.taskNotFound, `Task not found: ${taskId}`, {
    task_id: taskId,
    reason: 'task_not_found'
  })
}

export function stepNotFound(stepId: string): CoreRpcError {
  return new CoreRpcError(RPC_ERROR_CODES.stepNotFound, `Step not found: ${stepId}`, {
    step_id: stepId,
    reason: 'step_not_found'
  })
}

export function nodeNotFound(nodeId: string): CoreRpcError {
  return new CoreRpcError(RPC_ERROR_CODES.nodeNotFound, `Node not found: ${nodeId}`, {
    node_id: nodeId,
    reason: 'node_not_found'
  })
}

export function artifactNotFound(artifactId: string): CoreRpcError {
  return new CoreRpcError(RPC_ERROR_CODES.artifactNotFound, `Artifact not found: ${artifactId}`, {
    reason: 'artifact_not_found'
  })
}

export function revisionNotFound(revisionId: string): CoreRpcError {
  return new CoreRpcError(RPC_ERROR_CODES.revisionNotFound, `Artifact revision not found: ${revisionId}`, {
    reason: 'revision_not_found'
  })
}

export function commentNotFound(commentId: string): CoreRpcError {
  return new CoreRpcError(RPC_ERROR_CODES.commentNotFound, `Review comment not found: ${commentId}`, {
    reason: 'comment_not_found'
  })
}

export function invalidState(message: string, taskId?: string): CoreRpcError {
  return new CoreRpcError(RPC_ERROR_CODES.invalidState, message, {
    task_id: taskId ?? null,
    reason: 'invalid_state'
  })
}

export function invalidParams(message: string, reason = 'invalid_params'): CoreRpcError {
  return new CoreRpcError(RPC_ERROR_CODES.invalidParams, message, { reason })
}

export function forkNotAllowed(message: string, stepId?: string): CoreRpcError {
  return new CoreRpcError(RPC_ERROR_CODES.forkNotAllowed, message, {
    step_id: stepId ?? null,
    reason: 'fork_not_allowed'
  })
}
