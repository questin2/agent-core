import Schema from '@deepseek-ai/schemastery'
import type { Context } from '@deepseek-ai/cordis'

export const name = 'example-hello'

export interface Config {
  greeting: string
  maxRetries: number
}

export const Config: Schema<Config> = Schema.object({
  greeting: Schema.string().default('Hello').description('问候语前缀'),
  maxRetries: Schema.number().default(3).description('重试次数')
})

export const capabilities = [
  {
    name: 'greet',
    summary: '按名字生成问候语',
    triggers: ['问候', '打招呼', 'greet'],
    tags: ['example', 'text'],
    parameters: [
      {
        name: 'name',
        type: 'string' as const,
        required: true,
        description: '要问候的人'
      },
      {
        name: 'times',
        type: 'number' as const,
        required: false,
        default: 1,
        description: '重复次数'
      }
    ],
    handler(
      input: Record<string, unknown>,
      context: { logger: (message: string, data?: unknown) => void }
    ) {
      const target = typeof input.name === 'string' ? input.name : 'world'
      const times = Math.max(1, Number(input.times) || 1)
      const greeting = `Hello, ${target}.`
      context.logger('greet capability invoked', { target, times })
      return { greeting: greeting.repeat(times), times }
    }
  }
]

export function apply(ctx: Context, config: Config): void {
  ctx.effect(() => {
    const logger = ctx.logger(name)
    logger.info('example plugin loaded', {
      greeting: config.greeting,
      maxRetries: config.maxRetries
    })
    return () => logger.info('example plugin disposed')
  })
}
