import type {
  CoreHandshake,
  RpcMethod,
  RpcNotification,
  RpcParams,
  RpcResultOf
} from '@agent-demo/protocol'
import type { RpcEnvelope } from './rpc-envelope'

export const IPC_CHANNELS = {
  rpcRequest: 'agent:rpc-request',
  coreNotification: 'agent:core-notification',
  coreStatus: 'agent:core-status',
  coreStatusChanged: 'agent:core-status-changed',
  restartCore: 'agent:restart-core',
  secretSet: 'agent:secret-set',
  secretDelete: 'agent:secret-delete',
  secretStatus: 'agent:secret-status'
} as const

export type CoreConnectionState =
  | 'starting'
  | 'ready'
  | 'restarting'
  | 'crashed'
  | 'stopped'

export interface CoreBridgeStatus {
  state: CoreConnectionState
  pid: number | null
  restart_attempts: number
  last_error: string | null
  handshake: CoreHandshake | null
}

/** 密钥仓库状态；available=false 时说明系统钥匙串不可用，禁止写入。 */
export interface SecretVaultStatus {
  available: boolean
  backend: 'os_keychain' | 'unavailable'
  provider_ids: string[]
}

/** renderer 可见的唯一 Electron 桥 API，禁止暴露 ipcRenderer 原始对象。 */
export interface AgentBridgeApi {
  /**
   * 返回结构化信封而不是直接抛错：
   * IPC 只能透传 message，只有信封能把 code / reason / data 带到渲染进程。
   */
  request<M extends RpcMethod>(
    method: M,
    params: RpcParams<M>
  ): Promise<RpcEnvelope<RpcResultOf<M>>>
  onNotification(listener: (notification: RpcNotification) => void): () => void
  getCoreStatus(): Promise<CoreBridgeStatus>
  onCoreStatus(listener: (status: CoreBridgeStatus) => void): () => void
  restartCore(): Promise<CoreBridgeStatus>
  /**
   * 用系统钥匙串加密保存 API Key，并同步到 Core 内存。
   * renderer 只负责提交明文一次，之后只能读到 provider_ids。
   */
  setModelApiKey(providerId: string, apiKey: string): Promise<SecretVaultStatus>
  deleteModelApiKey(providerId: string): Promise<SecretVaultStatus>
  getModelApiKeyStatus(): Promise<SecretVaultStatus>
}
