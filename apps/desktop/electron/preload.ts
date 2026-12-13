import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { RpcNotification } from '@agent-demo/protocol'
import {
  IPC_CHANNELS,
  type AgentBridgeApi,
  type CoreBridgeStatus
} from '../shared/ipc'
const api: AgentBridgeApi = {
  request: (method, params) => {
    return ipcRenderer.invoke(IPC_CHANNELS.rpcRequest, method, params)
  },

  onNotification: (listener) => {
    const handler = (
      _event: IpcRendererEvent,
      notification: RpcNotification
    ): void => {
      listener(notification)
    }
    ipcRenderer.on(IPC_CHANNELS.coreNotification, handler)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.coreNotification, handler)
    }
  },

  getCoreStatus: () => {
    return ipcRenderer.invoke(IPC_CHANNELS.coreStatus)
  },

  onCoreStatus: (listener) => {
    const handler = (
      _event: IpcRendererEvent,
      status: CoreBridgeStatus
    ): void => {
      listener(status)
    }
    ipcRenderer.on(IPC_CHANNELS.coreStatusChanged, handler)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.coreStatusChanged, handler)
    }
  },

  restartCore: () => {
    return ipcRenderer.invoke(IPC_CHANNELS.restartCore)
  },

  setModelApiKey: (providerId, apiKey) => {
    return ipcRenderer.invoke(IPC_CHANNELS.secretSet, providerId, apiKey)
  },

  deleteModelApiKey: (providerId) => {
    return ipcRenderer.invoke(IPC_CHANNELS.secretDelete, providerId)
  },

  getModelApiKeyStatus: () => {
    return ipcRenderer.invoke(IPC_CHANNELS.secretStatus)
  }
}

contextBridge.exposeInMainWorld('agentApi', api)
