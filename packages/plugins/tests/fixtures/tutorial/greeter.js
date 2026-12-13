/**
 * 增强能力接口的最小示例：普通 dsh 插件对象 + `capabilities` 声明。
 * 不依赖任何额外运行时包，宿主按 dsh 规则挂载后即可被自然语言触发。
 */
export const name = 'greeter'

export const capabilities = [
  {
    name: 'greet',
    summary: '按名字生成问候语',
    triggers: ['问候', '打招呼', 'greet'],
    tags: ['demo', 'text'],
    parameters: [
      { name: 'name', type: 'string', required: true, description: '要问候的人' },
      { name: 'excited', type: 'boolean', required: false, default: false },
      { name: 'times', type: 'number', required: false, default: 1 }
    ],
    handler(input) {
      const greeting = `Hello, ${input.name}${input.excited ? '!' : '.'}`
      return { greeting: greeting.repeat(Math.max(1, Number(input.times) || 1)) }
    }
  },
  {
    name: 'count',
    summary: '统计一段文本的词数',
    triggers: ['统计', '词数', 'count words'],
    tags: ['demo', 'text'],
    parameters: [{ name: 'input', type: 'string', required: false, description: '待统计文本' }],
    handler(input) {
      const text = typeof input.input === 'string' ? input.input : ''
      return { words: text.split(/\s+/).filter(Boolean).length }
    }
  }
]

export function apply(ctx) {
  ctx.effect(() => () => {})
}
