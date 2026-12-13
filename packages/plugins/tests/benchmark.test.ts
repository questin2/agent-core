import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { PluginSystem } from '../src'

const fixtures = resolve(import.meta.dirname, 'fixtures')

describe('性能基准', () => {
  it('输出加载吞吐、调用延迟与编排对比指标', async () => {
    const system = await PluginSystem.create({
      workspace_root: fixtures,
      host_version: '0.3.0',
      concurrency: 8
    })
    try {
      const report = await system.benchmark.run({ iterations: 2, plugin_count: 6 })

      expect(report.cases.map((item) => item.case_id)).toEqual([
        'plugin_load_sequential',
        'plugin_load_parallel',
        'capability_invoke',
        'orchestrate_sequential',
        'orchestrate_parallel'
      ])

      for (const item of report.cases) {
        expect(Number.isFinite(item.p50_ms)).toBe(true)
        expect(item.total_ms).toBeGreaterThan(0)
        expect(item.throughput_per_sec).toBeGreaterThan(0)
      }

      const loadP50 = report.improvements.find((item) => item.metric === 'plugin_load_p50_ms')
      expect(loadP50).toBeTruthy()
      expect(Number.isFinite(loadP50?.improvement_pct)).toBe(true)

      expect(report.baseline[0]?.case_id).toBe('plugin_load_sequential')
      expect(report.notes.length).toBeGreaterThan(0)
    } finally {
      await system.dispose()
    }
  })
})
