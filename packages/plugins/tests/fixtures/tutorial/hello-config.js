/** dsh 官方教程「插件配置」示例的 JavaScript 转写：Config schema + 默认值。 */
export const name = 'hello-config'

export const Config = {
  // Schemastery 形状的 Standard Schema：由宿主传给 Cordis 校验。
  '~standard': {
    version: 1,
    vendor: 'agent-demo-fixture',
    validate(value) {
      const input = value && typeof value === 'object' ? value : {}
      return {
        value: {
          greeting: typeof input.greeting === 'string' ? input.greeting : 'Hello',
          retries: typeof input.retries === 'number' ? input.retries : 3
        }
      }
    }
  }
}

export function apply(ctx, config) {
  ctx.effect(() => {
    const timer = setInterval(() => {}, 60_000)
    ctx.logger?.('hello-config')?.debug?.('plugin loaded', config)
    return () => clearInterval(timer)
  })
}
