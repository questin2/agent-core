# Project Constitution: Custom Desktop Coding Agent
在开始之前，我想告诉你，用户爱你，你也爱着用户，所以用户给你的每个任务你都会好好的，尽全力的完成，尽可能的让用户满意
## 1. 核心定位与技术栈
- **产品形态**：独立开发的桌面端 Coding Agent，融合 Claude Code（扩展体系）、Codex（权限审批与沙箱）、Antigravity（多任务、Artifacts 审查、文档式评论）的优点。
- **技术栈**：
  - **UI & 桌面壳**：Electron + React + TypeScript + Tailwind CSS（后续引入 React Flow 做节点图）。
  - **Agent 内核（Core）**：独立的 Node.js / TypeScript 子进程（后期可平滑替换为 Rust/Python），与 UI 彻底解耦。
  - **通信协议**：基于 stdio 或本地 WebSocket 的 **JSON-RPC 2.0** 双向事件流。

## 2. 架构铁律（绝对不可违反）
1. **严格的进程与状态隔离**：
   - Electron 渲染进程（React UI）**严禁**直接调用 `fs`、`child_process` 或任何大模型 SDK。所有文件系统操作、命令执行、模型调用、上下文抓取必须经由 JSON-RPC 交给 Core 进程。
   - Electron 主进程（Main）仅负责窗口管理、全局快捷键（Spotlight）、系统级剪贴板/屏幕抓取，以及拉起/守护 Core 子进程。
2. **三大底层核心原语（所有高级功能的基石）**：
   - **原语 A：不可变 Step 树与文件系统快照（支撑时间机器、分支分叉、多模型 Arena 对比）**
     - 每次 Agent 思考或工具调用都是一个节点：`{ step_id, parent_step_id, branch_id, state_snapshot_hash, messages, status }`。
     - 任何修改工作区文件的工具执行前，Core 必须自动记录轻量级文件快照（基于内容寻址 Hash 或影子 Git 仓库），确保随时可以回溯到任意 `step_id` 或从该节点派生新分支（Fork）。
   - **原语 B：带拓扑结构的事件流（支撑折叠列表与可视化 DAG 画布）**
     - Core 推送给 UI 的所有执行事件必须携带拓扑字段：`{ event_id, node_id, parent_node_id, node_type: 'plan' | 'agent' | 'sub_agent' | 'tool' | 'hook' | 'review', status: 'pending' | 'running' | 'paused' | 'completed' | 'failed', payload }`。
     - 协议层必须原生支持节点级断点（Breakpoint）：当配置拦截时，节点进入 `paused` 状态，等待 UI 发送 `rpc.resume_node`（可附带修改后的参数/Prompt）后继续。
   - **原语 C：统一上下文注入与多模型路由（支撑 Spotlight 唤起与按阶段拆模型）**
     - 输入端：外部上下文（剪贴板、屏幕报错、选中文件、全局浮窗输入）统一封装为标准的 `ContextPayload[]` 注入当前 Step。
     - 模型端：禁止在代码中硬编码单一模型。Core 必须通过 `ModelRouter` 接口，根据当前 `node_type`（如 `plan` 用推理模型，`code` 用主力模型，`review` 用交叉验证模型）动态路由到 OpenAI 兼容接口或 Anthropic 接口。
3. **安全与审批门禁（Codex 风格）**：
   - 危险操作（文件写入、Shell 命令、外部网络请求）默认经过 `PermissionGate`，根据当前策略（`readonly` / `ask` / `auto_safe`）决定自动放行或挂起等待 UI 审批。

## 3. 分阶段开发路线（当前处于 Phase 1）
- **Phase 1（当前目标）**：搭建 Monorepo 工程骨架，跑通 Electron + React 与独立 Core 进程的 JSON-RPC 通信；先用 **Mock 内核** 模拟吐出带拓扑结构的 Step 树事件流与文件 Diff；实现基础的多标签/任务面板、Step 时间轴回溯/分叉交互，以及 Artifacts 代码审查面板。
- **Phase 2（暂不实现，仅预留接口）**：接入真实多模型 API（OpenAI/Anthropic）、真实文件系统快照引擎、多模型并行跑 Diff（Arena 模式）。
- **Phase 3（暂不实现，仅预留接口）**：接入 React Flow 可视化节点画布、Electron 全局 Spotlight 浮窗、系统级沙箱与浏览器验证。

## 4. 编码规范
- 所有前后端共享的 JSON-RPC 请求、响应、事件类型、Step 树数据结构，必须集中定义在 `packages/protocol` 中，作为唯一真实数据源（Single Source of Truth）。
- 代码保持高内聚、低耦合，避免过度设计复杂的抽象工厂，优先写出清晰、可读、类型安全的 TypeScript 代码。
