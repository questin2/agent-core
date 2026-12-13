import type { JsonValue, RpcMethod } from '@agent-demo/protocol'
import { RPC_ERROR_CODES } from '@agent-demo/protocol'
import type { AuthService } from '../auth/auth-service'
import type { RouteHandlerMap } from '../routes/handlers'
import type { RouteManifest } from '../routes/types'
import { CoreRpcError } from './errors'
import type { JsonRpcServer } from './server'

/**
 * JSON-RPC 路由与中间件管线：
 * 1. 认证（auth 中间件）
 * 2. Zod 参数校验（validation 中间件）
 * 3. 业务 handler
 * 4. 统一异常由 JsonRpcServer 转为 JSON-RPC error
 */
export class RpcRouter {
  private readonly server: JsonRpcServer
  private readonly auth: AuthService
  private readonly manifest: RouteManifest
  private readonly handlers: RouteHandlerMap

  constructor(
    server: JsonRpcServer,
    auth: AuthService,
    manifest: RouteManifest,
    handlers: RouteHandlerMap
  ) {
    this.server = server
    this.auth = auth
    this.manifest = manifest
    this.handlers = handlers
  }

  registerAll(): void {
    for (const method of Object.keys(this.manifest) as RpcMethod[]) {
      const meta = this.manifest[method]
      const handler = this.handlers[method]

      this.server.register(method, async (params) => {
        if (meta.auth) {
          this.auth.assertAuthenticated()
        }

        const parsed = meta.params.safeParse(params ?? {})
        if (!parsed.success) {
          throw new CoreRpcError(
            RPC_ERROR_CODES.invalidParams,
            `Invalid params for ${method}`,
            {
              reason: 'validation_failed',
              detail: {
                issues: parsed.error.issues
              } as unknown as JsonValue
            }
          )
        }

        const result = await (handler as (value: unknown) => unknown)(
          parsed.data
        )
        return result as never
      })
    }
  }
}
