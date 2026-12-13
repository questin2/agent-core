import { Service, type Context } from '@deepseek-ai/cordis'

/**
 * dsh 服务兼容层。
 *
 * dsh 生态插件通过 `inject` 声明服务依赖，并在 `apply` 中调用服务方法。
 * 这里用 Cordis `Service` 提供与 dsh 同名、同形状的最小实现：
 * - 注册即 effect，插件卸载时自动撤销；
 * - 服务形状与 dsh 文档一致，插件代码零修改即可运行；
 * - 未实现的服务不会被伪造：插件停留在 waiting_dependencies，
 *   由宿主以诊断形式暴露缺失依赖。
 */

export interface SessionProjectionDefinition {
  key?: string
  name?: string
  [key: string]: unknown
}

/** `ctx.sessionProjections`：投影注册表（dsh-session-projection 的形状子集）。 */
export class SessionProjectionsService extends Service {
  private readonly definitions = new Map<string, SessionProjectionDefinition>()

  constructor(ctx: Context) {
    super(ctx, 'sessionProjections')
  }

  async register(definition: SessionProjectionDefinition): Promise<void> {
    const key = String(definition.key ?? definition.name ?? `projection-${this.definitions.size}`)
    this.ctx.effect(() => {
      this.definitions.set(key, definition)
      return () => {
        this.definitions.delete(key)
      }
    })
  }

  list(): Array<{ key: string; definition: SessionProjectionDefinition }> {
    return [...this.definitions.entries()].map(([key, definition]) => ({ key, definition }))
  }
}

export interface DshTool {
  name?: string
  description?: string
  parameters?: unknown
  execute?: (input: unknown, context?: unknown) => unknown
  handler?: (input: unknown, context?: unknown) => unknown
  [key: string]: unknown
}

/** `ctx.tools`：工具注册表（dsh-tools 的形状子集）。 */
export class ToolsService extends Service {
  private readonly tools = new Map<string, DshTool>()

  constructor(ctx: Context) {
    super(ctx, 'tools')
  }

  register(tool: DshTool | string, handler?: DshTool['execute']): () => void {
    const normalized: DshTool =
      typeof tool === 'string' ? { name: tool, execute: handler } : tool
    const name = normalized.name ?? `tool-${this.tools.size}`
    let disposed = false
    this.ctx.effect(() => {
      this.tools.set(name, normalized)
      return () => {
        this.tools.delete(name)
      }
    })
    return () => {
      if (disposed) {
        return
      }
      disposed = true
      this.tools.delete(name)
    }
  }

  list(): DshTool[] {
    return [...this.tools.values()]
  }

  get(name: string): DshTool | undefined {
    return this.tools.get(name)
  }

  async invoke(name: string, input: unknown): Promise<unknown> {
    const tool = this.tools.get(name)
    if (!tool) {
      throw new Error(`Unknown tool "${name}"`)
    }
    const execute = tool.execute ?? tool.handler
    if (typeof execute !== 'function') {
      throw new Error(`Tool "${name}" has no execute handler`)
    }
    return execute(input)
  }
}

export interface DshLlmAdapter {
  providerInfo?: (provider: string) => unknown
  listModels?: (provider: string) => Promise<readonly unknown[]> | readonly unknown[]
  stream: (options: unknown) => AsyncIterable<unknown> | Promise<AsyncIterable<unknown>>
}

/** `ctx.llm`：模型适配器注册表（dsh-llm 的形状子集）。 */
export class LlmService extends Service {
  private readonly adapters = new Map<string, DshLlmAdapter>()

  constructor(ctx: Context) {
    super(ctx, 'llm')
  }

  registerAdapter(providers: string | string[], adapter: DshLlmAdapter): () => void {
    const names = Array.isArray(providers) ? providers : [providers]
    this.ctx.effect(() => {
      for (const name of names) {
        this.adapters.set(name, adapter)
      }
      return () => {
        for (const name of names) {
          if (this.adapters.get(name) === adapter) {
            this.adapters.delete(name)
          }
        }
      }
    })
    return () => {
      for (const name of names) {
        if (this.adapters.get(name) === adapter) {
          this.adapters.delete(name)
        }
      }
    }
  }

  listProviders(): string[] {
    return [...this.adapters.keys()]
  }

  getAdapter(provider: string): DshLlmAdapter | undefined {
    return this.adapters.get(provider)
  }

  async listModels(provider: string): Promise<readonly unknown[]> {
    const adapter = this.adapters.get(provider)
    if (!adapter) {
      return []
    }
    return (await adapter.listModels?.(provider)) ?? []
  }

  async stream(provider: string, options: unknown): Promise<unknown[]> {
    const adapter = this.adapters.get(provider)
    if (!adapter) {
      throw new Error(`No adapter registered for provider "${provider}"`)
    }
    const chunks: unknown[] = []
    const iterator = await adapter.stream(options)
    for await (const chunk of iterator) {
      chunks.push(chunk)
    }
    return chunks
  }
}
