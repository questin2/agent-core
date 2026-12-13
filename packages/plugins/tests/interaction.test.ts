import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { PluginSystem } from '../src'

const fixtures = resolve(import.meta.dirname, 'fixtures')

async function createSystemWithGreeter(): Promise<PluginSystem> {
  const system = await PluginSystem.create({ workspace_root: fixtures, host_version: '0.3.0' })
  const descriptor = await system.load({
    module_id: join(fixtures, 'tutorial', 'greeter.js'),
    plugin_id: 'greeter'
  })
  expect(descriptor.state).toBe('active')
  return system
}

describe('自然语言触发与参数适配', () => {
  it('从自然语言中提取显式参数并执行能力', async () => {
    const system = await createSystemWithGreeter()
    try {
      const result = await system.invoke({
        text: '问候 name=张三 excited=true',
        plugin_id: null,
        parameters: null,
        execute: true
      })

      expect(result.confidence).toBeGreaterThan(0.2)
      expect(result.plan).toHaveLength(1)
      expect(result.executed_steps).toHaveLength(1)
      expect(result.executed_steps[0]?.status).toBe('completed')
      expect(result.error).toBeNull()

      const output = result.executed_steps[0]?.output as { greeting?: string } | null
      expect(output?.greeting).toContain('张三')
      expect(output?.greeting).toContain('!')

      const adaptedName = result.adapted_arguments.find((item) => item.name === 'name')
      expect(adaptedName?.adapted_from).toBe('张三')
      expect(adaptedName?.confidence).toBeGreaterThan(0.6)
    } finally {
      await system.dispose()
    }
  })

  it('execute=false 只返回计划，不产生副作用', async () => {
    const system = await createSystemWithGreeter()
    try {
      const result = await system.invoke({
        text: '问候 name=李四',
        plugin_id: null,
        parameters: null,
        execute: false
      })
      expect(result.plan).toHaveLength(1)
      expect(result.executed_steps).toHaveLength(0)
      expect(result.error).toBeNull()
    } finally {
      await system.dispose()
    }
  })

  it('缺少必填参数时返回可解释错误', async () => {
    const system = await createSystemWithGreeter()
    try {
      const result = await system.invoke({
        text: '问候一下',
        plugin_id: null,
        parameters: null,
        execute: true
      })
      expect(result.error?.code).toBe('MISSING_ARGUMENTS')
      expect(result.error?.detail).toBeTruthy()
    } finally {
      await system.dispose()
    }
  })

  it('显式参数优先于文本与默认值', async () => {
    const system = await createSystemWithGreeter()
    try {
      const result = await system.invoke({
        text: '问候 name=王五 times=2',
        plugin_id: null,
        parameters: { name: '赵六' },
        execute: true
      })
      const output = result.executed_steps[0]?.output as { greeting?: string } | null
      expect(output?.greeting?.startsWith('Hello, 赵六')).toBe(true)
      expect(result.adapted_arguments.find((item) => item.name === 'times')?.value).toBe(2)
    } finally {
      await system.dispose()
    }
  })
})

describe('跨插件智能编排', () => {
  it('把串接目标拆成多步计划并按依赖执行', async () => {
    const system = await createSystemWithGreeter()
    try {
      const result = await system.orchestrate('问候 name=张三 然后 统计 input="hello world"', 6, true)

      expect(result.plan.length).toBeGreaterThanOrEqual(2)
      expect(result.executed_steps.length).toBe(result.plan.length)
      expect(result.executed_steps.every((step) => step.status === 'completed')).toBe(true)
      expect(result.error).toBeNull()
      expect(result.matched.length).toBeGreaterThanOrEqual(2)
    } finally {
      await system.dispose()
    }
  })

  it('无数据依赖时并行执行不改变结果', async () => {
    const system = await createSystemWithGreeter()
    try {
      const sequential = await system.orchestrator.orchestrate('问候 name=张三 然后 统计 input="a b"', true, 6, false)
      const parallel = await system.orchestrator.orchestrate('问候 name=张三 然后 统计 input="a b"', true, 6, true)

      expect(parallel.executed_steps.length).toBe(sequential.executed_steps.length)
      expect(parallel.executed_steps.every((step) => step.status === 'completed')).toBe(true)
    } finally {
      await system.dispose()
    }
  })

  it('没有匹配能力时返回结构化错误', async () => {
    const system = await createSystemWithGreeter()
    try {
      const result = await system.orchestrate('完全无关的请求 zzzz', 6, false)
      expect(result.plan).toHaveLength(0)
      expect(result.error?.code).toBe('NO_MATCH')
    } finally {
      await system.dispose()
    }
  })
})

describe('补全与能力索引', () => {
  it('按前缀补全能力与参数', async () => {
    const system = await createSystemWithGreeter()
    try {
      const capabilities = system.capabilities(null).capabilities
      expect(capabilities.map((capability) => capability.name).sort()).toEqual(['count', 'greet'])

      const completion = system.complete('gre', null, 10)
      expect(completion.source).toBe('registry')
      expect(completion.items.some((item) => item.kind === 'capability')).toBe(true)
      expect(completion.items.some((item) => item.label === 'greet')).toBe(true)

      const argumentCompletion = system.complete('nam', 'greeter', 10)
      expect(argumentCompletion.items.some((item) => item.kind === 'argument')).toBe(true)
    } finally {
      await system.dispose()
    }
  })
})
