/**
 * spike 验收测量：故意不做成 CI 门禁，只回答四个问题。
 *
 *   1. 冷启动到 Core ready 多少毫秒（进程内计时，从 main 起算）；
 *   2. 空闲内存（主进程 + WebView2 子进程 + core 进程的工作集之和）；
 *   3. 可执行文件体积（安装包体积由 tauri build 的 NSIS 产物另算）；
 *   4. Core 是否真的握手成功（日志里的 core_ready）。
 *
 * 用法：pnpm measure（先 pnpm build:bin）
 */
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const exe = resolve(here, '../src-tauri/target/release/agent-demo-tauri.exe')
const logPath = join(
  process.env.APPDATA ?? '',
  'com.agentcore.desktop.tauri',
  'spike-boot.log'
)

if (!existsSync(exe)) {
  console.error(`[measure] 找不到 ${exe}，先执行 pnpm build:bin`)
  process.exit(1)
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** 主进程 + 全部后代进程的工作集之和：只看主进程会低估一个数量级。 */
function treeWorkingSet(pid) {
  const script = `
$all = Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,WorkingSetSize
$ids = New-Object System.Collections.Generic.HashSet[int]
[void]$ids.Add(${pid})
$changed = $true
while ($changed) {
  $changed = $false
  foreach ($p in $all) {
    if ($ids.Contains([int]$p.ParentProcessId) -and -not $ids.Contains([int]$p.ProcessId)) {
      [void]$ids.Add([int]$p.ProcessId); $changed = $true
    }
  }
}
($all | Where-Object { $ids.Contains([int]$_.ProcessId) } | Measure-Object -Property WorkingSetSize -Sum).Sum
`
  const out = execFileSync('powershell', ['-NoProfile', '-Command', script], {
    encoding: 'utf8'
  }).trim()
  return Number(out) || 0
}

const exeBytes = statSync(exe).size
const child = spawn(exe, [], { stdio: 'ignore' })

try {
  await sleep(7000)
  const samples = []
  for (const wait of [0, 4000, 4000]) {
    if (wait) await sleep(wait)
    if (child.exitCode !== null) break
    samples.push(treeWorkingSet(child.pid))
  }
  const peakMb = samples.length
    ? Math.round(Math.max(...samples) / 1024 / 1024)
    : null

  const lines = existsSync(logPath)
    ? readFileSync(logPath, 'utf8').split(/\r?\n/)
    : []
  const at = (label) => {
    const line = lines.filter((l) => l.includes(label)).pop()
    const match = line?.match(/at (\d+)ms/)
    return match ? Number(match[1]) : null
  }
  const spawnedMs = at('core_spawned')
  const readyMs = at('core_ready')

  console.log('')
  console.log('| 指标 | 数值 | 验收线 |')
  console.log('| --- | --- | --- |')
  console.log(`| 可执行文件 | ${(exeBytes / 1024 / 1024).toFixed(1)} MB | — |`)
  console.log(`| 空闲内存（进程树） | ${peakMb ?? 'n/a'} MB | < 120 MB |`)
  console.log(`| 冷启动 → Core ready | ${readyMs ?? 'n/a'} ms | < 800 ms |`)
  console.log(
    `| spawn → Core ready | ${spawnedMs && readyMs ? readyMs - spawnedMs : 'n/a'} ms | < 200 ms |`
  )
  console.log(
    `| 采样点 | ${samples.map((s) => Math.round(s / 1024 / 1024)).join(' / ') || 'n/a'} MB | — |`
  )
  console.log('')
} finally {
  child.kill()
}
