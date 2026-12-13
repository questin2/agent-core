import { mkdirSync, writeFileSync } from 'node:fs'
import { cpus, platform, release } from 'node:os'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PluginSystem } from '../src'

const OUTPUT = fileURLToPath(new URL('../../../docs/PLUGIN_BENCHMARK.md', import.meta.url))

async function main(): Promise<void> {
  const system = await PluginSystem.create({
    workspace_root: process.cwd(),
    host_version: '0.1.0',
    concurrency: 8
  })

  try {
    const report = await system.benchmark.run({ iterations: 5, plugin_count: 12 })
    const lines: string[] = []
    lines.push('# 插件系统性能基准')
    lines.push('')
    lines.push(
      '> 本文件由 `pnpm --filter @agent-demo/plugins bench` 生成，数字为本机同进程实测。'
    )
    lines.push('')
    lines.push('## 环境')
    lines.push('')
    lines.push('| 项 | 值 |')
    lines.push('|---|---|')
    lines.push(`| 生成时间 | ${report.generated_at} |`)
    lines.push(`| Node | ${process.version} |`)
    lines.push(`| 平台 | ${platform()} ${release()} |`)
    lines.push(`| CPU | ${cpus()[0]?.model ?? 'unknown'} |`)
    lines.push(`| 迭代次数 | ${report.iterations} |`)
    lines.push('')
    lines.push('## 用例结果')
    lines.push('')
    lines.push('| 用例 | 说明 | 迭代 | 总耗时 (ms) | p50 (ms) | p95 (ms) | 吞吐 (单位/秒) |')
    lines.push('|---|---|---:|---:|---:|---:|---:|')
    for (const item of report.cases) {
      lines.push(
        `| \`${item.case_id}\` | ${item.label} | ${item.iterations} | ${item.total_ms} | ${item.p50_ms} | ${item.p95_ms} | ${item.throughput_per_sec} |`
      )
    }
    lines.push('')
    lines.push('## 基线与提升')
    lines.push('')
    lines.push('| 指标 | 基线 | 优化后 | 提升 |')
    lines.push('|---|---:|---:|---:|')
    for (const item of report.improvements) {
      lines.push(
        `| ${item.metric} | ${item.baseline_value} | ${item.optimized_value} | ${item.improvement_pct}% |`
      )
    }
    lines.push('')
    lines.push('## 方法说明')
    lines.push('')
    for (const note of report.notes) {
      lines.push(`- ${note}`)
    }
    lines.push('')
    lines.push('## 复现')
    lines.push('')
    lines.push('```sh')
    lines.push('pnpm --filter @agent-demo/plugins bench')
    lines.push('# 或通过 Core RPC 实时运行')
    lines.push('# plugin.benchmark { "iterations": 5, "plugin_count": 12 }')
    lines.push('```')
    lines.push('')

    mkdirSync(dirname(OUTPUT), { recursive: true })
    writeFileSync(OUTPUT, `${lines.join('\n')}\n`, 'utf8')
    process.stdout.write(`Generated ${OUTPUT}\n`)
    process.stdout.write(`${JSON.stringify(report.improvements, null, 2)}\n`)
  } finally {
    await system.dispose()
  }
}

await main()
