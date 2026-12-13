// check:primitives 的启动器：跨平台拉起 Electron 跑 design/verify-primitives.cjs。
// 单独包一层是因为某些环境会设 ELECTRON_RUN_AS_NODE=1，那会让 electron.exe
// 退化成纯 Node，require('electron') 直接失败。
// 传 --shot 时改跑 shot-hud.cjs，产出 design/hud-check.png（组件视觉验收）。
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const shot = process.argv.includes('--shot')

const CANDIDATES = [
  'apps/desktop/node_modules/electron/dist/electron.exe', // Windows
  'apps/desktop/node_modules/electron/dist/electron', // macOS / Linux
  'node_modules/electron/dist/electron.exe',
  'node_modules/electron/dist/electron'
]

const bin = CANDIDATES.map((p) => path.join(root, p)).find((p) => existsSync(p))
if (!bin) {
  console.error('未找到 Electron 二进制，先执行 pnpm install')
  process.exit(1)
}

const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE

const child = spawn(
  bin,
  [path.join(here, shot ? 'shot-hud.cjs' : 'verify-primitives.cjs')],
  {
    stdio: 'inherit',
    env
  }
)

child.on('exit', (code) => process.exit(code ?? 1))
