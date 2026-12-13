/** dsh 官方教程「尝试制造错误」示例：apply 抛异常时必须显式失败。 */
export function apply() {
  throw new Error('apply exploded')
}
