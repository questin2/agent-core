import type { AgentBridgeApi } from '../shared/ipc'

declare global {
  interface Window {
    agentApi: AgentBridgeApi
  }
}

export {}
