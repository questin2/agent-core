import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { AppErrorBoundary, CrashScreen } from './components/AppErrorBoundary'
import './styles.css'

const rootElement = document.getElementById('root')
if (!rootElement) {
  throw new Error('Root element not found')
}

// preload 挂了的特征是 window.agentApi 不存在。此时不要渲染 App：
// 它的第一个 effect 就会调 window.agentApi.onCoreStatus 并同步抛错，
// 结果是一屏纯黑 + 一条只有开发者工具里看得到的报错。
const bridgeReady = typeof window.agentApi !== 'undefined'

createRoot(rootElement).render(
  <StrictMode>
    {bridgeReady ? (
      <AppErrorBoundary>
        <App />
      </AppErrorBoundary>
    ) : (
      <CrashScreen
        kind="bridge"
        message="window.agentApi is undefined · preload 未注入（检查 preload/index.js 是否产出、contextIsolation 是否被改动）"
      />
    )}
  </StrictMode>
)
