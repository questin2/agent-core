import type {
  FileApprovalRecord,
  ModelRouterConfig,
  PermissionConfig,
  TopologyEvent
} from '@agent-demo/protocol'
import type { TaskRecord } from './task-record'

export interface PersistedCoreConfig {
  modelRouter: ModelRouterConfig | null
  permission: PermissionConfig | null
}

export interface LoadedCoreState {
  tasks: TaskRecord[]
  config: PersistedCoreConfig | null
}

/**
 * Core 内核唯一的数据访问端口。
 * MockEngine 只依赖该接口，不感知 SQLite / SQL / 迁移细节。
 */
export interface TaskPersistence {
  loadAll(): LoadedCoreState
  saveTask(task: TaskRecord): void
  deleteTask(taskId: string): void
  /**
   * 从持久化存储读取 sequence 大于 sinceSequence 的事件，按 sequence 升序。
   * limit 为 null 时返回全部；用于 Core 重启或 renderer 重连后的状态重建。
   */
  readEvents(taskId: string, sinceSequence: number, limit: number | null): TopologyEvent[]
  /**
   * 跨任务按写入顺序读取事件，用于断线重连后的增量补发。
   * taskId 为 null 时返回所有任务的事件。
   */
  readAllEvents(taskId: string | null, limit: number): TopologyEvent[]
  saveModelRouterConfig(config: ModelRouterConfig): void
  savePermissionConfig(config: PermissionConfig): void
  /** 文件级审批单（不阻塞执行链，按任务/文件归档）。 */
  loadFileApprovals(): FileApprovalRecord[]
  saveFileApproval(record: FileApprovalRecord): void
  close(): void
}
