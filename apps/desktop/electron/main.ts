import { app, BrowserWindow, ipcMain } from 'electron'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { CoreBridge } from './core-bridge'
import { loadOrCreateCoreToken } from './auth-token'
import { SecretVault } from './secret-vault'
import { IPC_CHANNELS, type CoreBridgeStatus } from '../shared/ipc'
import { toEnvelopeError, type RpcEnvelope } from '../shared/rpc-envelope'
import { RPC_ERROR_CODES, type RpcNotification } from '@agent-demo/protocol'

app.setAppUserModelId('com.agentcore.desktop')

// 仅本地调试/动画审计使用：AGENT_DEBUG_CDP=9222 启动后可通过 CDP 连接渲染进程。
if (process.env.AGENT_DEBUG_CDP) {
  app.commandLine.appendSwitch(
    'remote-debugging-port',
    process.env.AGENT_DEBUG_CDP
  )
}

let mainWindow: BrowserWindow | null = null
let bridge: CoreBridge | null = null
let vault: SecretVault | null = null
let syncedCorePid: number | null = null

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1480,
    height: 940,
    minWidth: 1100,
    minHeight: 720,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#080b10',
    title: 'Agent Demo · Core Bridge',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show()
  })
  mainWindow.on('closed', () => {
    mainWindow = null
  })

  // 渲染层是「文档 + 一堆远程产出的内容」（Diff、产物预览、日志），
  // 任何一处渲染出 <a href="https://…"> 都会让 Electron 新开一个裸窗口，
  // 那个窗口没有 preload、没有 CSP 上下文，等于把浏览器交出去。
  // 这里一律拒绝，需要开外链时走显式的 shell.openExternal。
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

  // 同理：窗口本身不允许离开自己的入口（dev server 或打包后的 index.html）。
  // 少了这条，一次 location.href 赋值就能把整页导航到远程站点，
  // 而 contextIsolation 保护的是 preload 桥，不保护「页面是谁」。
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const devUrl = process.env.ELECTRON_RENDERER_URL
    const allowed =
      devUrl !== undefined
        ? url.startsWith(devUrl)
        : url.startsWith('file://')
    if (!allowed) {
      event.preventDefault()
    }
  })

  // 默认拒绝所有权限申请：这个桌面端不需要摄像头、麦克风、定位、通知。
  // 需要时再按 origin 白名单逐项放开，而不是默认全开。
  mainWindow.webContents.session.setPermissionRequestHandler(
    (_webContents, _permission, callback) => {
      callback(false)
    }
  )

  if (process.env.ELECTRON_RENDERER_URL) {
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

function sendToRenderer(channel: string, payload: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload)
  }
}

function requireVault(): SecretVault {
  if (!vault) {
    throw new Error('Secret vault is not initialized')
  }
  return vault
}

function requireBridge(): CoreBridge {
  if (!bridge) {
    throw new Error('Core bridge is not initialized')
  }
  return bridge
}

/**
 * 把钥匙串里的密钥回灌到 Core 内存。
 * Core 每次重启都会丢失内存副本，因此以 pid 为粒度只回灌一次。
 */
async function syncSecretsToCore(status: CoreBridgeStatus): Promise<void> {
  if (!vault || !bridge || status.state !== 'ready' || status.pid === null) {
    return
  }
  if (syncedCorePid === status.pid) {
    return
  }
  syncedCorePid = status.pid

  for (const { providerId, apiKey } of vault.readAll()) {
    try {
      await bridge.request('model.apiKey.set', {
        provider_id: providerId,
        api_key: apiKey
      })
    } catch (error) {
      // Provider 可能已在配置里删除，回灌失败只记录，不影响启动。
      const message = error instanceof Error ? error.message : String(error)
      process.stderr.write(`[main] failed to restore key for ${providerId}: ${message}\n`)
    }
  }
}

function registerIpcHandlers(): void {
  ipcMain.handle(
    IPC_CHANNELS.rpcRequest,
    async (_event, method: string, params: unknown): Promise<RpcEnvelope<unknown>> => {
      if (!bridge) {
        return {
          ok: false,
          error: {
            code: RPC_ERROR_CODES.coreNotReady,
            message: 'Core bridge is not initialized',
            reason: 'core_not_ready',
            data: null
          }
        }
      }
      try {
        const result = await bridge.requestAny(method, params)
        return { ok: true, result }
      } catch (error) {
        // 统一转成信封：code / reason / data 不再在 IPC 边界丢失。
        return { ok: false, error: toEnvelopeError(error) }
      }
    }
  )

  ipcMain.handle(IPC_CHANNELS.coreStatus, (): CoreBridgeStatus | null => {
    return bridge?.getStatus() ?? null
  })

  ipcMain.handle(IPC_CHANNELS.restartCore, async (): Promise<CoreBridgeStatus> => {
    if (!bridge) {
      throw new Error('Core bridge is not initialized')
    }
    return bridge.restart()
  })

  ipcMain.handle(
    IPC_CHANNELS.secretSet,
    async (_event, providerId: string, apiKey: string) => {
      const secretVault = requireVault()
      if (typeof providerId !== 'string' || typeof apiKey !== 'string' || apiKey.length < 8) {
        throw new Error('Invalid provider id or API key')
      }
      secretVault.set(providerId, apiKey)

      // Core 内存副本用于 model.testConnection；尚未 ready 时等 ready 后统一回灌。
      if (bridge && bridge.getStatus().state === 'ready') {
        await bridge.request('model.apiKey.set', { provider_id: providerId, api_key: apiKey })
      }
      return secretVault.status()
    }
  )

  ipcMain.handle(IPC_CHANNELS.secretDelete, async (_event, providerId: string) => {
    const secretVault = requireVault()
    const deleted = secretVault.delete(providerId)
    if (deleted && bridge && bridge.getStatus().state === 'ready') {
      await bridge.request('model.apiKey.delete', { provider_id: providerId })
    }
    return secretVault.status()
  })

  ipcMain.handle(IPC_CHANNELS.secretStatus, () => {
    return requireVault().status()
  })
}

/**
 * 便携版自带一个可读写的示例工作区：
 * 放在“文档/AgentCore Workspace”，首次启动时写入，已存在则不覆盖。
 * 这样文件树、Diff 与 Mock 执行流在全新机器上也有真实内容可操作。
 */
const PACKAGED_WORKSPACE_SEED: Record<string, string> = {
  'README.md': [
    '# AgentCore Workspace',
    '',
    '这是 Agent Core 便携版自动创建的示例项目。',
    '左侧线程里发起的任务会在这个目录读取文件、生成 Diff 与产物。',
    ''
  ].join('\n'),
  'package.json': JSON.stringify(
    {
      name: 'agentcore-sample',
      version: '0.1.0',
      private: true,
      scripts: { test: 'node --test' }
    },
    null,
    2
  ),
  'src/app.ts': [
    'export function greet(name: string): string {',
    '  return `Hello, ${name}`',
    '}',
    '',
    'export function farewell(name: string): string {',
    '  return `Bye, ${name}`',
    '}',
    ''
  ].join('\n'),
  'src/util.ts': [
    'export function formatList(items: string[]): string {',
    '  return items.join(", ")',
    '}',
    ''
  ].join('\n')
}

function ensurePackagedWorkspace(): string {
  const root = join(app.getPath('documents'), 'AgentCore Workspace')
  for (const [relativePath, content] of Object.entries(PACKAGED_WORKSPACE_SEED)) {
    const target = join(root, relativePath)
    if (existsSync(target)) {
      continue
    }
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, content, 'utf8')
  }
  return root
}

interface RuntimePaths {
  workspaceRoot: string
  coreEntry: string
  coreCwd: string
}

/**
 * 开发态与便携版使用不同的资源位置：
 * - 开发：仓库根 + packages/core/dist/index.js；
 * - 便携版：resources/core/index.cjs（单文件 Core，不依赖 node_modules）。
 *
 * 注意：在部分 Electron + electron-vite 组合下 `app.isPackaged` 会误报为 true，
 * 因此这里以“是否由 electron-vite 注入渲染 URL”与打包资源是否存在为准。
 */
function resolveRuntimePaths(): RuntimePaths {
  const packagedCore = join(process.resourcesPath, 'core', 'index.cjs')
  const devMode =
    Boolean(process.env.ELECTRON_RENDERER_URL) || !existsSync(packagedCore)

  if (devMode) {
    const devRoot = resolve(app.getAppPath(), '../..')
    return {
      workspaceRoot: process.env.AGENT_WORKSPACE_ROOT ?? devRoot,
      coreEntry:
        process.env.AGENT_CORE_ENTRY ??
        resolve(devRoot, 'packages/core/dist/index.js'),
      coreCwd: process.env.AGENT_CORE_CWD ?? devRoot
    }
  }

  const coreDir = join(process.resourcesPath, 'core')
  return {
    workspaceRoot: process.env.AGENT_WORKSPACE_ROOT ?? ensurePackagedWorkspace(),
    coreEntry: process.env.AGENT_CORE_ENTRY ?? packagedCore,
    coreCwd: process.env.AGENT_CORE_CWD ?? coreDir
  }
}

app.whenReady().then(() => {
  const dataDir = app.getPath('userData')
  // 先建仓库再开窗，避免 renderer 早期调用密钥状态命中未初始化。
  vault = new SecretVault(dataDir)

  registerIpcHandlers()
  createWindow()

  const paths = resolveRuntimePaths()
  const workspaceRoot = paths.workspaceRoot
  const coreEntry = paths.coreEntry
  const coreCwd = paths.coreCwd
  const authToken = loadOrCreateCoreToken(dataDir)

  bridge = new CoreBridge({
    coreEntry,
    coreCwd,
    workspaceRoot,
    dataDir,
    authToken,
    onNotification: (notification: RpcNotification) => {
      sendToRenderer(IPC_CHANNELS.coreNotification, notification)
    },
    onStatus: (status: CoreBridgeStatus) => {
      sendToRenderer(IPC_CHANNELS.coreStatusChanged, status)
      void syncSecretsToCore(status)
    }
  })

  bridge.start()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    }
  })
})

app.on('before-quit', () => {
  bridge?.stop()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
