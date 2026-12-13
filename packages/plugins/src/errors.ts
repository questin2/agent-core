/** 插件子系统错误：`code` 稳定可路由，`message` 面向人。 */
export class PluginSystemError extends Error {
  readonly code: PluginErrorCode
  readonly detail: unknown

  constructor(code: PluginErrorCode, message: string, detail?: unknown) {
    super(message)
    this.name = 'PluginSystemError'
    this.code = code
    this.detail = detail ?? null
  }
}

export type PluginErrorCode =
  | 'PLUGIN_NOT_FOUND'
  | 'PLUGIN_LOAD_FAILED'
  | 'PLUGIN_INCOMPATIBLE'
  | 'PLUGIN_INVOCATION_FAILED'
  | 'PLUGIN_CONFLICT'
  | 'PLUGIN_NOT_ACTIVE'
  | 'PLUGIN_MANIFEST_INVALID'

export function describeError(error: unknown): string {
  if (error instanceof Error) {
    return error.stack ?? error.message
  }
  try {
    return JSON.stringify(error)
  } catch {
    return String(error)
  }
}
