/**
 * 把 Electron 版已构建的 renderer 复制成 Tauri 的 frontendDist，并做两处改造：
 *
 * 1. 注入 `tauri-agent-api.js`（复刻 window.agentApi），位置必须在 module script 之前；
 * 2. 摘掉 index.html 里的 CSP meta——它没有放行 `http://ipc.localhost`，
 *    会导致 Tauri 的 invoke 被页面 CSP 拦掉。真实迁移时应改写 CSP 而不是删除。
 *
 * 这是生成目录（web/），不是源码；改前端请改 apps/desktop，再重跑本脚本。
 */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const rendererDir = resolve(here, '../../desktop/out/renderer')
const webDir = resolve(here, '../web')
const shimSource = join(here, '../shim/tauri-agent-api.js')

if (!existsSync(join(rendererDir, 'index.html'))) {
  console.error(
    `[prepare-web] 找不到 ${rendererDir}/index.html。\n` +
      '先构建渲染层：pnpm --filter @agent-demo/desktop build'
  )
  process.exit(1)
}

rmSync(webDir, { recursive: true, force: true })
mkdirSync(webDir, { recursive: true })
cpSync(rendererDir, webDir, { recursive: true })
cpSync(shimSource, join(webDir, 'tauri-agent-api.js'))

const indexPath = join(webDir, 'index.html')
let html = readFileSync(indexPath, 'utf8')

const before = html.length
html = html.replace(
  /<meta\s+http-equiv="Content-Security-Policy"[\s\S]*?\/>\s*/i,
  '    <!-- CSP 由 Tauri 侧接管：spike 阶段移除以放行 ipc.localhost -->\n'
)
if (html.length === before) {
  console.warn('[prepare-web] index.html 里没有找到 CSP meta，跳过（构建配置可能变了）')
}

if (!html.includes('</head>')) {
  console.error('[prepare-web] index.html 缺少 </head>，无法注入 shim')
  process.exit(1)
}
html = html.replace(
  '</head>',
  '    <script src="./tauri-agent-api.js"></script>\n  </head>'
)

writeFileSync(indexPath, html)
console.log(`[prepare-web] 已生成 ${webDir}（shim + 去 CSP）`)
