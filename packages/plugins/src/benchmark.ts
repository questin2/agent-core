import { Context } from '@deepseek-ai/cordis'
import type {
  PluginBenchmarkCase,
  PluginBenchmarkReport
} from '@agent-demo/protocol'
import { PluginHost } from './runtime/host'
import { average, percentile, round } from './runtime/scheduler'
import { PluginOrchestrator } from './interaction/orchestrator'
import { HeuristicIntentResolver } from './interaction/nlu'

export interface BenchmarkOptions {
  iterations?: number
  plugin_count?: number
}

export interface BenchmarkDeps {
  host: PluginHost
  host_version: string
  workspace_root: string
  logger?: (level: 'debug' | 'info' | 'warn' | 'error', message: string, data?: unknown) => void
}

interface Sample {
  case_id: string
  label: string
  durations: number[]
  /** 每轮迭代完成的工作单位数（插件数 / 调用数 / 编排步数）。 */
  units_per_iteration: number
}

/**
 * 插件子系统基准测试。
 *
 * 基线是"直接 import + ctx.plugin"的顺序加载路径；优化路径是同一份模块经
 * 调度器并发装载。编排对比是同一计划串行执行与无依赖并行的差异。
 * 所有数字都在本进程内实测，不做理论估算。
 */
export class PluginBenchmark {
  private readonly host: PluginHost
  private readonly hostVersion: string
  private readonly workspaceRoot: string
  private readonly log: BenchmarkDeps['logger']

  constructor(deps: BenchmarkDeps) {
    this.host = deps.host
    this.hostVersion = deps.host_version
    this.workspaceRoot = deps.workspace_root
    this.log = deps.logger
  }

  async run(options: BenchmarkOptions = {}): Promise<PluginBenchmarkReport> {
    const iterations = Math.max(1, options.iterations ?? 5)
    const pluginCount = Math.max(2, options.plugin_count ?? 12)
    const samples: Sample[] = []

    samples.push(await this.measureLoadSequential(iterations, pluginCount))
    samples.push(await this.measureLoadParallel(iterations, pluginCount))
    samples.push(await this.measureInvocation(iterations))
    const orchestration = await this.measureOrchestration(iterations)
    samples.push(orchestration.sequential, orchestration.parallel)

    const cases: PluginBenchmarkCase[] = samples.map((sample) => {
      const total = sample.durations.reduce((sum, value) => sum + value, 0)
      return {
        case_id: sample.case_id,
        label: sample.label,
        iterations: sample.durations.length,
        total_ms: round(total),
        p50_ms: percentile(sample.durations, 0.5),
        p95_ms: percentile(sample.durations, 0.95),
        throughput_per_sec:
          total === 0
            ? 0
            : round((sample.durations.length * sample.units_per_iteration) / (total / 1000))
      }
    })

    const sequential = cases.find((item) => item.case_id === 'plugin_load_sequential')
    const parallel = cases.find((item) => item.case_id === 'plugin_load_parallel')
    const orchestrateSequential = cases.find((item) => item.case_id === 'orchestrate_sequential')
    const orchestrateParallel = cases.find((item) => item.case_id === 'orchestrate_parallel')

    const improvements = []
    if (sequential && parallel) {
      improvements.push({
        metric: 'plugin_load_p50_ms',
        baseline_value: sequential.p50_ms,
        optimized_value: parallel.p50_ms,
        improvement_pct: improvement(sequential.p50_ms, parallel.p50_ms)
      })
      improvements.push({
        metric: 'plugin_load_throughput_per_sec',
        baseline_value: sequential.throughput_per_sec,
        optimized_value: parallel.throughput_per_sec,
        improvement_pct: improvement(
          sequential.throughput_per_sec,
          parallel.throughput_per_sec,
          true
        )
      })
    }
    if (orchestrateSequential && orchestrateParallel) {
      improvements.push({
        metric: 'orchestration_p50_ms',
        baseline_value: orchestrateSequential.p50_ms,
        optimized_value: orchestrateParallel.p50_ms,
        improvement_pct: improvement(orchestrateSequential.p50_ms, orchestrateParallel.p50_ms)
      })
    }

    const report: PluginBenchmarkReport = {
      generated_at: new Date().toISOString(),
      suite: 'agent-demo/dsh-plugin-system',
      iterations,
      cases,
      baseline: sequential ? [{ case_id: sequential.case_id, p50_ms: sequential.p50_ms }] : [],
      improvements,
      notes: [
        `插件数量：${pluginCount}；每轮用例迭代 ${iterations} 次。`,
        '基线 load 为顺序 import + ctx.plugin；优化 load 为同一模块经调度器并发装载。',
        '编排基线为按依赖串行执行；优化编排在无 input 依赖时并行执行独立步骤。',
        '编排用例的能力处理器为 no-op，延迟主要反映解析、参数适配与调度开销；' +
          '处理器含真实 I/O 时并行收益更大，亚毫秒场景下并行调度开销可能略高于串行。',
        '所有数值在本机同进程实测，受机器负载影响。'
      ]
    }
    this.log?.('info', 'plugin benchmark finished', { cases: cases.length })
    return report
  }

  private async measureLoadSequential(iterations: number, pluginCount: number): Promise<Sample> {
    const durations: number[] = []
    for (let iteration = 0; iteration < iterations; iteration += 1) {
      const context = new Context()
      const startedAt = performance.now()
      for (let index = 0; index < pluginCount; index += 1) {
        const namespace = (await import(dataUrl(benchPluginSource(index, iteration)))) as Parameters<
          Context['plugin']
        >[0]
        await context.plugin(namespace)
      }
      durations.push(performance.now() - startedAt)
      await context.fiber.dispose()
    }
    return { case_id: 'plugin_load_sequential', label: '顺序加载（基线）', durations, units_per_iteration: pluginCount }
  }

  private async measureLoadParallel(iterations: number, pluginCount: number): Promise<Sample> {
    const durations: number[] = []
    for (let iteration = 0; iteration < iterations; iteration += 1) {
      const host = new PluginHost({
        workspace_root: this.workspaceRoot,
        host_version: this.hostVersion,
        concurrency: 8,
        logger: this.log
      })
      await host.initialize()
      const rows = Array.from({ length: pluginCount }, (_, index) => ({
        row_id: `bench-${iteration}-${index}`,
        module_id: dataUrl(benchPluginSource(index, iteration)),
        config: {},
        has_config: false,
        disabled: false,
        inject: [],
        layer_id: 'benchmark',
        source: '<benchmark>'
      }))
      const startedAt = performance.now()
      await host.loadRows(rows)
      durations.push(performance.now() - startedAt)
      await host.dispose()
    }
    return { case_id: 'plugin_load_parallel', label: '调度并发加载（优化）', durations, units_per_iteration: pluginCount }
  }

  private async measureInvocation(iterations: number): Promise<Sample> {
    const durations: number[] = []
    const host = await this.createCapabilityHost()
    try {
      const capabilities = host.listCapabilities(null)
      const capability = capabilities[0]
      if (!capability) {
        return { case_id: 'capability_invoke', label: '能力调用', durations: [0], units_per_iteration: 1 }
      }
      for (let iteration = 0; iteration < iterations; iteration += 1) {
        const startedAt = performance.now()
        await host.invokeCapability(capability.plugin_id, capability.capability_id, {})
        durations.push(performance.now() - startedAt)
      }
    } finally {
      await host.dispose()
    }
    return { case_id: 'capability_invoke', label: '单能力调用', durations, units_per_iteration: 1 }
  }

  private async measureOrchestration(
    iterations: number
  ): Promise<{ sequential: Sample; parallel: Sample }> {
    const host = await this.createCapabilityHost()
    const orchestrator = new PluginOrchestrator({
      host,
      resolver: new HeuristicIntentResolver()
    })
    const text = 'alpha 然后 beta 然后 gamma'
    const sequential: number[] = []
    const parallel: number[] = []

    try {
      for (let iteration = 0; iteration < iterations; iteration += 1) {
        const startedAt = performance.now()
        await orchestrator.orchestrate(text, true, 6, false)
        sequential.push(performance.now() - startedAt)

        const parallelStart = performance.now()
        await orchestrator.orchestrate(text, true, 6, true)
        parallel.push(performance.now() - parallelStart)
      }
    } finally {
      await host.dispose()
    }

    return {
      sequential: {
        case_id: 'orchestrate_sequential',
        label: '串行编排（基线）',
        durations: sequential,
        units_per_iteration: 3
      },
      parallel: {
        case_id: 'orchestrate_parallel',
        label: '并行编排（优化）',
        durations: parallel,
        units_per_iteration: 3
      }
    }
  }

  private async createCapabilityHost(): Promise<PluginHost> {
    const host = new PluginHost({
      workspace_root: this.workspaceRoot,
      host_version: this.hostVersion,
      concurrency: 4,
      logger: this.log
    })
    await host.initialize()
    await host.loadRows(
      ['alpha', 'beta', 'gamma'].map((name, index) => ({
        row_id: name,
        module_id: dataUrl(capabilityPluginSource(name, index)),
        config: {},
        has_config: false,
        disabled: false,
        inject: [],
        layer_id: 'benchmark',
        source: '<benchmark>'
      }))
    )
    return host
  }
}

function benchPluginSource(index: number, iteration: number): string {
  return `/** bench plugin ${index}/${iteration} */
export const name = 'bench-${index}'
export function apply(ctx) {
  ctx.effect(() => () => {})
}
`
}

function capabilityPluginSource(name: string, index: number): string {
  return `/** bench capability ${name} */
export const name = 'bench-${name}'
export const capabilities = [{
  name: '${name}',
  summary: 'bench capability ${name}',
  triggers: ['${name}', 'bench-${name}'],
  parameters: [],
  handler() { return { ok: true, index: ${index} } }
}]
export function apply() {}
`
}

function dataUrl(source: string): string {
  return `data:text/javascript;base64,${Buffer.from(source, 'utf8').toString('base64')}`
}

function improvement(baseline: number, optimized: number, higherIsBetter = false): number {
  if (baseline <= 0) {
    return 0
  }
  const delta = higherIsBetter
    ? (optimized - baseline) / baseline
    : (baseline - optimized) / baseline
  return round(delta * 100)
}

export function summarizeSamples(samples: number[]): { mean: number; p50: number; p95: number } {
  return {
    mean: average(samples),
    p50: percentile(samples, 0.5),
    p95: percentile(samples, 0.95)
  }
}
