# 插件开发指南（dsh 兼容）

> 面向插件开发者：从环境准备到发布上线的完整可执行流程。
> 适用版本：`@agent-demo/plugins` 0.1.0 · 宿主声明的 dsh 兼容版本 `0.3.0` · Cordis `4.1.0`
> 更新日期：2026-12-12

## 目录

1. [开发环境准备](#1-开发环境准备)
2. [项目初始化配置](#2-项目初始化配置)
3. [核心开发规范](#3-核心开发规范)
4. [API 调用说明](#4-api-调用说明)
5. [调试与测试方法](#5-调试与测试方法)
6. [打包构建流程](#6-打包构建流程)
7. [发布上线步骤](#7-发布上线步骤)
8. [常见问题排查](#8-常见问题排查)
9. [附录：检查清单与术语](#9-附录检查清单与术语)

---

## 1. 开发环境准备

### 1.1 必备工具

| 工具 | 版本要求 | 用途 | 验证命令 |
|---|---|---|---|
| Node.js | **>= 20.19**（推荐 24.x） | 运行 Core 与插件 | `node -v` |
| pnpm | **>= 10**（仓库锁定 12.11.2） | 依赖与工作区管理 | `pnpm -v` |
| TypeScript | 5.9.x | 类型检查 | `pnpm exec tsc -v` |
| Git | 任意近期版本 | 版本管理 | `git --version` |

### 1.2 可选增强工具

| 能力 | 启用条件 | 说明 |
|---|---|---|
| Codex 代码生成 | `AGENT_PLUGINS_CODEGEN=codex` 或设置 `AGENT_PLUGINS_CODEX_CLI` | 未配置时自动使用内置 Mock 生成器 |
| Claude 语义解析 | 设置 `ANTHROPIC_API_KEY` | 未配置或调用失败时回退到规则解析 |
| 性能基准 | 无需额外依赖 | `pnpm --filter @agent-demo/plugins bench` |

### 1.3 宿主仓库结构

```text
agent-demo/
├─ packages/protocol/     # 协议唯一真实源（插件 RPC 类型）
├─ packages/plugins/      # 插件宿主：加载、调度、隔离、生成、NL 编排
├─ packages/core/         # Core 子进程；plugin.* RPC 入口
└─ docs/                  # 架构、RPC、基准与验证文档
```

首次准备：

```sh
pnpm install
pnpm typecheck
pnpm --filter @agent-demo/plugins test
```

### 1.4 环境变量

| 变量 | 默认值 | 说明 |
|---|---|---|
| `AGENT_PLUGINS_CONCURRENCY` | `8` | 插件装载并发闸门 |
| `AGENT_PLUGINS_DSH_VERSION` | `0.3.0` | 对外声明的 dsh 兼容版本，用于 `engines.dsh` 判断 |
| `AGENT_PLUGINS_CODEGEN` | `auto` | `auto` / `mock` / `codex` |
| `AGENT_PLUGINS_CODEX_CLI` | 空 | Codex CLI 路径；设置后 `auto` 才会调用 CLI |
| `AGENT_PLUGINS_NLU` | `auto` | `auto` / `heuristic` / `claude` |
| `ANTHROPIC_API_KEY` | 空 | 配置后 `auto` 使用 Claude 解析意图 |
| `AGENT_PLUGINS_CLAUDE_MODEL` | `claude-sonnet-4-5` | Claude 模型名 |
| `AGENT_CORE_WORKSPACE` | 进程 cwd | Core 工作区；相对模块路径以此为基准 |
| `AGENT_CORE_DATA_DIR` | `./.agent-data` | SQLite 与本地数据目录 |
| `AGENT_CORE_AUTH_TOKEN` | 随机生成 | Core 本地 Bearer Token |

**必须遵循**

- 插件包声明 `"type": "module"`，**仅支持 ESM**。
- `@deepseek-ai/cordis` 与 `@deepseek-ai/schemastery` 必须放在 **`peerDependencies`**，同时用 `devDependencies` 提供本地开发副本；**禁止**放入 `dependencies`，否则可能出现第二份 Cordis 实例。
- 插件依赖的 Node 版本与宿主一致或更低；构建目标推荐 `node20`。

---

## 2. 项目初始化配置

### 2.1 最小目录模板

> 本仓库的 [examples/hello-plugin](../examples/hello-plugin) 是按本节模板落地的**可运行示例**，可直接复制后改造。

```text
dsh-hello-plugin/
├─ package.json
├─ tsconfig.json
├─ tsup.config.ts
├─ cordis.patch.yml        # 以组合包形式交付时必需
├─ src/
│  └─ index.ts             # 插件入口
└─ lib/                    # 构建产物（不提交）
```

### 2.2 `package.json` 模板

```json
{
  "name": "dsh-hello-plugin",
  "version": "0.1.0",
  "description": "示例插件：加载时打印问候语",
  "type": "module",
  "main": "./lib/index.js",
  "types": "./lib/index.d.ts",
  "exports": {
    ".": {
      "types": "./lib/index.d.ts",
      "default": "./lib/index.js"
    }
  },
  "files": ["lib", "cordis.patch.yml", "README.md"],
  "engines": {
    "dsh": ">=0.3.0"
  },
  "peerDependencies": {
    "@deepseek-ai/cordis": "~4.1.0",
    "@deepseek-ai/schemastery": "~3.19.0"
  },
  "devDependencies": {
    "@deepseek-ai/cordis": "4.1.0",
    "@deepseek-ai/schemastery": "3.19.0",
    "tsup": "^9.0.0",
    "typescript": "5.9.3"
  },
  "dsh": {
    "bundle": { "patch": "./cordis.patch.yml" }
  },
  "license": "MIT"
}
```

**字段约束**

- `dsh.bundle.patch`：组合包入口。`plugin.loadBundle` 会读取该 patch 并逐行挂载；单文件或文件数组均可。
- `engines.dsh`：宿主不满足时插件拒绝激活（诊断 `ENGINES_DSH_MISMATCH`）。
- `exports`：必须能被 Node 解析；ESM-only 包使用 `default` 条件即可。

### 2.3 `tsconfig.json` 模板

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "verbatimModuleSyntax": true,
    "skipLibCheck": true,
    "declaration": true,
    "outDir": "lib"
  },
  "include": ["src/**/*.ts"]
}
```

### 2.4 `tsup.config.ts` 模板

```ts
import { defineConfig } from 'tsup'

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  platform: 'node',
  target: 'node20',
  outDir: 'lib',
  dts: true,
  clean: true,
  sourcemap: true,
  // 宿主运行时只允许一份 Cordis / Schemastery
  external: ['@deepseek-ai/cordis', '@deepseek-ai/schemastery']
})
```

### 2.5 `cordis.patch.yml` 模板

```yaml
# 组合包层：id 为插件行唯一标识，name 为包名或相对本文件的模块路径
- insert:
    - id: hello-plugin
      name: dsh-hello-plugin
      config:
        greeting: Hi
        maxRetries: 5
```

覆盖已有行时只写需要改的字段：

```yaml
- id: hello-plugin
  config:
    greeting: Hello
  disabled: false
```

**组合层语义**

- 后应用的层按 `id` **整行胜出**；`config` 是整体替换，**不是深合并**，覆盖时必须重述所有需要的键。
- `disabled: true` 的行不会挂载；`inject` 可显式声明该行依赖的服务。
- `name` 为包名时按 Node 解析；为 `./`、`../`、绝对路径时**相对该 patch 文件**解析。
- `!!js` 表达式在挂载时以 `ctx` 求值（例如 `!!js "ctx.port ?? 8080"`）。**只应加载可信 patch**。

### 2.6 入口代码模板（零依赖形态）

```ts
// src/index.ts
import type { Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'

export const name = 'hello-plugin'

export interface Config {
  greeting: string
  maxRetries: number
}

export const Config: Schema<Config> = Schema.object({
  greeting: Schema.string().default('Hello').description('问候语前缀'),
  maxRetries: Schema.number().default(3).description('重试次数')
})

export function apply(ctx: Context, config: Config): void {
  ctx.effect(() => {
    const logger = ctx.logger(name)
    logger.info('plugin loaded', { greeting: config.greeting })
    return () => logger.info('plugin disposed')
  })
}
```

### 2.7 增强形态模板（可被自然语言触发）

```ts
// src/index.ts —— 直接导出 capabilities，无额外运行时依赖
import type { Context } from '@deepseek-ai/cordis'

export const name = 'order-stats'

export const capabilities = [
  {
    name: 'summarize',
    summary: '按状态汇总订单数量',
    triggers: ['订单汇总', '订单统计', 'summarize orders'],
    tags: ['orders'],
    parameters: [
      {
        name: 'status',
        type: 'string' as const,
        required: false,
        default: 'all',
        enum_values: ['all', 'paid', 'refunded']
      }
    ],
    handler(input: Record<string, unknown>) {
      const status = typeof input.status === 'string' ? input.status : 'all'
      return { status, total: 0 }
    }
  }
]

export function apply(ctx: Context): void {
  ctx.effect(() => () => {})
}
```

> 在宿主 monorepo 内开发时，可用 `@agent-demo/plugins` 的 `definePlugin()` 获得完整类型推导；对外分发建议使用上面的零依赖写法。

### 2.8 注册到宿主（两种方式）

| 场景 | RPC | 参数要点 |
|---|---|---|
| 单个模块 / 内联模块 | `plugin.load` | `module_id`、`plugin_id`、`config`、`isolation` **四个键都必须出现**（可空） |
| dsh 组合包（含 patch） | `plugin.loadBundle` | `package_dir`（建议绝对路径）、`layer_id`（可空） |

### 2.9 初始化校验清单

- [ ] `package.json` 含 `type: module`、`exports`、`dsh.bundle.patch`
- [ ] `engines.dsh` 与宿主兼容版本匹配
- [ ] `@deepseek-ai/cordis`、`@deepseek-ai/schemastery` 仅在 `peerDependencies` + `devDependencies`
- [ ] `tsconfig` 开启 `strict`
- [ ] `cordis.patch.yml` 的 `id` 唯一、`name` 可解析
- [ ] `pnpm typecheck` 通过

---

## 3. 核心开发规范

### 3.1 插件契约

插件是一个 ESM 模块，导出以下字段（均为可选，`apply` 或类插件至少有一个）：

| 导出 | 类型 | 说明 |
|---|---|---|
| `name` | `string` | 诊断与日志标识；省略时用模块名 |
| `apply` | `(ctx, config) => void \| Promise \| Disposer` | 函数形态入口 |
| `default` | `object \| class \| function` | 对象形态（含 `apply`）或 `Service` 子类 |
| `Config` | Standard Schema | 配置校验与默认值；推荐 Schemastery |
| `inject` | `string[] \| Record<string, unknown>` | 依赖服务；缺失时插件停在 `waiting_dependencies` |
| `provide` | `string \| string[]` | 对外提供的服务名 |
| `capabilities` | `Capability[]` | 可被 NL 触发的能力声明 |

**必须遵循**

- `apply` **不得返回非 disposer 的普通值**；返回函数会被当作清理函数，返回 Promise 会被等待，其余返回值会被宿主忽略但可能触发 Cordis 告警。
- 插件注册的一切副作用（定时器、事件监听、服务、工具）**必须**通过 `ctx.effect` 注册，确保卸载时回收。
- **禁止**调用 `process.exit`、`process.abort`；**禁止**注册无法回收的全局监听。
- 长时间任务必须自行设上限：宿主**不会**对 `capability.handler` 强制超时。

### 3.2 生命周期

| 状态 | 含义 | 常见原因 |
|---|---|---|
| `registered` | 已登记但未挂载 | 停用后重新启用前 |
| `loading` | `apply` 正在执行 | 异步初始化 |
| `active` | 正常运行 | — |
| `waiting_dependencies` | `inject` 的服务未注册 | 依赖插件未加载 |
| `failed` | 加载或执行失败 | `apply` 抛错、配置非法、`engines.dsh` 不匹配 |
| `disabled` | 被显式停用 | `plugin.enable(false)` |
| `unloading` | 正在卸载 | `plugin.unload` / `plugin.reload` |

### 3.3 配置规范

- **凡是不同部署可能取不同值的参数，都必须定义为配置字段**，不得硬编码。
- 默认值写在 Schema 内；缺失字段由宿主补齐（`plugin.inspect` 的 `config_fields` 可查看）。
- 配置非法时应**在加载期失败**（诊断 `PLUGIN_APPLY_FAILED` / `pluginLoadFailed`），而不是运行期静默降级。
- 密钥只从环境变量或宿主注入读取，**禁止**写入 patch、日志或返回值。

```ts
export const Config = Schema.object({
  endpoint: Schema.string().required(),
  timeoutMs: Schema.number().default(30_000),
  mode: Schema.union(['fast', 'accurate']).default('fast')
})
```

### 3.4 依赖与服务

```ts
export const inject = ['tools', 'llm']   // 缺失则等待
export const provide = 'orderService'     // 对外提供服务

export function apply(ctx, config) {
  ctx.provide('orderService', {
    query: async (id: string) => ({ id })
  })
}
```

**必须遵循**

- 服务命名使用小驼峰，避免与宿主内置服务（`tools`、`llm`、`sessionProjections`、`enhance`）冲突。
- 只在确实需要时才 `inject`；过多依赖会降低可移植性。
- 插件卸载后其 `provide` 的服务自动撤销，其他插件会回到等待态，属预期行为。

### 3.5 能力声明规范

| 字段 | 要求 |
|---|---|
| `name` | 小写短名，同一插件内唯一；最终 ID 为 `<plugin_id>:<name>` |
| `summary` | 一句话说明，参与 NL 匹配 |
| `triggers` | 2–6 个中英文触发词，覆盖用户常见说法 |
| `tags` | 可选，用于分类与补全 |
| `parameters` | 声明类型、是否必填、默认值、枚举；**必填参数缺失会返回 `MISSING_ARGUMENTS`** |
| `handler` | 纯函数优先；如需跨插件调用，使用第二参数 `context.invoke` |

> `handler` 的第二个参数为 `{ plugin_id, capability_id, logger, invoke }`；`invoke(pluginId, capabilityId, input)` 可直接调用其他插件能力。

### 3.6 编码规范

- TypeScript **strict**；禁止 `any` 逃逸（确需时收窄到具体结构）。
- 只使用 ESM 语法；相对导入带扩展名（构建后由打包器处理）。
- 错误必须带上下文：日志用 `ctx.logger(name)`，不要 `console.log` 输出敏感信息。
- 日志级别约定：生命周期 `info`、可恢复异常 `warn`、失败 `error`、高频细节 `debug`。
- 避免同步阻塞（大文件读取、长时间循环）；必要时分片或 `await` 让出事件循环。
- 幂等：`apply` 可能因重载被多次调用，重复注册必须安全（`ctx.effect` 已保证回收）。
- 不依赖 dsh 内部包（`@deepseek-ai/dsh-*`）；只依赖公开契约。

### 3.7 权限与安全要求

插件运行在 **Core 进程内**，拥有与 Core 相同的 Node 权限。宿主提供的是**资源预算与错误隔离**（`isolation: "guarded"`），**不是安全沙箱**。

| 能力 | 要求 |
|---|---|
| 文件系统 | 只读写工作区内路径；跨工作区访问需自行校验并记录日志 |
| 子进程 | 只执行可信命令；命令参数必须转义，禁止拼接用户输入 |
| 网络 | 明确超时与重试；不得把凭据写入日志 |
| 凭据 | 仅从环境变量/宿主注入读取；禁止硬编码、禁止返回给调用方 |
| 进程 | 禁止 `process.exit`、修改全局 `uncaughtException` 处理 |
| 代码生成 | `!!js` 与生成代码均会执行，只加载可信来源 |

### 3.8 兼容性约束

| 约束 | 要求 | 违反后果 |
|---|---|---|
| 模块格式 | 仅 ESM | 加载失败 `PLUGIN_LOAD_FAILED` |
| Node | >= 20.19（构建 target `node20`） | 运行期语法错误 |
| Cordis | 单实例，`peerDependencies ~4.1.0` | 服务/生命周期错乱 |
| dsh 版本 | 满足 `engines.dsh` | `ENGINES_DSH_MISMATCH`，拒绝激活 |
| 配置 | 标准 Schema | 加载期 `ValidationError` |
| 插件 ID | 全局唯一 | `PLUGIN_CONFLICT`（3005） |
| 平台 | Windows/macOS/Linux | 路径分隔符、大小写敏感差异 |
| 服务契约 | 只依赖公开服务形状 | 缺失依赖 → `waiting_dependencies` |

### 3.9 编码规范自检清单

- [ ] 所有副作用都通过 `ctx.effect` 注册并返回清理函数
- [ ] 无 `process.exit`、无不可回收的全局监听
- [ ] `Config` 覆盖所有可调参数并给出默认值
- [ ] `inject` 仅声明真实依赖
- [ ] `capabilities.name` 在插件内唯一，`triggers` 覆盖中英文说法
- [ ] 日志不含密钥；错误包含上下文
- [ ] 单实例 Cordis（未把 cordis 放入 `dependencies`）

---

## 4. API 调用说明

### 4.1 上下文 API 总览

| API | 签名 | 说明 |
|---|---|---|
| `ctx.effect` | `(fn: () => Disposer \| void) => Disposer` | 注册随插件卸载回收的副作用 |
| `ctx.on` | `(event, listener) => Disposer` | 订阅事件，返回取消函数 |
| `ctx.emit` | `(event, ...args) => void` | 触发事件 |
| `ctx.logger` | `(name?: string) => Logger` | 命名日志器，含 `debug/info/warn/error` |
| `ctx.plugin` | `(plugin, config?) => Fiber` | 挂载子插件（生命周期随父插件） |
| `ctx.inject` | `(deps, callback) => Fiber` | 依赖就绪后执行 |
| `ctx.get` | `(name) => unknown` | 读取服务（不存在返回 `undefined`） |
| `ctx.provide` | `(name, value) => void` | 提供服务，卸载自动撤销 |
| `ctx.tools` | 兼容服务 | 工具注册表 |
| `ctx.llm` | 兼容服务 | 模型适配器注册表 |
| `ctx.sessionProjections` | 兼容服务 | 会话投影注册表 |
| `ctx.enhance` | 增强服务 | 能力查询与跨插件调用 |

> 上述兼容服务由宿主在启动时注册；未实现的服务不会伪造，依赖它们的插件会停在 `waiting_dependencies`。

**类型增强（可选）**：Cordis 的 `Context` 类型不包含宿主注入的兼容服务，外部插件可自行声明最小形状，获得类型提示：

```ts
// src/cordis-augment.d.ts
declare module '@deepseek-ai/cordis' {
  interface Context {
    tools: {
      register(tool: unknown): () => void
      list(): unknown[]
      invoke(name: string, input: unknown): Promise<unknown>
    }
    llm: {
      registerAdapter(
        providers: string | string[],
        adapter: { stream(options: unknown): AsyncIterable<unknown> }
      ): () => void
      listProviders(): string[]
    }
    sessionProjections: {
      register(definition: { key?: string; name?: string }): Promise<void>
    }
    enhance: {
      listCapabilities(pluginId?: string | null): Array<{
        capability_id: string
        plugin_id: string
        name: string
      }>
      invoke(pluginId: string, capabilityId: string, input?: Record<string, unknown>): Promise<unknown>
      log(message: string, data?: unknown): void
    }
  }
}
```

### 4.2 日志

```ts
export function apply(ctx) {
  const logger = ctx.logger('order-stats')
  logger.info('plugin loaded')
  logger.debug('detail', { step: 'init' })
  logger.error('handler failed', { code: 'E_HANDLER' })
}
```

日志会汇总到 Core 的 `runtime.log`（`scope=plugin`），可通过 `runtime.logs.list` 查询。

### 4.3 工具注册（`ctx.tools`）

```ts
export const inject = ['tools']

export function apply(ctx) {
  // 形态一：对象描述
  const dispose = ctx.tools.register({
    name: 'order_count',
    description: '统计订单数量',
    parameters: { type: 'object', properties: { status: { type: 'string' } } },
    execute: async (input: { status?: string }) => ({ total: 0, status: input.status ?? 'all' })
  })

  // 形态二：名称 + 处理器
  ctx.tools.register('ping', () => ({ pong: true }))

  // 主动调用（通常由其他插件或测试使用）
  void ctx.tools.invoke('ping', {})
  void dispose
}
```

### 4.4 模型适配器（`ctx.llm`）

```ts
export const inject = ['llm']

export function apply(ctx) {
  ctx.llm.registerAdapter(['mock'], {
    providerInfo: () => ({ id: 'mock', name: 'Mock' }),
    listModels: async () => [
      { provider: 'mock', id: 'mock-1', name: 'Mock Model', inputModalities: ['text'] }
    ],
    async *stream() {
      yield { type: 'text-delta', text: 'hello' }
    }
  })
}
```

### 4.5 会话投影（`ctx.sessionProjections`）

```ts
export const inject = ['sessionProjections']

export async function apply(ctx) {
  await ctx.sessionProjections.register({
    key: 'orderStats',
    // 具体 fold 契约由使用方定义，宿主保证注册与卸载成对发生
    fold: () => ({ total: 0 })
  })
}
```

### 4.6 增强接口（`ctx.enhance`）

```ts
export const inject = ['enhance']

export async function apply(ctx) {
  const capabilities = ctx.enhance.listCapabilities()          // 全部能力
  const mine = ctx.enhance.listCapabilities('order-stats')     // 按插件过滤
  const output = await ctx.enhance.invoke(
    'order-stats',
    'order-stats:summarize',
    { status: 'paid' }
  )
  ctx.enhance.log('order summary done', { output, capabilities: capabilities.length, mine: mine.length })
}
```

### 4.7 自然语言触发与跨插件编排（宿主 RPC）

**单能力触发**（`plugin.invoke`）：

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "plugin.invoke",
  "params": {
    "text": "订单汇总 status=paid",
    "plugin_id": null,
    "parameters": null,
    "execute": true
  }
}
```

参数提取支持 `key=value`、`key: value`、引号字符串；也可通过 `parameters` 显式传入（优先级最高）。

**多插件编排**（`plugin.orchestrate`）：

```json
{
  "jsonrpc": "2.0",
  "id": 2,
  "method": "plugin.orchestrate",
  "params": {
    "text": "订单汇总 status=paid 然后 生成报表 input=\"本月\"",
    "max_steps": 6,
    "execute": true
  }
}
```

编排规则：

- 按 `然后`、`接着`、`之后`、`并且`、`同时`、`；`、`;`、换行、`->`、`→` 拆段。
- 每段独立匹配能力；重复能力只执行一次。
- 声明了 `input` 参数的能力会接收上一步输出；无 `input` 依赖的步骤在并行模式下同时执行。

### 4.8 `plugin.*` RPC 一览

| 方法 | 用途 | 必填参数 |
|---|---|---|
| `plugin.list` | 列出插件 | `state`（可空）、`include_disabled` |
| `plugin.inspect` | 插件详情、配置字段、组合层 | `plugin_id` |
| `plugin.load` | 加载模块 | `module_id`、`plugin_id`、`config`、`isolation` |
| `plugin.loadBundle` | 加载组合包 | `package_dir`、`layer_id` |
| `plugin.unload` | 卸载 | `plugin_id` |
| `plugin.reload` | 重载（可换配置） | `plugin_id`、`config` |
| `plugin.enable` | 启停 | `plugin_id`、`enabled` |
| `plugin.configure` | 校验并热替换配置 | `plugin_id`、`config` |
| `plugin.capabilities.list` | 能力索引 | `plugin_id`（可空） |
| `plugin.invoke` | NL 触发单能力 | `text`、`plugin_id`、`parameters`、`execute` |
| `plugin.orchestrate` | 跨插件编排 | `text`、`max_steps`、`execute` |
| `plugin.codegen` | 生成插件代码 | `prompt`、`kind`、`plugin_id`、`inject` |
| `plugin.completion` | 能力补全 | `prefix`、`plugin_id`、`limit` |
| `plugin.metrics` | 调度与状态指标 | 无 |
| `plugin.benchmark` | 性能基准 | `iterations`、`plugin_count` |

> **注意**：参数使用 `strictObject` 校验，**可空字段也必须出现**（值为 `null`），否则返回 `-32602`。

### 4.9 错误码

| 码 | 含义 | 典型触发 |
|---:|---|---|
| `3001` | pluginNotFound | `plugin_id` 或能力不存在 |
| `3002` | pluginLoadFailed | 模块解析失败、清单非法、apply 抛错、配置被拒 |
| `3003` | pluginIncompatible | `engines.dsh` 不满足、隔离白名单拒绝 |
| `3004` | pluginInvocationFailed | 能力 handler 抛错 |
| `3005` | pluginConflict | `plugin_id` 已存在（改用 `plugin.reload`） |
| `1009` | invalidState | 预留：对非激活插件执行需要激活的操作 |

### 4.10 API 使用自检

- [ ] 副作用均通过 `ctx.effect` 注册
- [ ] 依赖服务已写入 `inject`，未硬读不存在的服务
- [ ] 能力 ID 与 `plugin.capabilities.list` 输出一致
- [ ] RPC 调用包含全部必填键（含可空键）
- [ ] 错误处理区分 `3002`（加载）与 `3004`（执行）

---

## 5. 调试与测试方法

### 5.1 本地启动 Core

```sh
# 开发模式（tsx，自动构建 plugins 依赖）
pnpm dev:core

# 构建后运行
pnpm build
node packages/core/dist/index.js
```

Core 通过 stdin/stdout 传输 JSON-RPC；日志只写 stderr。

### 5.2 手动调用 RPC（可复用脚本）

保存为 `scripts/rpc.mjs`，按需修改 `CORE_ENTRY` 与 token：

```js
import { spawn } from 'node:child_process'

const token = process.env.AGENT_CORE_AUTH_TOKEN ?? 'dev-token'
const child = spawn(process.execPath, [process.env.CORE_ENTRY ?? 'packages/core/dist/index.js'], {
  env: {
    ...process.env,
    AGENT_CORE_AUTH_TOKEN: token,
    AGENT_CORE_WORKSPACE: process.cwd(),
    AGENT_CORE_DATA_DIR: '.agent-data'
  },
  stdio: ['pipe', 'pipe', 'inherit']
})

let buffer = Buffer.alloc(0)
const pending = new Map()

child.stdout.on('data', (chunk) => {
  buffer = Buffer.concat([buffer, chunk])
  for (;;) {
    const end = buffer.indexOf('\r\n\r\n')
    if (end < 0) return
    const length = Number(buffer.subarray(0, end).toString().match(/Content-Length: (\d+)/i)?.[1] ?? 0)
    const start = end + 4
    if (buffer.length < start + length) return
    const message = JSON.parse(buffer.subarray(start, start + length).toString('utf8'))
    buffer = buffer.subarray(start + length)
    if (message.id !== undefined && pending.has(message.id)) {
      pending.get(message.id)(message)
      pending.delete(message.id)
    }
  }
})

let nextId = 1
function request(method, params = {}) {
  const id = nextId++
  const body = JSON.stringify({ jsonrpc: '2.0', id, method, params })
  child.stdin.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`)
  return new Promise((resolve) => pending.set(id, resolve))
}

await new Promise((r) => setTimeout(r, 800))
await request('auth.authenticate', { token })
console.log('load:', await request('plugin.load', {
  module_id: process.argv[2],
  plugin_id: process.argv[3] ?? null,
  config: null,
  isolation: 'in_process'
}))
console.log('list:', await request('plugin.list', { state: null, include_disabled: true }))
child.kill()
```

运行：

```sh
node scripts/rpc.mjs ./lib/index.js hello-plugin
node scripts/rpc.mjs ./dsh-hello-plugin
```

### 5.3 状态与诊断

```text
plugin.list → 查看 state / diagnostics
plugin.inspect → 查看 config_fields 与组合层来源
```

常见诊断码：

| 诊断码 | 含义 | 处理 |
|---|---|---|
| `MISSING_DEPENDENCY` | `inject` 的服务不存在 | 先加载提供方插件或改用兼容服务 |
| `ENGINES_DSH_MISMATCH` | 版本不满足 | 调整 `engines.dsh` 或 `AGENT_PLUGINS_DSH_VERSION` |
| `PLUGIN_APPLY_FAILED` | `apply` 抛错 | 查看 `runtime.log`（scope=plugin） |
| `PLUGIN_LOAD_FAILED` | 模块/清单解析失败 | 检查包名、`exports`、路径大小写 |
| `CAPABILITY_BUDGET_EXCEEDED` | 能力数量超预算 | 拆分插件（guarded 上限 256） |
| `PLUGIN_DISPOSE_FAILED` | 清理函数抛错 | 修复 `ctx.effect` 的清理逻辑 |

### 5.4 日志排查

```json
{ "jsonrpc": "2.0", "id": 3, "method": "runtime.logs.list", "params": { "limit": 100, "level": "debug" } }
```

关注 `scope=plugin` 的条目；实时日志通过 `runtime.log` 通知推送。

### 5.5 单元测试

```ts
// tests/plugin.test.ts
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { PluginSystem } from '@agent-demo/plugins'

let system: PluginSystem

beforeEach(async () => {
  system = await PluginSystem.create({ workspace_root: process.cwd(), host_version: '0.3.0' })
})

afterEach(async () => {
  await system.dispose()
})

describe('hello-plugin', () => {
  it('加载后处于 active 并暴露能力', async () => {
    const descriptor = await system.load({
      module_id: join(process.cwd(), 'lib/index.js'),
      plugin_id: 'hello-plugin',
      config: { greeting: 'Hi' }
    })
    expect(descriptor.state).toBe('active')
    expect(descriptor.capabilities.map((item) => item.name)).toContain('summarize')
  })

  it('能力可被执行', async () => {
    await system.load({ module_id: join(process.cwd(), 'lib/index.js'), plugin_id: 'hello-plugin' })
    const result = await system.invoke({
      text: '订单汇总 status=paid',
      plugin_id: 'hello-plugin',
      parameters: null,
      execute: true
    })
    expect(result.error).toBeNull()
    expect(result.executed_steps[0]?.status).toBe('completed')
  })
})
```

### 5.6 兼容性与回归测试

- 使用真实 dsh 插件做基线：参考 [compat-dsh.test.ts](../packages/plugins/tests/compat-dsh.test.ts)。
- 覆盖场景：组合包安装、缺失模块诊断、`engines.dsh` 拒绝、TS 源码加载、`inject` 待激活。
- 运行：`pnpm --filter @agent-demo/plugins test`。

### 5.7 性能与并发

```sh
pnpm --filter @agent-demo/plugins bench          # 生成 docs/PLUGIN_BENCHMARK.md
```

```json
{ "jsonrpc": "2.0", "id": 4, "method": "plugin.metrics", "params": {} }
{ "jsonrpc": "2.0", "id": 5, "method": "plugin.benchmark", "params": { "iterations": 5, "plugin_count": 12 } }
```

关注：`scheduler.p95_run_ms`、`plugins.waiting`、`plugins.failed`、`generated_modules`。

### 5.8 排查流程

```text
插件未出现在 plugin.list
  ├─ 是否调用了 plugin.load / plugin.loadBundle？ → 补调用
  ├─ 返回 failed？ → 看 diagnostics 与 runtime.log
  └─ 返回 waiting_dependencies？ → 看 dependencies 中 satisfied=false 的服务

插件 active 但能力匹配不到
  ├─ plugin.capabilities.list 是否有该能力？ → 没有则检查是否导出 capabilities
  ├─ 文本是否包含 triggers？ → 补充触发词
  └─ 必填参数是否齐全？ → 补齐参数后重试

修改代码后行为没变
  ├─ 是否重新构建了 lib？ → pnpm build
  ├─ 是否用 plugin.reload？ → 重载会绕开 ESM 缓存
  └─ 是否加载了旧路径？ → plugin.inspect 核对 module_id
```

### 5.9 提测前校验清单

- [ ] `pnpm typecheck` 通过
- [ ] 单元测试覆盖加载、能力执行、失败路径
- [ ] 手动 `plugin.load` 后 `state=active`
- [ ] `plugin.inspect` 的 `config_fields` 与预期一致
- [ ] `runtime.logs.list` 无异常堆栈
- [ ] 卸载后 `plugin.list` 为空，定时器/监听已释放

---

## 6. 打包构建流程

### 6.1 产物要求

| 项 | 要求 |
|---|---|
| 格式 | ESM（`format: ['esm']`） |
| 目标 | `node20`（与宿主一致） |
| 入口 | `main`/`exports.default` 指向 `lib/index.js` |
| 类型 | `exports.types` 指向 `lib/index.d.ts` |
| 外部依赖 | `@deepseek-ai/cordis`、`@deepseek-ai/schemastery` 必须 external |
| 附带文件 | `cordis.patch.yml`、README、LICENSE 写入 `files` |

### 6.2 构建命令

```sh
pnpm build        # 调用 tsup，输出 lib/
```

### 6.3 产物校验

```sh
node --input-type=module -e "import('./lib/index.js').then(m => console.log(m.name, typeof m.apply))"
```

再用 `plugin.load` 加载一次，确认 `state=active`：

```json
{ "module_id": "<绝对路径>/lib/index.js", "plugin_id": null, "config": null, "isolation": "in_process" }
```

**必须遵循**

- 构建后不得残留对 `src/` 的引用。
- 不得把 `cordis` 打进产物（否则出现第二份实例）。
- 产物中不得包含 `.env`、密钥或本地绝对路径。

### 6.4 版本与变更

- 遵循 SemVer：不兼容变更升 major，新能力升 minor，修复升 patch。
- 变更 `engines.dsh` 视为兼容性变更，必须在 CHANGELOG 说明。
- 每次发布保留 `CHANGELOG.md` 条目：新增/修复/兼容性/破坏性变更。

### 6.5 构建校验清单

- [ ] `lib/index.js` 可被 Node 直接 import
- [ ] `lib/index.d.ts` 存在
- [ ] 产物未内联 Cordis/Schemastery
- [ ] `files` 包含 patch 与许可证
- [ ] `plugin.load` 冒烟通过

---

## 7. 发布上线步骤

### 7.1 发布前检查

- [ ] `version` 已按 SemVer 升级
- [ ] `engines.dsh` 与目标宿主版本匹配
- [ ] `license`、`README`、`CHANGELOG` 就绪
- [ ] `pnpm typecheck && pnpm test && pnpm build` 全部通过
- [ ] 在干净环境（新目录）安装并 `plugin.loadBundle` 验证

### 7.2 打包与分发

**方式 A：tarball（内网/离线首选）**

```sh
pnpm pack
# 产出 dsh-hello-plugin-0.1.0.tgz
```

**方式 B：npm 公开发布**

```sh
npm publish --access public
```

> 面向 dsh 用户时，也可用 dsh 自带安装器：`dsh plugin --profile demo add ./dsh-hello-plugin-0.1.0.tgz`。

### 7.3 在宿主中安装与激活

```sh
# 在宿主工程内安装
pnpm add ./dsh-hello-plugin-0.1.0.tgz
```

```json
{
  "jsonrpc": "2.0",
  "id": 10,
  "method": "plugin.loadBundle",
  "params": {
    "package_dir": "<宿主工程>/node_modules/dsh-hello-plugin",
    "layer_id": null
  }
}
```

`plugin.loadBundle` 会读取 `dsh.bundle.patch`，按组合行逐条挂载；单行失败只影响该行，诊断随结果返回。

### 7.4 灰度与回滚

| 操作 | 命令 |
|---|---|
| 停用（保留记录） | `plugin.enable` `{ "plugin_id": "...", "enabled": false }` |
| 卸载 | `plugin.unload` `{ "plugin_id": "..." }` |
| 回滚版本 | 安装旧版本 tarball → `plugin.reload` 或重新 `plugin.loadBundle` |
| 单行回滚 | 在 `cordis.patch.yml` 中设 `disabled: true` 并重新加载 |

**必须遵循**

- 首次上线先 `execute=false` 走 `plugin.orchestrate` 验证匹配与参数，再开启执行。
- 生产环境保持 `isolation: "guarded"`，并监控 `plugin.metrics` 的失败数。
- 回滚以**旧版本产物**为准，不要依赖运行时改配置来修复代码缺陷。

### 7.5 发布后校验清单

- [ ] `plugin.list` 中目标插件 `state=active`
- [ ] `plugin.capabilities.list` 能力齐全
- [ ] `plugin.invoke` 实际执行成功
- [ ] `plugin.metrics` 无失败累积
- [ ] `runtime.logs.list` 无异常

---

## 8. 常见问题排查

| # | 现象 | 原因 | 解决 |
|---:|---|---|---|
| 1 | `state=waiting_dependencies`，诊断 `MISSING_DEPENDENCY` | `inject` 的服务未注册 | 先加载提供方插件；或改为不依赖该服务 |
| 2 | `state=failed`，诊断 `ENGINES_DSH_MISMATCH` | `engines.dsh` 与宿主不兼容 | 调整范围，或设置 `AGENT_PLUGINS_DSH_VERSION` |
| 3 | `pluginLoadFailed`：`Cannot resolve plugin module` | 包未安装 / `exports` 不含入口 / 路径大小写不符 | 检查 `node_modules`、`exports`、使用绝对路径 |
| 4 | `apply` 抛错导致 `failed` | 初始化异常 | 查看 `runtime.log`（scope=plugin），补 try/catch 或修复依赖 |
| 5 | 配置报 `ValidationError` | 类型/必填不匹配 | 按 `plugin.inspect` 的 `config_fields` 修正 patch/config |
| 6 | `PLUGIN_CONFLICT`（3005） | `plugin_id` 已存在 | 改用 `plugin.reload` |
| 7 | 改代码后行为没变 | ESM 模块缓存 | 重新构建后 `plugin.reload`（内部会绕开缓存） |
| 8 | 能力列表为空 | 未导出 `capabilities`，或插件未 `active` | 导出能力数组；先让插件进入 `active` |
| 9 | NL 触发不到 | `triggers` 缺失、必填参数缺失、置信度过低 | 补充触发词；显式传 `parameters`；重试更明确的说法 |
| 10 | 编排只执行了第一步 | 后续段没有匹配能力 | 用 `execute=false` 查看 `plan`，补触发词或拆分请求 |
| 11 | `plugin.codegen` 结果来自 mock | 未设置 Codex CLI，或生成结果未通过校验 | 设置 `AGENT_PLUGINS_CODEX_CLI`；检查返回是否为合法 ESM |
| 12 | Claude 解析未生效 | 未设置 `ANTHROPIC_API_KEY` 或调用失败 | 配置密钥；失败会自动回退规则解析，可查 `matched` 结果 |
| 13 | YAML 报 `Unresolved tag: ...js` | `!!js` 写法/解析器不匹配 | 使用 `!!js "表达式"`；仅在可信 patch 中使用 |
| 14 | Windows 路径加载失败 | 相对路径基准不是预期目录 | 使用绝对路径；`plugin.load` 的相对路径以 `AGENT_CORE_WORKSPACE` 为基准 |
| 15 | 服务/生命周期异常、重复初始化 | 打包了第二份 Cordis | 将 cordis 移到 `peerDependencies` 并 external |
| 16 | 内存增长、卸载后仍有定时器 | 未使用 `ctx.effect` 清理 | 所有订阅/定时器放入 `ctx.effect` 并返回清理函数 |
| 17 | 基准数字波动大 | 机器负载、JIT 预热 | 同轮内比较基线/优化；增加迭代次数 |
| 18 | `-32602 Invalid params` | 缺少可空键或字段名不一致 | 严格按第 4.8 节的必填键传参（可空也要写 `null`） |
| 19 | 启动出现 `MODULE_TYPELESS_PACKAGE_JSON` 警告 | 插件包的 `package.json` 缺少 `"type": "module"` | 补上 `"type": "module"` 并重新加载 |
| 20 | tarball 解包到空目录后加载失败：`Cannot find package '@deepseek-ai/schemastery'` | peer 依赖只能由宿主工程提供 | 安装到已含 peer 依赖的工程后再 `plugin.loadBundle`；本地模拟安装时需在 `node_modules` 提供 peers |

---

## 9. 附录：检查清单与术语

### 9.1 全流程检查清单

**开发前**

- [ ] Node >= 20.19、pnpm >= 10
- [ ] `cordis`/`schemastery` 放入 `peerDependencies` + `devDependencies`
- [ ] `engines.dsh` 已确认

**提交前**

- [ ] `pnpm typecheck` 通过
- [ ] 单元测试覆盖成功与失败路径
- [ ] 副作用全部可回收
- [ ] 日志无敏感信息

**发布前**

- [ ] `pnpm test && pnpm build` 通过
- [ ] tarball 在干净目录安装验证
- [ ] `plugin.loadBundle` + `plugin.invoke` 冒烟通过
- [ ] CHANGELOG 与版本号已更新

**发布后**

- [ ] 目标插件 `active`、能力齐全
- [ ] `plugin.metrics` 失败数无增长
- [ ] 回滚方案可用（旧版本 tarball 就绪）

### 9.2 术语表

| 术语 | 含义 |
|---|---|
| dsh | DeepSeek Harness，本宿主兼容的插件生态 |
| Cordis | dsh 使用的插件框架（上下文、fiber、服务、effect） |
| fiber | 一次插件挂载实例的生命周期载体 |
| effect | 随 fiber 卸载自动执行的清理注册 |
| inject | 插件声明的服务依赖，未满足时等待 |
| bundle | 带 `dsh.bundle.patch` 的插件组合包 |
| patch | `cordis.yml` / `cordis.patch.yml` 组合层 |
| profile | dsh 侧由多个 bundle 组成的启动配置（本宿主以 `plugin.loadBundle` 等价加载） |
| capability | 可被自然语言触发的能力单元，ID 为 `<plugin_id>:<name>` |

### 9.3 参考文档

- [可运行示例：examples/hello-plugin](../examples/hello-plugin)（Schemastery 配置 + 能力 + 组合包，已通过 15 项端到端验证）
- [架构设计（第 8 节：插件子系统）](./ARCHITECTURE.md)
- [RPC API（plugin.*）](./RPC_API.md)
- [性能基准](./PLUGIN_BENCHMARK.md)
- [验证报告](./PLUGIN_VERIFICATION.md)
- 可复用的真实基线测试：[compat-dsh.test.ts](../packages/plugins/tests/compat-dsh.test.ts)、[plugin-rpc.test.ts](../packages/core/tests/integration/plugin-rpc.test.ts)
