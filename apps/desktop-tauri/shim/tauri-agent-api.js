/**
 * 在 Tauri 上重实现 Electron preload 暴露的 `window.agentApi`。
 *
 * 方法名、参数、返回结构逐条对齐 `apps/desktop/shared/ipc.ts` 里的 AgentBridgeApi，
 * 这样渲染层（含 use-agent-session 的 25 个 RPC 动作）一行都不用改。
 *
 * 必须在 renderer 的 module script 之前执行：prepare-web.mjs 会把它插到 <head> 里。
 */
(function () {
  var tauri = window.__TAURI__
  if (!tauri || !tauri.core || !tauri.event) {
    console.error('[tauri-spike] __TAURI__ 未注入，检查 tauri.conf.json 的 withGlobalTauri')
    return
  }

  var invoke = tauri.core.invoke
  var listen = tauri.event.listen
  var unavailable = { available: false, backend: 'unavailable', provider_ids: [] }

  function subscribe(event, listener) {
    var disposed = false
    var unlisten = null
    listen(event, function (payload) {
      if (!disposed) listener(payload.payload)
    }).then(function (fn) {
      unlisten = fn
      if (disposed) fn()
    })
    return function () {
      disposed = true
      if (unlisten) unlisten()
    }
  }

  window.agentApi = {
    request: function (method, params) {
      return invoke('rpc_request', { method: method, params: params == null ? null : params })
    },
    onNotification: function (listener) {
      return subscribe('core://notification', listener)
    },
    getCoreStatus: function () {
      return invoke('core_status')
    },
    onCoreStatus: function (listener) {
      return subscribe('core://status', listener)
    },
    restartCore: function () {
      return invoke('restart_core')
    },
    setModelApiKey: function () {
      return Promise.resolve(unavailable)
    },
    deleteModelApiKey: function () {
      return Promise.resolve(unavailable)
    },
    getModelApiKeyStatus: function () {
      return Promise.resolve(unavailable)
    }
  }
})()
