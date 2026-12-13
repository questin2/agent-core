/**
 * 渲染层存活探针：用 CDP 读一眼 DOM，确认「复用 renderer」真的跑起来了，
 * 而不是只开了个空窗口。
 *
 * 依赖启动时注入 WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222。
 * 只读 DOM，不点任何东西，避免动用户桌面。
 */
const endpoint = process.env.CDP_ENDPOINT ?? 'http://127.0.0.1:9222'

async function waitForTarget(timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const list = await fetch(`${endpoint}/json`).then((r) => r.json())
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl)
      if (page) return page
    } catch {
      // 端口还没起来
    }
    await new Promise((r) => setTimeout(r, 500))
  }
  throw new Error('CDP 目标未就绪')
}

const target = await waitForTarget()
const socket = new WebSocket(target.webSocketDebuggerUrl)
await new Promise((resolve, reject) => {
  socket.onopen = resolve
  socket.onerror = reject
})

let nextId = 1
function evaluate(expression) {
  const id = nextId++
  return new Promise((resolve, reject) => {
    const onMessage = (event) => {
      const message = JSON.parse(event.data)
      if (message.id !== id) return
      socket.removeEventListener('message', onMessage)
      if (message.error) reject(new Error(message.error.message))
      else resolve(message.result?.result?.value)
    }
    socket.addEventListener('message', onMessage)
    socket.send(
      JSON.stringify({
        id,
        method: 'Runtime.evaluate',
        params: { expression, returnByValue: true, awaitPromise: true }
      })
    )
  })
}

const probe = await evaluate(`JSON.stringify({
  title: document.title,
  api: typeof window.agentApi,
  rootChildren: document.getElementById('root')?.childElementCount ?? 0,
  statusbar: document.querySelector('.statusbar')?.innerText?.replace(/\\s+/g, ' ').slice(0, 160) ?? null,
  hasThread: !!document.querySelector('.thread-view'),
  hasPanel: !!document.querySelector('.right-panel'),
  crash: !!document.querySelector('.crash-screen'),
  bg: getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()
})`)

console.log(JSON.parse(probe))
socket.close()
