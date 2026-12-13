# 数据库设计

> 引擎：SQLite（Node 内置 `node:sqlite`）。建表 SQL 的唯一真实源是 `packages/core/src/db/migrations.ts`，本文档描述设计意图与字段约定。

## 1. 设计原则

1. **可查询字段列化**：ID、状态、类型、时间、归属关系使用独立列并建索引。
2. **嵌套协议对象 JSON 化**：Plan、ToolCall、Diff、评论锚点、审批预览等使用 `*_json TEXT`，避免为每种事件 payload 建表。
3. **外键级联**：所有任务子实体 `ON DELETE CASCADE`，删除 Task 时一次清理。
4. **迁移不可变**：已发布迁移不修改，新增变更追加版本号。
5. **幂等写入**：事件按 `(task_id, sequence)` 唯一；快照按 `snapshot_hash` upsert。
6. **WAL + 外键**：`journal_mode=WAL`、`foreign_keys=ON`、`busy_timeout=5000`。

## 2. 实体关系

```mermaid
erDiagram
  tasks ||--o{ task_branches : contains
  tasks ||--o{ steps : contains
  tasks ||--o{ topology_nodes : contains
  tasks ||--o{ topology_edges : contains
  tasks ||--o{ topology_events : emits
  tasks ||--o{ artifacts : produces
  artifacts ||--o{ artifact_revisions : has
  artifact_revisions ||--o{ review_comments : anchors
  review_comments ||--o{ review_replies : threads
  artifacts ||--o{ artifact_submissions : reviewed_by
  tasks ||--o{ model_invocations : records
  tasks ||--o{ pending_permissions : waits
  tasks ||--o{ approval_history : audits
  tasks ||--o{ file_approvals : manages
  tasks ||--o{ breakpoints : configures
  tasks ||--o{ state_snapshots : checkpoints
  mcp_servers ||--o{ mcp_calls : audits
```

## 3. 表结构

| 表 | 主键 | 关键列 | JSON 列 | 说明 |
|---|---|---|---|---|
| `schema_migrations` | `version` | `name`, `applied_at` | — | 迁移版本记录 |
| `tasks` | `task_id` | `title`, `status`, `workspace_root`, `permission_policy`, `active_branch_id`, `active_step_id`, `root_step_id`, `engine`, `snapshot_revision`, `created_at`, `updated_at` | `active_model_json`, `mock_options_json` | Task 聚合根 / 会话 |
| `task_branches` | `branch_id` | `task_id`, `name`, `parent_branch_id`, `forked_from_step_id`, `parallel_group_id`, `head_step_id`, `status`, `created_reason`, `note`, `created_at` | — | 分支与并行组 |
| `steps` | `step_id` | `task_id`, `parent_step_id`, `branch_id`, `fork_from_step_id`, `topology_node_id`, `kind`, `title`, `status`, `state_snapshot_hash`, `created_at`, `updated_at`, `started_at`, `completed_at` | `messages_json`, `context_json`, `model_json`, `error_json`, `metrics_json`, `topology_snapshot_json`, `step_artifacts_json` | 不可变 Step 时间轴节点 |
| `topology_nodes` | `node_id` | `task_id`, `branch_id`, `step_id`, `parent_node_id`, `node_type`, `status`, `title`, `summary`, `created_at`, `updated_at`, `started_at`, `completed_at` | `progress_json`, `pause_json`, `error_json`, `artifact_ids_json`, `agent_json`, `plan_json`, `tool_call_json`, `review_json`, `hook_json`, `model_json` | 拓扑执行节点 |
| `topology_edges` | `edge_id` | `task_id`, `from_node_id`, `to_node_id`, `kind`, `label` | — | parent/dependency/retry/fork 边 |
| `topology_events` | `event_id` | `task_id`, `sequence`, `branch_id`, `step_id`, `node_id`, `parent_node_id`, `node_type`, `status`, `kind`, `timestamp` | `payload_json` | 事件回放流，`(task_id, sequence)` 唯一 |
| `artifacts` | `artifact_id` | `task_id`, `branch_id`, `step_id`, `node_id`, `kind`, `title`, `file_path`, `language`, `origin`, `review_status`, `current_revision_id`, `created_at`, `updated_at` | `revision_ids_json`, `tags_json` | 可审查产物，单文件粒度 |
| `artifact_revisions` | `revision_id` | `artifact_id`, `revision_number`, `parent_revision_id`, `created_by_step_id`, `title`, `summary`, `created_at` | `body_json`, `review_json`, `model_json` | Diff / 文档 / 二进制正文 |
| `review_comments` | `comment_id` | `artifact_id`, `revision_id`, `status`, `severity`, `created_at`, `updated_at` | `anchor_json`, `author_json`, `body` | 行级/文档式评论 |
| `review_replies` | `reply_id` | `comment_id`, `created_at` | `body`, `author_json` | 评论回复 |
| `artifact_submissions` | `submission_id` | `task_id`, `artifact_id`, `revision_id`, `intent`, `instruction`, `status`, `created_at`, `resulting_step_id` | `comment_ids_json`, `comments_json` | 一键打包发回 Agent 的提交快照 |
| `model_invocations` | `invocation_id` | `task_id`, `step_id`, `node_id`, `route_id`, `provider_id`, `model_id`, `status`, `started_at`, `completed_at` | `usage_json`, `error_json` | 模型调用记录与 token 用量 |
| `pending_permissions` | `approval_id` | `task_id`, `step_id`, `node_id`, `pause_id`, `policy`, `proposed_verdict`, `reason`, `requested_at`, `expires_at` | `action_json`, `preview_json` | 待审批门禁 |
| `approval_history` | `approval_id` | `task_id`, `step_id`, `node_id`, `policy`, `verdict`, `decided_by`, `decided_at`, `note` | `action_json`, `modified_action_json` | 审批审计 |
| `file_approvals` | `approval_id` | `task_id`, `file_path`, `artifact_id`, `revision_id`, `action_type`, `risk`, `reason`, `status`, `requested_by`, `requested_at`, `decided_at`, `decided_by`, `decision_note` | `diff_stats_json` | 文件级审批单（不阻塞执行链） |
| `breakpoints` | `breakpoint_id` | `task_id`, `enabled`, `created_at` | `target_json`, `note` | 节点级断点 |
| `state_snapshots` | `snapshot_hash` | `task_id`, `step_id`, `branch_id`, `created_at`, `workspace_root`, `strategy`, `file_count`, `total_bytes`, `note` | `files_json`, `artifact_ids_json` | 文件系统快照清单 |
| `model_router_config` | `id`（固定 1） | `revision`, `updated_at` | `config_json` | 多模型路由单例 |
| `permission_config` | `id`（固定 1） | `updated_at` | `config_json` | 权限策略单例 |
| `mcp_servers` | `server_id` | `created_at`, `updated_at` | `config_json` | MCP stdio server 配置（跨重启留存；进程态不落库） |
| `mcp_calls` | `call_id` | `server_id`, `tool_name`, `status`, `task_id`, `started_at`, `completed_at`, `latency_ms` | `record_json` | MCP 工具调用审计（含 `arguments` / `result` / `error`） |
| `arena_runs` | `run_id` | `created_at` | `run_json` | Arena 并行对比历史（`ArenaRunResult` 快照） |

### 3.1 重要字段约定

- `tasks.root_step_id`：主分支根 Step；用于恢复 StepTree。
- `tasks.snapshot_revision`：快照编号计数器，保证每次 checkpoint 哈希不同。
- `steps.topology_snapshot_json`：Step 完成时的拓扑只读快照，支撑历史预览。
- `steps.step_artifacts_json`：Step 完成时可见的 Artifact 快照，保证评论锚点对应历史 revision。
- `topology_events.sequence`：每个 Task 内单调递增，`task.events.replay` 以此为游标。
- `pending_permissions.pause_id`：与 `node.paused` 事件中的 `pause_id` 对应，`rpc.resume_node` 必须匹配。
- `artifact_revisions.body_json`：判别联合：
  - `{ representation: "diff", diff: UnifiedDiff }`
  - `{ representation: "document", content: ArtifactDocument }`
  - `{ representation: "binary", mime_type, uri, size_bytes }`

## 4. 索引

| 索引 | 目的 |
|---|---|
| `idx_tasks_updated_at` | 任务列表按更新时间倒序 |
| `idx_task_branches_task_id` | 按任务加载分支 |
| `idx_steps_task_id` / `idx_steps_parent_step_id` / `idx_steps_branch_id` | Step 树加载与子节点重建 |
| `idx_topology_nodes_task_branch` | 按分支加载拓扑 |
| `idx_topology_edges_task_id` | 按任务加载边 |
| `idx_topology_events_task_sequence` | 事件回放与幂等追加 |
| `idx_artifacts_task_branch` | Artifact 面板按分支过滤 |
| `idx_artifact_revisions_artifact_id` | 加载 revision |
| `idx_review_comments_artifact_revision` | 按 revision 加载行级评论 |
| `idx_review_replies_comment_id` | 评论线程 |
| `idx_artifact_submissions_task_id` | 审查提交历史 |
| `idx_model_invocations_task_started` | 按任务查询模型调用记录 |
| `idx_pending_permissions_task_id` / `idx_approval_history_task_id` | 审批查询 |
| `idx_file_approvals_task_file` / `idx_file_approvals_status` | 文件审批按任务/文件与状态查询 |
| `idx_breakpoints_task_id` | 断点查询 |
| `idx_state_snapshots_task_id` | 快照加载 |
| `idx_mcp_calls_server_started` / `idx_mcp_calls_started` | MCP 审计按 server + 时间、全局时间倒序 |
| `idx_arena_runs_created` | Arena 历史按时间倒序 |

## 5. 写入策略

`SqliteTaskPersistence.saveTask(task)` 在一个事务内完成：

1. `INSERT ... ON CONFLICT DO UPDATE` 写入/更新 `tasks` 聚合根。
2. 按依赖顺序对各子表执行增量 upsert：
   - `task_branches`、`steps`、`topology_nodes`、`topology_edges`
   - `artifacts`、`artifact_revisions`、`review_comments`、`review_replies`
   - `artifact_submissions`
   - `model_invocations`
   - `pending_permissions`、`approval_history`、`breakpoints`
3. 用 `DELETE ... WHERE <scope> AND <id> NOT IN (...)` 删除内存聚合中已不存在的行：
   - 任务级表以 `task_id` 限定；
   - revisions / comments 以所属 `artifact_id` 限定；
   - replies 以所属 `comment_id` 限定。
4. `topology_events` 只追加 `sequence > MAX(sequence)` 的事件；追加后按 `AGENT_CORE_EVENT_RETENTION`（默认 10000）清理最旧事件。
5. `state_snapshots` 按 `snapshot_hash` 幂等 upsert。

> 增量 upsert 避免了每次 `touch` 的事务内整表重建，显著降低写放大；删除缺失行保证内存聚合仍是唯一真实源。
> `task.events.replay` 通过 `TaskPersistence.readEvents` 直接查询 `topology_events`，与内存事件尾部合并后返回。

## 6. 启动恢复

1. `loadAll()` 把任务、分支、Step、节点、边、事件、Artifact、评论、审批、断点、快照加载回内存。
2. 对 `planning / running / paused / waiting_approval` 任务：
   - 标记 `failed`，错误码 `CORE_RESTARTED`；
   - 运行中/暂停中节点标记 `failed`；
   - 清空 `pending_permissions`；
   - 立即写回 SQLite。
3. 已完成任务、Artifact、评论、快照保持原样。

## 7. 数据位置与迁移

| 环境 | 数据目录 | 数据库文件 |
|---|---|---|
| Electron | `app.getPath('userData')`（通过 `AGENT_CORE_DATA_DIR` 注入） | `agent-demo.db` |
| 独立 Core | `AGENT_CORE_DATA_DIR`，未设置时 `<cwd>/.agent-data` | `agent-demo.db` |
| 测试 | 临时目录或 `:memory:` | `agent-demo.db` / 内存 |

迁移流程：

```text
AppDatabase 构造
  → PRAGMA foreign_keys=ON / WAL / busy_timeout
  → CREATE TABLE IF NOT EXISTS schema_migrations
  → 读取 MAX(version)
  → 对每个 version > current 的迁移：BEGIN IMMEDIATE → 执行 SQL → 记录版本 → COMMIT
```

新增表/列时，在 `MIGRATIONS` 末尾追加新版本，禁止修改已发布迁移。

当前 schema 版本：`5`（v2 新增 `model_invocations`，v3 新增 `file_approvals`，v4 新增 `agent_session_id`，v5 新增 `mcp_servers` / `mcp_calls` / `arena_runs`）。

## 8. 当前保留策略

- 内存事件最多保留 5000 条（`MockEngine.emit`）。
- SQLite 每个任务默认保留最近 10000 条事件，可用 `AGENT_CORE_EVENT_RETENTION`（最小 1000）调整。
- `model_invocations` 与会话级 `runtime.log` 不同，会随任务持久化，删除 Task 时级联清理。
- StateSnapshot 为 Mock 清单，后续可替换为影子 Git / 内容寻址存储。
- 删除 Task 会级联删除所有子表数据与快照。
