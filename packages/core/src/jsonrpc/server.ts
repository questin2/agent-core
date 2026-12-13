import {
  ResponseError,
  StreamMessageReader,
  StreamMessageWriter,
  createMessageConnection,
  type Logger,
  type MessageConnection
} from 'vscode-jsonrpc/node'
import type {
  NotificationMethod,
  NotificationMethodMap,
  RpcMethod,
  RpcParams,
  RpcResultOf
} from '@agent-demo/protocol'
import { RPC_ERROR_CODES } from '@agent-demo/protocol'
import { CoreRpcError } from './errors'

type AnyHandler = (params: unknown) => unknown

const logger: Logger = {
  error: (message) => process.stderr.write(`[jsonrpc] ${message}\n`),
  warn: (message) => process.stderr.write(`[jsonrpc] ${message}\n`),
  info: (message) => process.stderr.write(`[jsonrpc] ${message}\n`),
  log: (message) => process.stderr.write(`[jsonrpc] ${message}\n`)
}

/**
 * 基于 vscode-jsonrpc 的 stdio JSON-RPC 服务端。
 * 传输帧为 LSP 风格 Content-Length，stdout 只允许协议数据，日志统一走 stderr。
 */
export class JsonRpcServer {
  private readonly connection: MessageConnection
  private readonly handlers = new Map<string, AnyHandler>()
  private closeHandler: (() => void) | null = null

  constructor(input: NodeJS.ReadableStream, output: NodeJS.WritableStream) {
    this.connection = createMessageConnection(
      new StreamMessageReader(input),
      new StreamMessageWriter(output),
      logger
    )

    this.connection.onRequest(async (method: string, params: unknown) => {
      return this.dispatch(method, params)
    })

    this.connection.onClose(() => {
      this.closeHandler?.()
    })
  }

  register<M extends RpcMethod>(
    method: M,
    handler: (params: RpcParams<M>) => RpcResultOf<M> | Promise<RpcResultOf<M>>
  ): void {
    if (this.handlers.has(method)) {
      throw new Error(`Duplicate JSON-RPC handler: ${method}`)
    }
    this.handlers.set(method, handler as unknown as AnyHandler)
  }

  notify<M extends NotificationMethod>(
    method: M,
    params: NotificationMethodMap[M]
  ): Promise<void> {
    return this.connection.sendNotification(method, params)
  }

  onClose(handler: () => void): void {
    this.closeHandler = handler
  }

  listen(): void {
    this.connection.listen()
  }

  dispose(): void {
    this.connection.dispose()
  }

  private async dispatch(method: string, params: unknown): Promise<unknown> {
    const handler = this.handlers.get(method)
    if (!handler) {
      throw new ResponseError(
        RPC_ERROR_CODES.methodNotFound,
        `Unhandled JSON-RPC method: ${method}`
      )
    }

    try {
      return await handler(params)
    } catch (error) {
      if (error instanceof CoreRpcError) {
        throw new ResponseError(error.code, error.message, error.data)
      }
      if (error instanceof ResponseError) {
        throw error
      }
      const message = error instanceof Error ? error.message : 'Unknown Core error'
      process.stderr.write(`[core] handler ${method} failed: ${message}\n`)
      throw new ResponseError(RPC_ERROR_CODES.internalError, message)
    }
  }
}
