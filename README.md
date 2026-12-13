<div align="center">

# AGENT·CORE

**桌面 AI Agent 工作台 · UI 重构与后端能力补全**

Electron 45 · React 19 · TypeScript · 原生 CSS/Web Animations · JSON-RPC 2.0

</div>

> 本项目以 `agent-workbench.html` 展示原型为设计语言，对既有工作台进行了 UI 全量重构，并补齐 MCP（stdio 客户端 + 工具发现/调用/审计）与 Arena（多路由真并行对比）后端 RPC。

---

## 快速开始

| 目标 | 命令 |
| --- | --- |
| 安装依赖 | `pnpm install` |
| 开发模式（全包） | `pnpm dev` |
| 仅核心包 | `pnpm dev:core` |
| 仅桌面端 | `pnpm dev:desktop` |
| 类型检查 | `pnpm typecheck` |
| 构建 | `pnpm build` |
| 测试 | `pnpm test` |

环境要求：**Node >= 20.19.0**、**pnpm 12.11.2**。

不想本地构建？直接下载下方 Release 中的 Windows x64 便携版，解压即用。

## 下载预编译版

- **[v0.1.0 · AgentCore-0.1.0-portable.exe](https://github.com/questin2/agent-core/releases/tag/v0.1.0)**（约 100 MB，Windows x64）
- MD5：`3b886a067fdce9ab5aafd02cc5160688`

> exe 因体积超过 GitHub 仓库单文件 100 MiB 上限，以 Release 资产形式提供。

## 架构概览

```
packages/
  protocol/    RPC 唯一真源：RpcMethodMap / RpcParams / RpcResultOf / 通知 / 错误码
  core/        引擎、MCP stdio 客户端、Arena 并行对比、SQLite 持久化与迁移
  plugins/     插件系统
apps/
  desktop/     Electron 主进程 + React 渲染层（三栏工作台 / 双层侧栏 / 五分区设置）
  desktop-tauri/ Tauri 端实验性工程
design/        设计校验脚本、对比度/原语检查、HUD 校验素材
docs/          RPC_API.md / ARCHITECTURE.md / DATABASE.md 等文档
```

### 核心能力

- **RPC 协议**：83 个方法、8 个通知，Zod strictObject 校验 + RouteManifest 元数据强制。
- **MCP**：stdio 子进程管理、4 MB 行缓冲、工具分页、`mcp_servers` / `mcp_calls` 审计落库。
- **Arena**：`Promise.all` 真并行多路由对比，`fastest_success` 判定，用量/费用只取真实返回。
- **UI 体系**：深色为主、浅色映射同一套 token；CSS `@import` 分片、`@property` 滚动时间线、弹簧缓动采样、HUD 框套框 / 扫描线 / 准星 / glitch 等效果，支持 `prefers-reduced-motion`。
- **密钥安全**：渲染层不直调 `model.apiKey.set/delete`，统一走 Main 进程写入系统钥匙串。

## 快捷键

| 快捷键 | 功能 |
| --- | --- |
| `Ctrl + ,` | 打开设置 |
| `Ctrl + B` | 切换侧栏 |
| `Ctrl + J` | 切换日志抽屉 |
| `Esc` | 关闭当前浮层 |

## 设计令牌与校验

- 主色调：`--accent: #C6FF3D`（荧光绿）
- 校验脚本：`pnpm check:contrast`（对比度）、`pnpm check:primitives`（原语）、`pnpm gen:spring`（弹簧缓动）、`pnpm shot:hud`（HUD 截图）

## 第三方来源与许可

集成/移植来源及许可详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。简要：

| 项目 | 用途 | 许可 |
| --- | --- | --- |
| open-claude-ui | CSS 能力参考 | MIT |
| nerv-ui | 纯 CSS / 零依赖组件参考 | MIT |
| edex-ui | 仅理念参考 | GPL（未移植代码） |
| VertexGuard | 未采用 | — |

## 许可

本项目采用 MIT 许可，详见 [LICENSE](LICENSE)。
