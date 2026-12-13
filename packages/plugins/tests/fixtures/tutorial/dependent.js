/** dsh 官方教程「声明依赖」示例：inject 的服务未就绪时 fiber 保持 PENDING。 */
export const name = 'dependent'
export const inject = ['lateService']

export function apply(ctx) {
  ctx.lateService.ping()
}
