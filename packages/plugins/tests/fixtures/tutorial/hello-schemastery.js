/** dsh 官方教程「插件配置」示例：真实 Schemastery Config（由宿主补齐默认值）。 */
import Schema from '@deepseek-ai/schemastery'

export const name = 'hello-schemastery'

export const Config = Schema.object({
  greeting: Schema.string().default('Hello'),
  maxRetries: Schema.number().default(3),
  verbose: Schema.boolean().default(false)
})

export function apply(ctx, config) {
  ctx.effect(() => {
    ctx.logger?.('hello-schemastery')?.info?.('plugin loaded', config)
    return () => {}
  })
}
