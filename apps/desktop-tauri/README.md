# desktop-tauri（方案 A spike）

**这不是替代品，是一次可丢弃的可行性验证。** 现有 `apps/desktop`（Electron）保持不动；这里并行搭一个 Tauri v2 壳，只为回答一个问题：把这层壳换成 Rust，值不值。

## 验证的唯一命题

渲染层（11,045 行 TS/TSX + 6,272 行 CSS）**一行不改**，只把 848 行主进程换成 Rust，能不能跑起来、快多少、小多少。

## 结构

```
apps/desktop-tauri/
├── shim/tauri-agent-api.js    # 复刻 window.agentApi（对齐 shared/ipc.ts 的 8 个方法）
├── scripts/prepare-web.mjs    # 复制 desktop/out/renderer + 注入 shim + 摘 CSP
├── scripts/measure.mjs        # 四项验收线测量
├── web/                       # 生成目录，勿手改
└── src-tauri/
    ├── src/bridge.rs          # Content-Length 分帧的 JSON-RPC 桥（对应 electron/core-bridge.ts）
    ├── src/main.rs            # 窗口 + 7 个命令 + 启动打点
    ├── capabilities/default.json
    └── tauri.conf.json
```

对应关系：

| Electron | Tauri |
| --- | --- |
| `ipcMain.handle('agent:rpc-request')` | `#[tauri::command] rpc_request` |
| `webContents.send('agent:core-notification')` | `app.emit("core://notification", …)` |
| `contextBridge.exposeInMainWorld('agentApi')` | shim 里挂 `window.agentApi`（同样 8 个方法） |
| `spawn(process.execPath, [coreEntry])` + `ELECTRON_RUN_AS_NODE` | `Command::new("node")`（打包时需自带 node） |
| `vscode-jsonrpc` 的 StreamMessageReader/Writer | `bridge.rs` 里的帧读写（`Content-Length: N\r\n\r\n`） |
| `SecretVault`（Windows 凭据管理器） | **未实现**，恒返回 `unavailable` |

## 怎么跑

```powershell
# 1. 先有渲染层产物
pnpm --filter @agent-demo/desktop build

# 2. 生成 web/（shim + 去 CSP）
pnpm --filter @agent-demo/desktop-tauri prepare:web

# 3. 编译（cargo 直编，避开 pnpm dlx 在跨盘 store 上的符号链接失败）
cargo build --release --manifest-path apps/desktop-tauri/src-tauri/Cargo.toml

# 4. 量四项指标
pnpm --filter @agent-demo/desktop-tauri measure
```

环境变量（都有默认值）：`AGENT_NODE`（node 路径）、`AGENT_REPO_ROOT`、`AGENT_WORKSPACE_ROOT`。

## 验收线（任一不达标就不迁）

| 指标 | 验收线 | 实测 |
| --- | --- | --- |
| 安装包 | < 15 MB | 待测 |
| 空载工作集 | < 120 MB | 待测 |
| 冷启动 → Core ready | < 800 ms | 待测 |
| Core 经 sidecar 拉起 | < 200 ms（spawn → 收到 core.ready） | 待测 |

## 已知差距（迁移必须补齐，spike 故意不做）

1. **密钥仓库**：Electron 版用系统凭据管理器加密存 API Key；这里恒返回不可用，设置页会走它的降级分支。
2. **CSP**：`prepare-web.mjs` 直接摘掉了 index.html 的 CSP meta，因为原 CSP 没放行 `http://ipc.localhost`。真实迁移应改写 CSP（`connect-src` 加 `ipc:` 与 `http://ipc.localhost`），而不是删除。
3. **node 运行时**：现在依赖 PATH 里的 node。打包版要么随包附带 `node.exe`（约 80 MB，会吃掉体积收益），要么把 Core 改成单文件可执行或 deno compile——这是方案 A 最大的未知成本。
4. **崩溃自动重启**：Electron 版有重启退避；这里只上报 `crashed`，靠手动重启。
5. **未接**：单实例锁、全局快捷键、自动更新、代码签名、外链拦截（Tauri 默认就是 deny，等价于现有 `setWindowOpenHandler`）。
6. **窗口拖拽/无边框**：沿用系统标题栏，没复刻 Electron 的自定义标题栏。

## 结论怎么读

四项全绿只说明「壳可以换」；真正的决策点在第 3 条——**Core 的运行时要怎么随包分发**。如果 node.exe 必须随包，15 MB 的安装包目标就不成立，方案 A 的性价比要重算。
