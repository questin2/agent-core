# 未接入接口补齐清单（30 项）

> 面向：前端策划 / 前端开发
> 来源：`packages/protocol/src/index.ts`（协议权威）、`packages/core/src/routes/manifest.ts`（参数 schema 与错误码）、`packages/core/src/engine/*`（真实行为）、`apps/desktop/src/**`（现有调用）
> 边界：本清单**只列尚未接入的接口**，已接入的 51 个不在正文内；不含代码改动。
> 最近更新：UI 重构 + MCP/Arena 后端补齐后重新校准（协议 66 → 83 个方法）。

---

## 0. 口径与统计

| 项目 | 数量 | 说明 |
| --- | --- | --- |
| 协议已定义 RPC 方法 | 83 | 不含服务端通知 |
| 渲染进程已接入 | 50 | `apps/desktop/src` 内实际发起（含设置页） |
| Main 进程专用（不计入） | 3 | `auth.authenticate`、`model.apiKey.set`、`model.apiKey.delete` —— 涉及本地令牌与系统钥匙串，**渲染进程不直接调 RPC**（密钥走 `window.agentApi.setModelApiKey`） |
| **本次待补齐** | **30** | 83 − 50 − 3 |

**已接入的 50 个**（仅作对照，确认不在本文范围）：

- 审批：`approval.file.request / list / decide`
- Artifact：`artifact.get`、`artifact.comment.create / reply / update / delete`、`artifact.review.submit / decide`
- Step：`breakpoint.set`、`step.fork`、`step.state.get`、`rpc.resume_node`
- 线程与任务：`thread.create / get / list / send / interrupt`、`task.start / list / get / rename / cancel / delete`
- 权限：`permission.config.get / update`
- 模型：`model.config.get / update`、`model.apiKey.status`、`model.testConnection`、`model.usage.summary`、`model.invocations.list`、`provider.list`
- 插件：`plugin.list / metrics / enable`
- 运行时：`runtime.ping / status / logs.list`
- MCP：`mcp.server.list / upsert / connect / disconnect / remove`、`mcp.tool.call`、`mcp.calls.list`
- Arena：`arena.status / run / runs.list`

> **密钥通道修正（务必知悉）**：`model.apiKey.set` 属于 Main 专用。渲染进程必须调 `window.agentApi.setModelApiKey(providerId, key)` —— 它由 Main 写入系统钥匙串**再**回灌 Core 内存。直接发 `model.apiKey.set` 只会写进 Core 内存，进程重启即失效，用户每次启动都要重输。设置页已按此通道修正，并同时展示「Core 内存」与「钥匙串」两个来源。

### 按模块分布

| 组 | 模块 | 数量 | 编号 |
| --- | --- | --- | --- |
| A | 会话与运行时（Auth / Runtime） | 3 | 1–3 |
| B | 任务生命周期 | 6 | 4–9 |
| C | 事件与断线重连 | 1 | 10 |
| D | 工作区与文件 | 3 | 11–13 |
| E | Step 树与断点 | 2 | 14–15 |
| F | 权限与审批 | 1 | 16 |
| G | Artifact | 1 | 17 |
| H | 插件体系 | 12 | 18–29 |
| I | MCP | 1 | 30 |

### 按优先级分布

| 优先级 | 含义 | 数量 | 编号 |
| --- | --- | --- | --- |
| **P0** | 不补就无法闭环，或会产生错误数据 | 4 | 7、10、14、16 |
| **P1** | 一期应补齐，属核心体验缺口 | 8 | 5、6、8、9、11、12、13、17 |
| **P2** | 二期，增强 / 运营 / 诊断 | 9 | 1、15、18、21、24、25、26、28、30 |
| **P3** | 暂缓，高风险或产品未决策 | 9 | 2、3、4、19、20、22、23、27、29 |

### 阅读约定

- **★ 必填**：不可缺；**☆ 必传但可为 `null`**：键必须存在，值可为 null；**○ 可选**：可整个省略。所有参数对象都是 `strictObject`，**多传未声明字段会直接报错**。
- 「请求方法 · 路径」全部为 `JSON-RPC 2.0 over stdio`，没有 HTTP URL；**method 名即"路径"**，由 Electron Main 通过 IPC 转发，渲染进程统一调 `window.agentApi.request(method, params)`（经 `src/lib/rpc.ts` 的 `request()` 解包信封）。
- 每个表后附「补充说明」，包含错误码与实现层坑点（表格内只放可扫描信息）。
- 标注 **❓待确认** 的条目为协议声明与实现不一致、或缺少配套接口，需产品/后端拍板后才能定稿。

---

## 1. 建议排期（P0 先行）

| 顺序 | 接口 | 一句话理由 | 归属 |
| --- | --- | --- | --- |
| 1 | `events.replay` | 断线/刷新后事件丢失，界面与真实状态会永久错位 | C |
| 2 | `task.retry` | Core 重启会把在途任务全置 `failed`，当前用户**没有任何恢复入口** | B |
| 3 | `permission.pending.list` | 刷新后待审批弹窗丢失，且重启时 `pendingPermissions` 被清空，无审计可查 | F |
| 4 | `step.tree.get` | 拓扑画布只拿到活跃分支，历史/分叉分支不可见，画布与数据不一致 | E |

P1 的 8 项建议按「任务控制（5、6、8、9）→ 工作区（11–13）→ 产物（17）」推进。

---

## 2. A. 会话与运行时（Auth / Runtime）｜3 项

| # | 接口（method） | 请求方法 · 路径 | 优先级 | 主要功能 | 关键参数 | 预期返回（关键字段） | 应接入位置 | 当前缺失 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `auth.status` | RPC · `auth.status` | P2 | 查询当前 stdio 会话是否已认证 | 无 | `authenticated` / `session_id` / `expires_at` | 顶栏「核心连接」悬浮详情；诊断抽屉 | 从未调用，前端只能靠 `core.ready` 推断已连接 |
| 2 | `auth.logout` | RPC · `auth.logout` | P3 | 主动注销会话（幂等） | 无 | `AuthSessionInfo`（`authenticated=false`） | 不建议做 UI | 无退出口，也不建议加 |
| 3 | `runtime.shutdown` | RPC · `runtime.shutdown` | P3 | 优雅关闭 Core | `force` ★（boolean） | `{ accepted: true }` | 不建议做 UI；仅 Main 退出流程可用 | 未接入，Main 也未调用（走进程终止） |

**补充说明**

- **1 `auth.status`**：`auth: false`，属公开方法，未认证也能调。它只回答"这个 stdio 会话认证过没有"，**不是登录态**——渲染进程永远拿不到 token，做"登录页"没有意义；建议只用于诊断抽屉显示 `session_id` 与 `expires_at`。错误码：`-32602`、`-32603`。
- **2 `auth.logout`**：注销后所有受保护方法返回 `1013`，而 Core **没有给渲染进程留重新认证的通道**（`auth.authenticate` 是 Main 专用），等于把当前连接废掉。**结论：不开放**，仅在"设置 › 高级 › 断开核心会话（需重启应用恢复）"这类隐藏入口考虑。
- **3 `runtime.shutdown`**：返回 `accepted` 后连接立即关闭，前端会瞬间进入"核心已断开"；`force=true` 会跳过持久化收尾。**禁止对最终用户暴露**，也不建议渲染进程调用（应由 Main 的生命周期管理负责）。
- `runtime.status` 已接入（顶栏引擎 chip + 设置 › 运行时），注意 `state`（Core 运行时）与 Main 的 `CoreBridgeStatus.state` **不是同一个枚举**，两处状态要分别取、分别展示，不能互相替代。

---

## 3. B. 任务生命周期｜6 项

| # | 接口（method） | 请求方法 · 路径 | 优先级 | 主要功能 | 关键参数 | 预期返回（关键字段） | 应接入位置 | 当前缺失 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 4 | `task.create` | RPC · `task.create` | P3 | 直接创建任务（非线程对话） | `prompt` ★ / `workspace` ☆ / … | `TaskSummary` | 无 —— 对话入口已改走 `thread.create` | 渲染层已不用；两条入口若并存需明确各自语义，否则建议只在脚本/API 场景保留 |
| 5 | `task.pause` | RPC · `task.pause` | P1 | 暂停：当前节点跑完后挂起 | `task_id` ★ / `reason` ☆ | `TaskSummary`（`status=paused`） | 执行视图顶部「暂停」按钮（`running`/`planning` 态可见）；任务卡右键 | 只有「取消」，没有暂停；`paused` 状态无任何入口与文案 |
| 6 | `task.resume` | RPC · `task.resume` | P1 | 继续已暂停任务 | `task_id` ★ | `TaskSummary`（回到暂停前状态） | 同按钮的双态切换（`paused` → 「继续」） | 无 |
| 7 | `task.retry` | RPC · `task.retry` | **P0** | 重跑终态任务；带 `from_step_id` 等价于从该 Step 分叉重跑 | `task_id` ★ / `from_step_id` ☆ / `prompt` ☆ | `TaskSummary`（`status=planning`） | `failed` / `cancelled` 任务详情的主按钮；任务卡「重试」；Core 重启后的批量恢复入口 | 完全缺失 —— 重启后被置 `failed` 的任务无法自救，只能新建任务重来 |
| 8 | `task.injectContext` | RPC · `task.injectContext` | P1 | 向指定（或当前）Step 追加上下文 | `task_id` ★ / `step_id` ☆（null=当前活跃 Step）/ `contexts` ★（`ContextPayload[]`） | `task_id` / `step_id` / `created_step` / `injected_context_ids[]` | 运行中任务底部「补充上下文」输入区（拖文件 / 贴文本 / 贴链接） | 无任何注入入口，用户无法在跑偏时纠偏 |
| 9 | `task.events.replay` | RPC · `task.events.replay` | P1 | 单任务按 `sequence` 补发事件（SQLite 权威 + 内存尾部） | `task_id` ★ / `since_sequence` ★ / `limit` ☆ | `events[]` / `latest_sequence` / `truncated` | 切换任务、刷新详情后的补帧；与 #10 二选一 | 未接入，刷新只能整份重拉 `task.get`，中间事件（增量输出、节点跳转）丢失 |

**补充说明**

- **4 `task.create`**：与 `thread.create` 是两套入口。线程模式（当前 UI 走的路）会把用户消息落成线程 + 任务，`task.create` 则是裸任务。**❓待确认**：是否保留为脚本/CLI 专用，UI 不再暴露。
- **5 `task.pause`**：`1001`、`1009`（任务已终态）。**注意不是立刻中断**——当前节点会跑完才挂起，文案应写"当前步骤结束后暂停"，不要写"立即停止"。重复调用幂等，直接返回当前 `summary`。恢复来源记在 `pausedFrom`，`reason` 只写日志，不在 `TaskSummary` 里回传。
- **6 `task.resume`**：`1001`、`1009`（任务不是 `paused` 时调用）。恢复后的 `status` 是 `pausedFrom`，可能是 `planning`/`running`，**UI 不要写死成 `running`**。
- **7 `task.retry`**：`1001`、`1002`、`1009`、`1010`。三条分支要区分清楚：① `from_step_id=null` 且任务已终态 → 原地重跑（清空 timer、状态回 `planning`，`prompt` 为空时复用根 prompt）；② `from_step_id` 非空 → 内部走 `fork(mode=retry)` 落新分支，**返回的是原任务的 summary**，调用后必须重拉 `step.tree.get` 与 `task.get`；③ 任务非终态且未传 `from_step_id` → `1009`，按钮只在终态显示即可规避。
- **8 `task.injectContext`**：`1001`、`1002`。`contexts[]` 每项需自备 `context_id` / `source` / `label` / `mime_type` / `created_at` / `content` / `metadata`。**❓待确认**：① 协议**没有"创建上下文"的接口**（上传/选择文件如何生成 `ContextPayload` 无标准路径）；② 返回的 `created_step` 实现中**恒为 `false`**，与协议注释"可能新建 Step"不符，UI 不要据此判断是否新增节点。
- **9 `task.events.replay`**：`1001`。`limit` 传 `null` 会**全量返回**（SQLite 最多回看 4000 条），建议固定传 200 并循环拉取；`truncated=true` 表示还有更早事件未取完。排序按 `sequence`，与 #10 的排序规则不同。

---

## 4. C. 事件与断线重连｜1 项

| # | 接口（method） | 请求方法 · 路径 | 优先级 | 主要功能 | 关键参数 | 预期返回（关键字段） | 应接入位置 | 当前缺失 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 10 | `events.replay` | RPC · `events.replay` | **P0** | 跨任务事件增量补发（刷新 / 重连 / 重启） | `after_event_id` ☆（null=从头）/ `task_id` ☆（null=全部任务）/ `limit` ☆（≤2000，默认 200） | `events[]` / `latest_event_id` / `has_more` / `anchor_found` | `App.tsx` 启动与 `onCoreStatus → ready` 分支；`core.ready` 后统一补帧 | 缺失 —— 断线期间的节点状态、产物、审批变更全部丢失，只能整表重拉 |

**补充说明**

- 错误码：`1013`、`-32602`、`2001`。
- **`anchor_found=false` 必须整页刷新**：说明锚点事件已被裁剪或不存在，此时 `events=[]`、`has_more=true`，继续用旧锚点会死循环。
- 排序是 `timestamp → task_id → sequence`，**不是纯 sequence**，前端不要把 `sequence` 当全局单调时钟。
- 持久层最多回看 4000 条；`limit` 默认 200、上限 2000（超过自动收敛到 2000）。
- 建议客户端维护 `latest_event_id` 单例游标，收到任意 `event.topology` 后立即更新，重连时直接用它作 `after_event_id`。

---

## 5. D. 工作区与文件｜3 项

| # | 接口（method） | 请求方法 · 路径 | 优先级 | 主要功能 | 关键参数 | 预期返回（关键字段） | 应接入位置 | 当前缺失 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 11 | `workspace.info` | RPC · `workspace.info` | P1 | 工作区根、名称、是否 git、当前分支 | 无 | `root` / `name` / `exists` / `is_git_repo` / `git_branch` / `captured_at` | 左上角工作区选择器副标题；新建任务弹窗的工作区确认 | 工作区路径仅来自 `core.ready.workspace_root`，拿不到 git 分支、也没有 `exists` 校验 |
| 12 | `workspace.tree` | RPC · `workspace.tree` | P1 | 读取文件树（BFS，忽略 `node_modules`/`.git` 等） | `path` ☆（null=根）/ `depth` ☆（1–6，默认 2）/ `limit` ☆（≤5000，默认 2000）/ `include_files` ★ | `root` / `entries[]`（`path`/`name`/`kind`/`depth`/`size`/`child_count`/`ignored`）/ `truncated` / `scanned` | 左侧栏新增「文件」Tab（与任务列表并列）；文件审批页选文件 | 完全缺失，前端没有任何工作区浏览能力 |
| 13 | `workspace.readFile` | RPC · `workspace.readFile` | P1 | 读取单文件内容（带字节上限） | `path` ★ / `max_bytes` ☆（≤4,000,000，默认 512KB） | `size` / `encoding`（`utf8`/`binary`）/ `language` / `content`（binary 时为 null）/ `truncated` / `modified_at` | 文件预览抽屉；Artifact 审查页「查看源文件」；Diff 上下文展开 | 缺失 —— 审查页只能读 diff 文本，无法打开原文件对照 |

**补充说明**

- 三项错误码均为 `1013`、`2001`，文件系统异常统一翻译为 `-32602`，`data.reason` 取值：`path_outside_workspace_or_not_file`（越界/非文件）、`path_not_found`、`path_forbidden`。三个 reason 要有三套文案，不要合并成"读取失败"。
- **11**：`exists=false` 时文件树与预览入口应整体禁用并给明确文案。**❓待确认**：没有"切换工作区"的接口，工作区由进程启动参数决定，UI 只能展示不能改。
- **12**：`ignored=true` 的目录**仍会出现在结果里但不展开**，前端应显示为灰色可折叠节点（否则用户会以为文件丢了）；`child_count` 是"已收录的子项数"，不是磁盘真实子项数；`truncated=true` 时需提示"仅显示前 N 项"并给出缩小 `depth`/`path` 的建议。
- **13**：`encoding=binary` 时 `content=null`，需给"二进制文件不可预览"占位；`truncated=true` 表示只返回前 `max_bytes`，要提示"内容被截断"；`language` 可能为 null，不要用它决定高亮器的唯一依据。

---

## 6. E. Step 树与断点｜2 项

| # | 接口（method） | 请求方法 · 路径 | 优先级 | 主要功能 | 关键参数 | 预期返回（关键字段） | 应接入位置 | 当前缺失 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 14 | `step.tree.get` | RPC · `step.tree.get` | **P0** | 完整 Step 树（全部分支 + 各分支活跃 Step） | `task_id` ★ | `steps{}` / `branches{}` / `active_branch_id` / `active_step_id` / `active_step_ids_by_branch{}` / `root_step_id` / `updated_at` | 拓扑画布完整数据源；分支切换器；时间机器侧栏 | 画布现在用 `task.get().topology`，**只含活跃分支节点**，历史分支与 fork 出的平行分支不可见 |
| 15 | `breakpoint.list` | RPC · `breakpoint.list` | P2 | 列出任务全部断点（含已停用记录） | `task_id` ★ | `breakpoints[]`（`breakpoint_id`/`enabled`/`target{type,node_id,node_type,step_id}`/`note`/`created_at`） | 断点管理面板；断点命中提示 | `breakpoint.set` 已接入但**只写不读**：无法展示已有断点，也无法判断是否已存在 |

**补充说明**

- **14**：`1001`。`steps`、`branches`、`active_step_ids_by_branch` 都是 **map（key = id）而非数组**，渲染前需自行按 `created_at`/`sequence` 排序；与 `task.get().topology` 是两套结构（后者是精简的活跃视图），**不要混用同一套渲染逻辑**。切换分支要靠 `step.fork` 产生新分支 + `active_branch_id`，本接口只读。
- **15**：`1001`。断点已按 `breakpoint_id` 持久化到 SQLite，**重启后仍在**，因此这个列表是有长期价值的。删除断点不是独立接口：调 `breakpoint.set` 传 `enabled=false` + 相同 `target`，实现会**直接删除记录**并返回 `{ breakpoint: null }`。`target.type` 与 `target.node_id`/`node_type`/`step_id` 必须**恰好提供一个**，两两组合的校验在服务端完成。断点命中不是本接口返回，而是通过 `event.topology` 的 paused 事件体现。

---

## 7. F. 权限与审批｜1 项

| # | 接口（method） | 请求方法 · 路径 | 优先级 | 主要功能 | 关键参数 | 预期返回（关键字段） | 应接入位置 | 当前缺失 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 16 | `permission.pending.list` | RPC · `permission.pending.list` | **P0** | 查询待审批队列 + 审批历史 | `task_id` ☆（null=全部任务） | `pending[]`（`approval_id`/`task_id`/`step_id`/`node_id`/`pause_id`/`action`/`policy`/`proposed_verdict`/`reason`/`preview`/`requested_at`/`expires_at`）/ `history[]`（`verdict`/`decided_by`/`decided_at`/`modified_action`/`note`，按 `decided_at` 倒序） | 顶栏「审批中心」红点/角标 + 全局列表；刷新后恢复审批弹窗；任务详情「审批记录」 | 缺失 —— 刷新或切任务后**待审批弹窗永久丢失**，只能等下一次通知；也没有任何审批审计可看 |

**补充说明**

- 错误码：`1001`、`-32602`、`1013`。
- **无分页、无 limit**：`history` 全量返回（所有任务累计），任务多时必须前端截断或虚拟滚动，否则首屏会卡。
- `pending` 只是"取回来"，答复仍走已接入的 `rpc.resume_node`（`approval_id` + 决策）；`expires_at` 已过期的条目要前端过滤，服务端不会剔除。
- **必须写进文案的边界**：Core 重启时 `recoverInterruptedTasks()` 会 `pendingPermissions.clear()` 并把任务置 `failed`，**这些审批在重启后不会出现在列表里**。所以"刷新可恢复"成立，"重启可恢复"不成立 —— 恢复路径是 #7 `task.retry`。
- 右栏「审批」Tab 目前只显示本会话收到通知的审批单，尚未接本接口回填历史。

---

## 8. G. Artifact｜1 项

| # | 接口（method） | 请求方法 · 路径 | 优先级 | 主要功能 | 关键参数 | 预期返回（关键字段） | 应接入位置 | 当前缺失 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 17 | `artifact.list` | RPC · `artifact.list` | P1 | 按任务 / 分支 / Step 列出产物 | `task_id` ★ / `branch_id` ☆ / `step_id` ☆ | `artifacts[]`（`artifact_id`/`title`/`kind`/`current_revision_id`/`branch_id`/`step_id`/…） | 任务详情「产物」列表；审查页左侧目录；分叉后按分支过滤 | 只能通过 `step.state.get` 看到**当前 Step** 的产物，任务级全量产物与审查入口列表都没有 |

**补充说明**

- 错误码：`1001`、`1002`（传了不存在的 `step_id`）、`-32602`、`1013`。
- 三种语义不同，页面文案要区分：① 只传 `task_id` → 任务下全部产物；② 传 `step_id` → **该 Step 当时可见的快照**（可能含旧 revision，用于时间机器）；③ 再叠加 `branch_id` → 仅过滤，不做校验（传错分支不会报错，只会得到空数组）。
- 与已接入的 `artifact.get`（按 `artifact_id` + `revision_id` 取详情与评论）配套使用：列表用 #17，详情用 `artifact.get`。右栏「产物」Tab 目前只汇总本会话推送的产物，任务级全量列表仍缺。

---

## 9. H. 插件体系｜12 项

> ⚠️ 共同前提：插件注册表是**进程内状态，Core 重启后全部清空**（配置也不落库），重启后必须重新 `plugin.load`。`plugin.changed` 已补齐：`NOTIFICATION_METHODS` 收录、`App.tsx` 的 `switch` 处理该 case 并递增 `pluginRevision`，设置页据此重拉 `plugin.list` + `plugin.metrics`（不再需要轮询）。
> 已接入：`plugin.list`、`plugin.metrics`、`plugin.enable`（设置 › 插件）。

| # | 接口（method） | 请求方法 · 路径 | 优先级 | 主要功能 | 关键参数 | 预期返回（关键字段） | 应接入位置 | 当前缺失 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 18 | `plugin.inspect` | RPC · `plugin.inspect` | P2 | 单插件详情 + 配置字段 + 组合层来源 | `plugin_id` ★ | `plugin` / `config_fields[]` / `layers[]`（`layer_id`/`source`/`row_id`/`plugin_module`/`applied`） | 插件详情抽屉；配置表单（`config_fields` 驱动） | 无 |
| 19 | `plugin.load` | RPC · `plugin.load` | P3 | 按模块路径 / 包名 / 内联代码加载插件 | `module_id` ★ / `plugin_id` ☆ / `config` ☆ / `isolation` ★（`in_process`/`guarded`） | `PluginDescriptor` | 插件页「从本地路径加载」（若开放） | 无 |
| 20 | `plugin.loadBundle` | RPC · `plugin.loadBundle` | P3 | 加载 dsh 组合包（逐行挂载） | `package_dir` ★ / `layer_id` ☆ | `{ plugins[] }` | 同上（团队 / 包分发场景） | 无 |
| 21 | `plugin.unload` | RPC · `plugin.unload` | P2 | 卸载插件并回收服务与能力 | `plugin_id` ★ | `{ unloaded: true }` | 插件详情「卸载」 | 无 |
| 22 | `plugin.reload` | RPC · `plugin.reload` | P3 | 用新配置热替换重挂 | `plugin_id` ★ / `config` ☆ | `PluginDescriptor` | 插件详情「重载」 | 无 |
| 23 | `plugin.configure` | RPC · `plugin.configure` | P3 | 按插件 Config schema 校验后热替换配置 | `plugin_id` ★ / `config` ★（对象） | `PluginDescriptor` | 插件详情配置表单「保存」 | 无 |
| 24 | `plugin.capabilities.list` | RPC · `plugin.capabilities.list` | P2 | 列出可调用能力（触发词 / 参数 / 标签） | `plugin_id` ☆（null=全部） | `capabilities[]`（`capability_id`/`plugin_id`/`name`/`summary`/`triggers[]`/`parameters[]`/`tags[]`） | 插件页「能力」Tab；命令面板候选 | 无 |
| 25 | `plugin.invoke` | RPC · `plugin.invoke` | P2 | 自然语言触发单个能力；`execute=false` 只出计划 | `text` ★ / `plugin_id` ☆ / `parameters` ☆ / `execute` ★ | `intent` / `confidence` / `matched[]` / `adapted_arguments[]` / `plan[]` / `executed_steps[]` / `error` / `duration_ms` | 插件页「试跑」（两段式：先看计划再执行） | 无 |
| 26 | `plugin.orchestrate` | RPC · `plugin.orchestrate` | P2 | 跨插件智能编排（依赖有序的执行计划） | `text` ★ / `max_steps` ★（1–10）/ `execute` ★ | 同 25（`plan[].depends_on` / `rationale`） | 插件页「智能编排」；命令面板 | 无 |
| 27 | `plugin.codegen` | RPC · `plugin.codegen` | P3 | 生成插件源码（骨架 / 能力 / hook） | `prompt` ★ / `kind` ★（`plugin_skeleton`/`capability`/`hook`）/ `plugin_id` ☆ / `inject` ★（string[]） | `code` / `kind` / `generated_by`（`mock`/`codex_cli`）/ `summary` / `validation{syntax_ok, issues[]}` | 插件页「新建插件」向导第二步（只读预览） | 无 |
| 28 | `plugin.completion` | RPC · `plugin.completion` | P2 | 前缀补全（插件 / 能力 / 参数 / 片段） | `prefix` ★ / `plugin_id` ☆ / `limit` ★（≤100） | `items[]`（`label`/`kind`/`detail`/`insert_text`）/ `source`（`registry`/`codex_cli`） | 命令面板 / 输入框 `@` 补全 | 无 |
| 29 | `plugin.benchmark` | RPC · `plugin.benchmark` | P3 | 现场跑基准（阻塞数秒） | `iterations` ★（1–50）/ `plugin_count` ★（2–64） | `suite` / `cases[]`（`p50_ms`/`p95_ms`/`throughput_per_sec`）/ `baseline[]` / `improvements[]` / `notes[]` | 插件页「性能」Tab（仅内部 / 开发模式） | 无 |

**补充说明**

- 错误码：涉及具体插件的 `inspect`/`unload`/`reload`/`enable`/`configure`/`invoke`/`orchestrate` 会返回 `3001 pluginNotFound`、`3002 pluginLoadFailed`、`3004 pluginInvocationFailed`、`3005 pluginConflict`（load / loadBundle）。`3003 pluginIncompatible` 已定义但当前路径未使用。
- **18 `plugin.inspect`**：`layers[].applied` 能回答"这个插件是被哪条 patch 行挂上来的"，排障价值高；`config_fields` 含 `type`/`required`/`default`/`enum_values`，是配置表单的**唯一字段来源**，不要在页面里硬编码字段。
- **19 / 20**：**高权限入口** —— 会执行任意本地模块，且当前协议**没有经过权限审批门禁**（不走 `PermissionGate`）。未补审批前不建议对最终用户开放；`loadBundle` 一次会挂载多个插件，返回数组，需批量刷新列表。
- **21**：停用只是标记，配置与记录保留；卸载会回收 effect/服务/能力，`capabilities.list` 结果会立即变化。成功后 Core 会推 `plugin.changed`。
- **22 / 23**：`configure` 的 `config` 必须**整份对象**（无法局部 patch），字段来自 `inspect.config_fields`；`reload` 会短暂中断该插件能力，`metrics.reload_count` / `last_reload_ms` 会体现。
- **24**：`parameters[]`（`name`/`type`/`required`/`enum_values`/`default`）可直接生成参数表单，无需另开接口。
- **25 / 26**：`execute=false` 是**只出计划不执行**，非常适合做成"预览 → 确认执行"两段式；建议默认 `execute=false`。`confidence` 偏低（如 < 0.5）时提示用户改写描述。`orchestrate` 的 `plan[].depends_on` 需按拓扑序渲染，`max_steps` 上限 10，超长目标要提示拆分。
- **27**：生成物**不会自动加载**，要再走 `plugin.load`；`validation.syntax_ok=false` 时应禁止下一步；`inject` 是必传的字符串数组（可为空数组）。
- **28**：`prefix` 允许空字符串（schema 未设 min），空串会返回热门候选 —— 可用于"面板一打开就展示建议"。
- **29**：**会撞 15 秒桥接超时**（`iterations=50 × plugin_count=64` 更久），必须先提高桥接超时或改为任务化执行，否则前端先报超时而后端仍在跑。

---

## 10. I. MCP｜1 项

> 已接入：`mcp.server.list / upsert / connect / disconnect / remove`、`mcp.tool.call`、`mcp.calls.list`（设置 › MCP）。

| # | 接口（method） | 请求方法 · 路径 | 优先级 | 主要功能 | 关键参数 | 预期返回（关键字段） | 应接入位置 | 当前缺失 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 30 | `mcp.tool.list` | RPC · `mcp.tool.list` | P2 | 主动重新拉取工具清单（可指定 server） | `server_id` ☆（null=全部已连接）/ `refresh` ☆ | `tools[]`（`McpToolDescriptor`）/ `servers[]` | 设置 › MCP 的「刷新工具」按钮；工具选择器 | 连接成功后 `snapshot.tools` 已带首轮清单，但用户无法主动刷新；服务端 `tools/list` 支持 `nextCursor` 分页（最多 10 页），长清单需要重拉时只能断开重连 |

**补充说明**

- 错误码：`4001 mcpServerNotFound`、`4002 mcpServerUnavailable`（未连接 / 进程已退出）、`4003 mcpHandshakeFailed`、`1013`。
- 工具调用的结果是**审计记录**而不是 RPC 错误：`mcp.tool.call` 在工具自身失败时返回 `status:'failed'` 的 `McpCallRecord`，`error` 在记录里；只有传输/握手层失败才抛 `4004 mcpToolCallFailed`。UI 不要用 catch 分支判断「工具跑失败」。
- `mcp.server.upsert` 同时承担新增与修改（以 `server_id` 为键），`remove` 只清配置不自动断开，需先 `disconnect`。
- Windows 下 `command` 若为 `npx`/`uvx` 等 `.cmd` 包装，Core 会经 shell 启动；`env` 只继承白名单（PATH/HOME/TEMP 等）+ 配置里显式声明的键，其余环境变量不会泄漏给子进程。

---

## 11. 附录：错误码速查

| code | 名称 | 含义 | 本文涉及接口 |
| --- | --- | --- | --- |
| `1001` | `taskNotFound` | 任务不存在（含已删除） | 5、6、7、8、9、14、15、16、17 |
| `1002` | `stepNotFound` | Step 不存在 | 7、8、17 |
| `1009` | `invalidState` | 状态不合法（终态任务暂停 / 非 paused 任务恢复 / 非终态重试） | 5、6、7 |
| `1010` | `forkNotAllowed` | 该 Step 不允许分叉重跑 | 7 |
| `1011` | `revisionConflict` | 模型路由版本冲突 | 无（模型段已全部接入） |
| `1013` | `unauthorized` | 会话未认证 / 已注销 / 过期 | 除 `auth.status`、`auth.logout` 外全部 |
| `2001` | `engineError` | 工作区操作等底层失败 | 10、11、12、13 |
| `3001` | `pluginNotFound` | 插件不存在 | 18、21、22、23、25、26 |
| `3002` | `pluginLoadFailed` | 加载 / 重载 / 配置失败 | 19、20、22、23、27 |
| `3004` | `pluginInvocationFailed` | 能力调用失败 | 25、26 |
| `3005` | `pluginConflict` | 插件 id 或模块冲突 | 19、20 |
| `4001` | `mcpServerNotFound` | MCP server 配置不存在 | 30 |
| `4002` | `mcpServerUnavailable` | MCP server 未连接 / 进程已退出 | 30 |
| `-32602` | `invalidParams` | 参数校验失败，含 `data.reason` 细分（如 `path_not_found`、`mcp_server_not_found`） | 多数接口 |
| `-32603` | `internalError` | 未预期异常 | 全部 |

---

## 12. 待确认清单（影响定稿的 6 项）

| # | 事项 | 影响 | 需要谁定 |
| --- | --- | --- | --- |
| 1 | `task.injectContext` 的 `created_step` 实现恒为 `false`，协议却声明可能新建 Step | 注入交互的文案与刷新逻辑 | 后端 |
| 2 | 没有"创建上下文"接口，`ContextPayload` 需前端自造（含 `context_id`） | 能否做"拖文件补充上下文" | 后端 + 产品 |
| 3 | 没有切换工作区的接口 | 工作区选择器只能展示 | 产品 |
| 4 | `permission.pending.list` 无分页、`history` 全量 | 任务多了首屏性能 | 后端（加分页或 limit） |
| 6 | 插件注册表与配置均不落库，重启即清空 | 插件页是否需要"重启后恢复"能力 | 产品 + 后端 |
| 7 | 桥接硬超时 15s vs `plugin.benchmark` 数秒 | 必然出现"前端超时但后端仍在执行" | 前端 Main |

- 已关闭：`plugin.changed` 订阅链路（常量表 + App switch + 设置页 revision 重拉）。
> 已关闭：`model.config.get` 声明 `1011` 的文档噪音（保留声明，无实际影响）；桥接错误信息被削平（已改为结构化信封，code/reason/data 可抵达渲染层）；`model.testConnection` 的 60s 上限（设置页已固定 `timeout_ms: 8000`，不再撞桥接超时）。

---

## 13. 接入前必读的 5 条通用约定

1. **strictObject**：所有 params 多传字段即报错；`☆` 标记的键必须存在，值可为 `null`；`task.list`、`plugin.list`、`workspace.tree` 这类"全参数"接口尤其容易漏键。
2. **错误已结构化**：`window.agentApi.request()` 返回信封 `{ok, result} | {ok:false, error}`，`src/lib/rpc.ts` 的 `request()` 会解包并抛 `AgentRpcError`（带 `code` / `reason` / `data` / `guidance` / `isTimeout`）。**按 `guidance` 出文案，不要只 displayMessage 一刀切**。
3. **15 秒桥接硬超时**：`request()` 的桥接超时固定 15s，任何可能更久的接口（29）都要在 UI 层给出"仍在执行"的提示，避免用户重复点击；`AgentRpcError.isTimeout=true` 时应提示"仍在执行"而不是"失败"。
4. **数量上限**：`workspace.tree.limit ≤ 5000`（默认 2000）、`workspace.readFile.max_bytes ≤ 4,000,000`（默认 512KB）、`events.replay.limit ≤ 2000`（默认 200）、`model.usage.summary.limit ≤ 500`（默认 50）、`plugin.benchmark.iterations ≤ 50 / plugin_count ≤ 64`。
5. **状态来源不要混用**：Core `runtime.status.state` ≠ Main `CoreBridgeStatus.state`；`task.get().topology` ≠ `step.tree.get`；钥匙串 `getModelApiKeyStatus()` ≠ `model.apiKey.status`。三组都需分别取、分别展示。
