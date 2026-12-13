# Third-Party Notices

本项目按项目规范复用开源资源。第三方组件通过 npm 依赖使用；仅 `packages/plugins/tests/fixtures` 下的测试基线是从上游逐字节复制的插件样例（见下文 Test Fixtures），其余**未将上游源码 fork 或复制进业务代码**。完整许可证文本随各包分发在 `node_modules` 中。

## Runtime / Build Dependencies

| 项目 | 锁定版本 | 许可证 | 用途 | 上游 |
|---|---:|---|---|---|
| vscode-jsonrpc | 10.0.2 | MIT | Core 与 Electron Main 的 stdio JSON-RPC 2.0 传输 | https://github.com/microsoft/vscode-languageserver-node |
| electron | 45.7.0 | MIT | 桌面壳与 Core 子进程运行环境 | https://github.com/electron/electron |
| electron-vite | 6.0.0 | MIT | Electron 主进程/预加载/渲染层构建 | https://github.com/alex8088/electron-vite |
| react | 19.3.1 | MIT | 渲染层 UI | https://github.com/facebook/react |
| react-dom | 19.3.1 | MIT | 渲染层 DOM 运行时 | https://github.com/facebook/react |
| vite | 8.4.2 | MIT | 渲染层开发与构建 | https://github.com/vitejs/vite |
| @vitejs/plugin-react | 6.3.1 | MIT | React 的 Vite 插件 | https://github.com/vitejs/vite-plugin-react |
| @deepseek-ai/cordis | 4.1.0 | MIT | dsh 同款插件运行时（插件加载、依赖注入、生命周期） | https://github.com/deepseek-ai/deepseek-harness/tree/HEAD/vendor/cordis |
| @deepseek-ai/schemastery | 3.19.0 | MIT | dsh 插件 `Config` 的 Standard Schema 实现 | https://github.com/deepseek-ai/deepseek-harness/tree/HEAD/vendor/schemastery |
| yaml | 2.9.1 | ISC | 解析 `cordis.yml` / `cordis.patch.yml` 组合层（含 `!!js` 标签） | https://github.com/eemeli/yaml |
| semver | 7.8.6 | ISC | `engines.dsh` 兼容性判断 | https://github.com/npm/node-semver |
| typescript | 5.9.3 | Apache-2.0 | 类型检查与类型产物 | https://github.com/microsoft/TypeScript |
| tsup | 9.0.0 | MIT | Core 单文件打包 | https://github.com/egoist/tsup |
| tsx | 4.23.15 | MIT | Core 开发期 TypeScript 运行 | https://github.com/privatenumber/tsx |
| zod | 4.6.7 | MIT | RPC 参数运行时校验与 JSON Schema 生成 | https://github.com/colinhacks/zod |
| vitest | 5.1.2 | MIT | 单元测试与集成测试 | https://github.com/vitest-dev/vitest |
| @types/node | 26.6.12 | MIT | Node.js 类型 | https://github.com/DefinitelyTyped/DefinitelyTyped |
| @types/semver | 7.7.1 | MIT | semver 类型 | https://github.com/DefinitelyTyped/DefinitelyTyped |
| @types/react | 19.3.3 | MIT | React 类型 | https://github.com/DefinitelyTyped/DefinitelyTyped |
| @types/react-dom | 19.3.0 | MIT | React DOM 类型 | https://github.com/DefinitelyTyped/DefinitelyTyped |

## Platform Built-ins

- `node:sqlite` 为 Node.js / Electron 内置模块，不通过 npm 分发，不引入额外第三方许可证。
- SQLite 本身为 Public Domain，详见 https://www.sqlite.org/copyright.html。

## Standards & Protocol References

UI 重构与 MCP / Arena 能力补齐**未新增任何 npm 依赖**，以下仅为协议与行为对齐的依据：

| 项目 | 依据版本 | 许可证 | 用途 | 上游 |
|---|---|---|---|---|
| Model Context Protocol（规范） | 2025-06-18，stdio 传输 | Apache-2.0（由 MIT 过渡而来） | `packages/core/src/mcp` 按规范实现 `initialize` / `notifications/initialized` / `tools/list` / `tools/call`、JSON-RPC 2.0 换行分帧 | https://github.com/modelcontextprotocol/modelcontextprotocol |

## Behaviour Alignment (no source ported)

- `packages/core/src/mcp/mcp-service.ts` 的子进程环境变量白名单（`INHERITED_ENV_KEYS`）与单行 4MB 分帧上限，语义上对齐 `@modelcontextprotocol/sdk`（MIT，https://github.com/modelcontextprotocol/modelcontextprotocol/tree/main/src/ts/sdk）的 `StdioClientTransport`。本项目为**独立实现**，未复制该 SDK 源码，也未引入其依赖。
- `packages/core/src/arena/arena-service.ts` 的并行多路由对比与 `fastest_success` 判胜规则为自研逻辑，无上游代码来源。

## Ported Techniques: Caho1/open-claude-ui

| 项 | 内容 |
|---|---|
| 上游 | https://github.com/Caho1/open-claude-ui |
| 许可 | MIT License, Copyright (c) 2026 Caho1 |
| 取用版本 | `main` 分支，取用于 2026-12-12（该仓库 2026-10-14 创建，更新频繁，未固定 commit） |
| 取用范围 | **仅纯 CSS 技术与物理参数**，共 4 项，见下表 |
| 未取用 | 该仓库 30 个 React 组件源码（Tailwind class + framer-motion 实现）、Claude 视觉身份（陶土色 / 暖白底 / 20px 圆角 / 系统字体栈） |

| # | 移植内容 | 落地位置 | 方式 |
|---|---|---|---|
| 1 | 滚动边缘羽化的 **8 停靠点非线性 α 序列**（`0.051 / 0.149 / 0.302 / 0.502 / 0.702 / 0.851`，位置按 15/30/45/60/75/87% 分布）与 28px 羽化距离 | `apps/desktop/src/styles/primitives.css` | 数值取自上游 `ScrollFadeContainer.tsx` 的 gradient 常量；驱动方式改为**纯 CSS 滚动时间轴**（`animation-timeline: scroll(self block)` + `@property` 注册 `<length>`），上游原实现依赖 `onScroll` 事件 + React state，本实现零 JS、零监听 |
| 2 | **二阶阻尼振子归一化位移解析解**（欠阻尼 / 临界阻尼 / 过阻尼三分支） | `design/spring-easing.mjs` | 公式移植，用于把弹簧参数采样成 CSS `linear()` 缓动串 |
| 3 | 四组弹簧总线参数（`600/30`、`320/28`、`450/24`、`1200/80/m0.1`） | `apps/desktop/src/styles/tokens.css`（`--ease-spring-*`） | 上游标注的 Claude.app 取证值；本项目采样后实测超调 +8.7% / +1.9% / +11.5% / 0%，与其文档标注的 +8.8% / +1.9% 一致 |
| 4 | **双环层级阴影**（inset ring + 外投影分档）与**同心圆角**（子级 R − 内边距 P）思路 | `tokens.css`（`--elev-1..3`、`--field-ring-*`、`--radius-nested`）+ `primitives.css` | 结构思路借用，色值全部换成本项目 `--line` / `--accent` 令牌，未使用其 `rgba(0,0,0,x)` 与 `--cds-*` 值 |

**合规说明**

1. 未新增任何 npm 依赖：上游的 `framer-motion` / `lucide-react` / `tailwindcss` 均**未安装**，项目仍为原生 CSS + Web Animations。
2. 未复制上游源文件到本仓库；第 2 项为算法（数学公式）移植，第 1、3、4 项为**观测值与结构思路**的重新实现。
3. 上游仓库自称「基于 REA 对 Anthropic 客户端反编译的高保真还原」。MIT 覆盖其**代码**，但不当然覆盖其复现的**视觉外观与商标**。因此本项目只取不承载品牌识别的技术参数（渐隐 α 序列、弹簧物理常数、圆角/阴影结构），**不采用 Claude 的配色、字体与整体版式**，视觉身份仍为自有 AGENT·CORE（`#C6FF3D` + 深色终端质感）。若后续要照搬其组件外观，需另行评估商标与不正当竞争风险。
4. 上游未固定 commit 即取用，若需长期同步，按下方 `Fork / Sync Policy` 第 2 条登记基线 commit。

## Ported Code: mdrbx/nerv-ui

| 项 | 内容 |
|---|---|
| 上游 | https://github.com/mdrbx/nerv-ui（npm `@mdrbx/nerv-ui` v1.0.8） |
| 许可 | MIT License, Copyright (c) mdrbx |
| 取用版本 | `master` 分支，取用于 2026-12-12；该仓库 2026-03 创建，仍活跃，未固定 commit |
| 取用范围 | 1 个视觉语法（HUD 仪表框）+ 2 个零依赖组件（`SegmentDisplay`、`WireframeLoader`）+ 1 份设计规则文档 |
| 未取用 | 该仓库 48 个组件中的其余 46 个、`tailwind.preset.js`、`skills/nerv-ui` agent skill |

| # | 取用内容 | 落地位置 | 改动方式 |
|---|---|---|---|
| 1 | `MonitorOverlay` 的**框套框语法**：内框 + 四角括角 + 左右刻度尺 + 磷光扫描线 + 周期性扫掠光带 | `apps/desktop/src/styles/primitives.css`（`.hud-frame` / `.hud-cross`）+ `hud.css` | 上游用 20 余个子 `<div>` 逐条绘制、并用 framer-motion 动画化扫掠（`top: -18% → 104%`, 5.6s）。本项目压缩为**两个伪元素的多层渐变**，零额外 DOM；扫掠改为纯 CSS `@keyframes`。配色由 `--hud-*` 令牌驱动，**未使用其 NERV 五套霓虹色值** |
| 2 | `SegmentDisplay` 的**七段路径几何与段码表** | `apps/desktop/src/components/SegmentDisplay.tsx` | 移除内部倒计时 `setInterval`（数值改为完全由调用方传入，避免出现与真实耗时无关的假读数）；移除 framer-motion 与 Tailwind；颜色收敛为单色令牌 `--seg-on/--seg-off/--seg-glow` |
| 3 | `WireframeLoader` 的**线框八面体几何**（外菱形 + 内菱形 + 十字 + 四条结构斜线） | `apps/desktop/src/components/WireframeLoader.tsx` | 描边展开改用 `pathLength=1` 归一化 + `stroke-dasharray` CSS 动画逐级 `animation-delay`；旋转改用 `transform-style: preserve-3d` + CSS keyframes，去掉 perspective 包装层 |
| 4 | `DESIGN-REFERENCES.md` 的**密度与边框禁令**（细线优先、嵌套框、标签挂在机架上、rails / stacks / zones 代替圆环与饼图） | 设计约束，不产生代码 | 只作为判断依据，未复制文案 |

**合规说明**

1. 仍未新增任何 npm 依赖：其 `peerDependencies` 中的 `framer-motion` 与 `tailwindcss` **均未安装**，项目保持原生 CSS + Web Animations。第 2、3 项虽移植了组件源码，但已剥离上述两个依赖，并在文件头标注了来源与改动。
2. 第 2、3 项属**源代码移植**（非仅思路），已在文件头注明「来源：mdrbx/nerv-ui（MIT）」并说明改动点，符合 MIT 的署名要求。
3. 其视觉语言为 NERV / EVA 风格（`border-radius: 0` + 霓虹红橙青）。本项目**未采用其配色**，强调色仍为 `#C6FF3D`；`border-radius: 0` 风格的嵌套细框只用于新增的 HUD 仪表区（终端视图、空态准星），既有卡片体系的 10px 圆角与边框未改动。
4. 上游 README 声明该库为「独立同人项目，与《新世纪福音战士》权利方无关、未获授权」。本项目仅取其通用仪表框几何（矩形框线、刻度、扫描线），不涉及角色、名称与标识。

## Behaviour Alignment（no source ported）: GitSquared/edex-ui

| 项 | 内容 |
|---|---|
| 上游 | https://github.com/GitSquared/edex-ui（45028★ / 3238 fork，**已归档**，最后一次提交 2021-10-19） |
| 许可 | **GPL-3.0** ⚠️ 与本项目许可不兼容 |
| 取用范围 | **仅理念，零代码**。未复制其任何 CSS/JS/HTML 片段，未引入 xterm.js 或 `systeminformation` 等其依赖 |
| 取用内容 | 开机画面「两片 `clip-path` + 反向横移」的标题错位闪动观感 → `primitives.css` 的 `.glitch-mark`（按原理重写，仅作用于短标语，静息态完全静止）；自检序列的「居左下 / 等宽 / 点线对齐」排版 → `BootReadout` 组件（数据全部来自真实握手结果，不做假进度） |
| 未取用 | 其终端实现（xterm.js 封装）、系统监控（`cpuinfo` / `ramwatcher` / `netstat` / `toplist`）、屏上键盘、three.js 地球、文件管理器、音效 |

**合规说明**

1. GPL-3.0 具有传染性：把其代码并入本应用会要求整体以 GPL-3.0 分发。因此**一行代码都未复制**，只按可自由使用的「思想与观感」重新实现。
2. 该仓库已归档 5 年，不存在跟踪上游变更的必要；如未来需要真终端能力，应直接引入 MIT 许可的 `xterm.js` + `node-pty`，而非经 edex-ui。

## Not Used: VertexGuard

用户提供的 `https://github.com/augustdev290/VertexGuard` 返回 404（仓库不存在或无权访问）。全站同名候选为 `xxxlencerfence/VertexGuard`（1★）：

- Vite + React 19 + Tailwind 4 + recharts + `motion` 的 AI Studio 风格脚手架；
- **无 LICENSE 文件**，默认保留所有权利，代码不可复用；
- 经与用户确认后**跳过**，未取用任何内容。

## Design Reference（本项目内部资产，非第三方）

| 文件 | 说明 |
|---|---|
| `design/agent-core-prototype.html` | 本次 UI 重构的设计语言来源（深色底 + 荧光绿 `#C6FF3D` 强调色、三栏骨架、审批卡、流式光标、底部状态栏）。设计稿为项目自有产物，非外部开源项目，因此不涉及第三方许可。 |
| `design/ui-refactor-preview.html` | 视觉验收用静态对照页（两屏 1440×880），以 `<link>` 直接引用真实 `apps/desktop/src/styles.css`，不进入构建产物。 |
| `design/hud-check.html` + `design/shot-hud.png` | HUD 组件验收页与实机截图（由 `design/shot-hud.cjs` 用真实 Electron 引擎离屏渲染产出），不进入构建产物。 |
| `design/legacy/styles.pre-ui-refactor.css` | 重构前 8008 行 CSS 的完整备份，仅作回溯用，**不参与构建**。 |

设计语言落地位置：`apps/desktop/src/styles/tokens.css`（深浅双主题同一套 token，强调色 `#C6FF3D`）+ `base` / `primitives` / `hud` / `shell` / `sidebar` / `thread` / `flow` / `panels` / `console` / `settings` / `motion` 十一个语义分片，由 `styles.css` 统一 `@import`。全部为手写原生 CSS，未使用 Tailwind / Radix / Motion 等 UI 框架，亦未移植其源码。

## Test Fixtures

`packages/plugins/tests/fixtures` 下的文件是从 deepseek-harness（MIT）逐字节复制的插件样例，仅用于兼容性测试，不进入构建产物。来源、路径与说明记录在 `packages/plugins/tests/fixtures/provenance/sources.json`：

| 目录 | 上游路径 | 许可证 |
|---|---|---|
| `dsh-decoration` | `packages/preset/agent-preset/skills/dsh-doc/templates/decoration` | MIT |
| `dsh-mcp-bundle` | `packages/preset/agent-preset/skills/dsh-doc/templates/mcp` | MIT |
| `dsh-message-quotes` | `packages/session/message-quotes` | MIT |
| `tutorial` | `docs/user/develop/basic/*`、`docs/cordis-tutorial/01-first-plugin.md` 的 JS 等价转写 | MIT |

## Reference Only

- `electron-vite/electron-vite-react`（MIT，https://github.com/electron-vite/electron-vite-react）：参考其 Electron + Vite + React 工程组织方式，未复制源文件，因此不构成源码 fork。

## Fork / Sync Policy

1. 需要深度定制且无法通过依赖满足时，才 fork 到 `third_party/<project>`。
2. 每个 fork 必须保留上游 `LICENSE`、版权声明，并新增 `UPSTREAM.md` 记录上游地址、基线 commit 与同步日期。
3. 测试基线复制件必须登记在 `packages/plugins/tests/fixtures/provenance/sources.json`，并保持逐字节一致、不修改上游逻辑。
4. 依赖版本由 `pnpm-lock.yaml` 锁定；升级依赖时重新执行 `pnpm typecheck` 与 `pnpm build`。
5. 定期检查上游安全公告与关键更新；对 fork 的组件按 `UPSTREAM.md` 记录的基线同步补丁。
