import type { RpcMethod } from '@agent-demo/protocol'
import type { z } from 'zod'

export interface RouteErrorDoc {
  code: number
  name: string
  description: string
}

export interface RouteResultDoc {
  type: string
  description: string
  example: unknown
}

export interface RouteMeta {
  group: string
  summary: string
  description: string
  auth: boolean
  params: z.ZodTypeAny
  result: RouteResultDoc
  errors: RouteErrorDoc[]
}

/** Record 形式强制每个 RPC 方法都必须有元数据，避免新增方法漏文档。 */
export type RouteManifest = Record<RpcMethod, RouteMeta>
