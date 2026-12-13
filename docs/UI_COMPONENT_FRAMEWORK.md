# UI 组件框架规范

> 本文件定义渲染层 UI 的分层、命名、状态契约与动效参数。
> 组件设计参照 `Caho1/open-claude-ui`（MIT）的四层架构与交互物理观测值，
> 仪表区语法参照 `mdrbx/nerv-ui`（MIT），开机画面观感参照 `GitSquared/edex-ui`（GPL-3.0，仅理念）。
> **视觉身份仍为本项目自有 AGENT·CORE**（深色终端质感 + `#C6FF3D` 强调色）。
> 取用边界与合规说明见 `THIRD_PARTY_NOTICES.md`。

## 1. 边界

| 维度 | 决定 | 理由 |
|---|---|---|
| 样式方案 | 原生 CSS + `@import` 分片 | 不引入 Tailwind。上游组件全部是 Tailwind class，故**不直接复用其组件源码** |
| 动效方案 | Web Animations / CSS `animation` / `transition` | 不引入 framer-motion。弹簧用 CSS `linear()` 采样串复现 |
| 依赖 | 零新增 npm 依赖 | 本轮只取技术与参数，不取库 |
| 视觉 | 自有 token | Claude 的陶土色 / 暖白底、NERV 的霓虹红橙青，一个都不进 |
| 组件移植 | 只移植剥掉依赖后仍能自洽的 | `SegmentDisplay` / `WireframeLoader` 原本不依赖 motion，因此可整文件移植并署名 |
| 边框语法 | 0 圆角嵌套细框只用于 HUD 仪表区 | 既有卡片体系的 10px 圆角与边框不动 |

## 2. 四层分层

```
tokens.css      设计令牌：颜色、字号、圆角、缓动、时长、层级阴影、HUD 尺寸。唯一允许出现色值字面量的文件
primitives.css  原子能力：滚动羽化、弹簧工具类、线宽补偿、文字揭示、HUD 仪表框/空态准星、标题错位闪动
hud.css         仪表组件：线框加载器、七段读数、连接期自检读数、Arena 轨道条
base.css        基础原子控件：按钮、badge、toggle、seg、input、empty、inline-error
*.css (组件层)  shell / sidebar / thread / flow / panels / console / settings —— 各组件的结构与状态样式
```

**约束**

1. 除 `tokens.css` 外**不得出现色值字面量**（`pnpm check:contrast` 会读真实 token 校验，硬编码色会绕过校验）。
2. 新组件先问「能不能只由 tokens + primitives 组合出来」，能就不新增文件。
3. 动画只在 `motion.css`、`primitives.css`、`hud.css` 里定义 keyframes，组件层只挂 `animation` 引用。
4. `.hud-frame` 与 `.hud-cross` 都占用 `::before` / `::after`，二者**互斥**，宿主元素自身也不得再用这两个伪元素。
5. `.hud-cross` 会画出横竖导轨，**只给没有正文的地方用**（空态）；正文区用 `.hud-frame`（只有内框 + 刻度 + 扫描线）。

## 3. 组件对照表

上游 30 个组件与本项目的对应关系。状态含义：**已移植**＝机制已落入本项目；**已有等价**＝功能已具备，实现独立；**待办**＝值得补但本轮未做；**不采用**＝与产品形态不符。

| 上游组件 | 本项目实现 | 状态 |
|---|---|---|
| `ScrollFadeContainer` | `primitives.css` `.scroll-fade-y` / `.scroll-fade-x`（已挂到线程列表、内核面板、消息流、设置内容区） | **已移植**（改为纯 CSS 滚动时间轴，零 JS） |
| `ClaudeMotionPresets`（弹簧物理） | `design/spring-easing.mjs` + `tokens.css` `--ease-spring-*` | **已移植** |
| `CdsButton` / `SegmentedControl` / `StatusIndicators` | `base.css` `.button` / `.seg` / `.badge`，右栏五 Tab 用 `.seg` | 已有等价 |
| `ConfirmationDialog` | `thread-gate`（内联审批卡）+ `FileApprovalPanel` | 已有等价（用内联卡而非模态，避免中断流） |
| `ChatComposer` / `ChatComposerChin` | `ThreadConversation` 的 `.composer-pill` | 已有等价；上游的 `field-sizing: content` 自适应高度可借鉴 |
| `ChatMessageBubbles` | `.thread-msg` | 已有等价 |
| `ThinkingAccordion` | `.thread-tool-fold`（`grid-template-rows: 0fr→1fr` 折叠）、`StepInspector` | 已有等价 |
| `StreamingDiffViewer` | `DiffTab` + `ArtifactReviewPanel` 内 `DiffViewer`（支持行级选择与评论） | 已有等价 |
| `McpToolDecisionCard` | `thread-gate` + 设置页 `McpSection`（server 表单 / 工具调用 / 审计表） | 已有等价 |
| `ModelSwitcherWithTokenGauge` | `ProviderStrip` + 设置页 `ModelSection` | 已有等价 |
| `ArtifactsSplitPaneResizer` | `.panel-resizer`（右栏左边界拖拽改宽，`--panel-w` 驱动，松手才落 localStorage，双击复位） | **已移植** |
| `DraggableSessionList`（侧栏拖拽排序） | — | 不采用（分组由 `last_message_at` 推导，拖拽排序会与之直接矛盾；真做需协议加 `order` 字段并定优先级规则，属产品决策） |
| `CoworkAgentCanvas` | `TopologyFlow` | 已有等价（拓扑节点 + 阶段链） |
| `useClaudeRovingFocus` | 设置页导航 roving tabindex（方向键/Home/End 移动，整栏只占一个 Tab 位） | **已移植** |
| `useClaudeScrollPinning` | 消息流贴底检测（96px 阈值 + 「回到最新」浮标） | **已移植** |
| `TextReveal`（字符模糊消解） | `primitives.css` `.blur-in`，已挂到右栏新增评论 `.diff-comment` | **已移植** |
| `LiveMicActivityBars` / `ClaudeAudioPlayer` | — | 不采用（产品无语音输入与提示音合成） |
| `MediaLightboxViewer` / `ElementInspectHighlight` / `EpitaxyIframeBridge` | — | 不采用（无多媒体产物、无元素选择、无 iframe 产物运行时） |
| `useRateLimitBackoff` | 协议层错误码 + `RefreshScheduler` | 已有等价（由 Core 侧限流语义承载） |
| `createClaudeMainWindow` | `electron/main.ts` | 已有等价（macOS vibrancy 不用，目标平台 Windows） |

### 3.1 nerv-ui（48 组件）取用对照

只取 4 项。状态口径同上。

| 上游组件 | 本项目实现 | 状态 |
|---|---|---|
| `MonitorOverlay`（内框 / 括角 / 刻度 / 扫描线 / 扫掠） | `primitives.css` `.hud-frame`（正文区）、`.hud-cross`（空态准星） | **已移植**（20 余子元素压成 2 个伪元素，扫掠改纯 CSS） |
| `SegmentDisplay`（七段管） | `components/SegmentDisplay.tsx` | **已移植**（去定时器，数值由调用方给；颜色收敛为单色令牌） |
| `WireframeLoader`（线框八面体） | `components/WireframeLoader.tsx` | **已移植**（`pathLength=1` 归一化描边，旋转改 CSS） |
| `MonitorOverlay.animated` 的 5.6s 线性扫掠 | `primitives.css` `@keyframes hud-sweep` + `--hud-sweep-dur` | **已移植** |
| `DataGrid` / `Pagination` | 设置页自带 `.settings-table` / 审计表 | 已有等价 |
| `Tooltip` / `DropdownMenu` / `Drawer` / `SystemDialog` | `base.css` + `RightPanel` 抽屉化 + `toast` | 已有等价（原生 `title` + 内联展开，不引 portal） |
| `BarChart` / `PieChart` / `Gauge` / `SyncRatioChart` | `flow.css` 阶段链 + 用量条形 + Arena 轨道条 | 已有等价（按上游自己的设计禁令，**不用圆环与饼图**，改 rails / stacks） |
| `NavigationTabs` / `Stepper` / `Breadcrumb` | `.right-tabs` / `.flow-stages` / 设置页导航 | 已有等价 |
| `EmergencyBanner` / `PatternAlert` / `ClassifiedOverlay` / `SeeleMonolith` / `TitleScreen` | — | 不采用（叙事性装饰，与工具型工作台无关） |
| `SurveillanceGrid` / `TargetingContainer` / `TargetingReticle` / `PilotCard` / `MagiSystemPanel` | — | 不采用（监控墙 / 人物卡语义，无对应数据模型） |
| `HexGridBackground` / `MonitorOverlay.variant='alert'` 的斜纹警示带 | — | 暂不采用（背景纹理与警示带会与已有拓扑底纹冲突） |
| `Skeleton` / `WireframeLoader` 之外的加载态 | `base.css` `.skeleton` + `.spin` | 已有等价（线框加载器只用于「多路由并行」与「MCP 连接中」这类仪表场景） |
| `ThemeProvider` | `tokens.css` + `:root[data-theme]` | 已有等价 |
| `tailwind.preset.js` / `skills/nerv-ui` | — | 不引入（坚持原生 CSS；agent skill 与本项目无关） |

### 3.2 edex-ui 取用对照（仅理念，零代码）

| 上游内容 | 本项目实现 | 状态 |
|---|---|---|
| 开机画面标题错位闪动（两片 `clip-path` + 反向横移） | `primitives.css` `.glitch-mark` | **重写**（仅作用于 hero 短标语，静息态完全静止，悬停/聚焦才动） |
| 开机画面「居左下 / 等宽 / 点线对齐」的自检排版 | `components/BootReadout.tsx` | **重写**（只显示真实握手事实，不做定时逐条点亮的假进度） |
| 全屏扫描线 / 磷光层 | `primitives.css` `.hud-frame` 的扫描线 | **重写**（限定在仪表区，不做全应用覆盖——长文阅读会受影响） |
| 模块化面板栅格（`mod_cpuinfo` / `mod_netstat` 各占一列） | 现有三栏 + 右栏五 Tab | 已有等价 |
| 真终端（xterm.js 封装）、系统监控、屏上键盘、three.js 地球、音效 | — | 不采用（GPL 不兼容；真终端如需引入应直接走 MIT 的 xterm.js + node-pty，属新特性） |

## 4. 交互物理规范

### 4.1 缓动

| 令牌 | 曲线 | 用在哪 |
|---|---|---|
| `--ease-out` / `--ease-swift` | `cubic-bezier(.16, 1, .3, 1)` | 结构变化、面板入场、状态反馈 |
| `--ease-in-out` | `cubic-bezier(.65, 0, .35, 1)` | 需要对称进出的位移 |
| `--ease-press` | `cubic-bezier(.32, .72, 0, 1)` | 按压塌陷（配合 `--dur-0`） |
| `--ease-overshoot` | `cubic-bezier(.34, 1.3, .64, 1)` | 需要「果冻感」的一次性强调 |
| `--ease-expand` | `cubic-bezier(.19, 1, .22, 1)` | `grid 0fr → 1fr` 折叠展开 |

### 4.2 弹簧（`linear()` 采样）

由 `design/spring-easing.mjs` 生成，参数为二阶阻尼振子的 `k / c / m`。

| 令牌 | ζ | 超调 | 收敛时长 | 用在哪 |
|---|---|---|---|---|
| `--ease-spring-bouncy` | 0.612 | +8.7% | 317ms | 状态点、小图标出入场、高频微弹 |
| `--ease-spring-snappy` | 0.783 | +1.9% | 422ms | 消息上浮、卡片入场（`--dur-spring`） |
| `--ease-spring-snap` | 0.566 | +11.5% | 459ms | 审批卡强调、气泡弹出、校验页小球 |
| `--ease-spring-zero` | 3.651 | 0% | 362ms | 面板宽度/位移——过阻尼，绝不越界 |
| `--ease-spring-soft` | 0.800 | +1.5% | 377ms | Toast、对话框居中 |

**选择规则**

- 位移距离 > 100px，或元素贴边：用 `--ease-spring-zero`（零过冲，不能撞边）。
- 用户高频操作（点击、切换）：用 `--ease-spring-bouncy`，时长短、回弹小。
- 一次性告知（审批、报错）：用 `--ease-spring-snap`，回弹明显但只出现一次。
- 列表批量入场：不要用弹簧，用 `fade-in` + 18ms 级联（见 `motion.css`），否则整屏一起弹。

### 4.3 时长

| 令牌 | 值 | 用在哪 |
|---|---|---|
| `--dur-0` | 60ms | 按压、focus 环显现 |
| `--dur-1` | 120ms | hover 变色、Tab 切换 |
| `--dur-2` | 220ms | 菜单、折叠、tooltip |
| `--dur-3` | 400ms | 面板滑入、抽屉 |
| `--dur-4` | 600ms | 大块内容入场 |
| `--dur-spring` | 460ms | 弹簧动画固定时长（最长的 `snap` 需 459ms） |

### 4.4 几何

| 令牌 | 值 | 说明 |
|---|---|---|
| `--radius-nested` | `calc(var(--radius) - 4px)` | 父子嵌套时子级圆角，避免内外弧错位 |
| `--radius-card` | `calc(var(--radius) + 4px)` | 卡片外圆角 |
| `--radius-pill` | `999px` | 胶囊（composer、badge） |
| `--hairline` | DPR < 1.5 为 `1px`，≥ 1.5 为 `0.5px` | 视网膜屏 1 物理像素线 |
| `--scroll-fade-size` | `28px` | 滚动边缘羽化距离 |

### 4.5 三条容易被做错的交互细节

**面板拖拽改宽**（`.panel-resizer`）

- 热区 7px、视觉只画 1px，压住左边框：`left: -3px`，避免占用内容宽度。
- 拖动中只更新 React state，`pointerup` 才写 localStorage —— 否则一次拖拽会写上百次盘。
- 双击复位到 `PANEL_WIDTH.fallback`（420px）。
- 宽度用 `--panel-w` 内联在 `aside` 上，不写进 `.app` —— 写进祖先会让 `@media` 的窄屏规则全部失效。
- `<=1024px` 下面板抽屉化，此时隐藏手柄（没有可拖的边界）。

**消息流贴底**

- 判定：`scrollHeight - scrollTop - clientHeight < 96`（约一行半）。
- 用户上翻后**停止自动跟随**，否则流式输出会把他不断拽回底部。
- 脱离贴底时出现「回到最新」浮标；切换线程时强制复位为贴底。
- `onScroll` 里用函数式 `setPinned` 做同值短路，避免每个滚动事件都触发渲染。

**键盘漫游焦点（roving tabindex）**

- 整条设置导航只保留一个 Tab 停留位（当前项 `tabIndex=0`，其余 `-1`）。
- 方向键上下/左右移动并同步切换分区，`Home` / `End` 跳到首尾。
- 不做这一步的话，用户要连按 7 次 Tab 才能离开导航。

## 5. 状态契约

每个数据驱动组件必须实现五态，缺一即视为未完成：

| 状态 | 要求 |
|---|---|
| `idle` | 有内容就渲染；无内容给空态文案 + 下一步动作，**不留白** |
| `loading` | 骨架或 `shimmer`，禁止用「转圈遮住整块」 |
| `empty` | 与 `error` 区分：空态是「还没有数据」，不是「出错了」 |
| `error` | `describeError()` 转人话 + 重试入口（`inline-error`），禁止把 RPC 原文直接抛给用户 |
| `running` | 持续态用低频脉冲（`pulse-dot`），禁止呼吸灯式高频闪烁 |

## 6. 校验

```bash
pnpm typecheck         # 五个包类型检查
pnpm test              # 180 个用例
pnpm check:contrast    # 读取真实 tokens.css，深浅双主题 WCAG 对比度
pnpm check:primitives  # 用真实 Electron 引擎验证滚动时间轴/遮罩/hairline/HUD 原语
pnpm gen:spring        # 重新生成弹簧 linear() 串（改参数后粘回 tokens.css）
```

`check:primitives` 是**实机**校验：它启动 Electron 加载 `design/scroll-fade-check.html`，
断言 `--sf-top/--sf-bottom` 被 `ScrollTimeline` 驱动到 28px，并动态注入 `.hud-frame` /
`.hud-cross` / `.glitch-mark` 节点，读伪元素的计算值断言：内框线宽取 `--hairline`、
内框 3 层背景、扫掠动画名为 `hud-sweep`、准星 11 层且 `z-index: -1`、闪动有 `clip-path`
且静息为 `paused`。只做静态审查看不出这类问题——本项目就踩过一次「首帧时间轴未激活，
读到 0px 误判为失效」。

> 伪元素不在 DOM 里，只能通过 `getComputedStyle(el, '::before')` 读；统计 `background-image`
> 层数时**不能用正则切逗号**（gradient 的实参也带逗号），必须按括号深度扫描。

组件级视觉验收：`design/hud-check.html`（真实 `styles.css`）+ `design/shot-hud.cjs`
（用 Electron 离屏 `paint` 事件取最后一帧落 PNG，产物 `design/shot-hud.png`）。
两者都不进入构建产物。
