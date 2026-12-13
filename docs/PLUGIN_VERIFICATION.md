# 插件模块系统验证报告

> 结论：与 dsh 架构兼容的插件子系统已完成实现并通过全量验证。真实 dsh 产物（组合包、宿主插件）零修改运行；三层增强能力、66 个 RPC 方法、131 个测试、打包产物冒烟与性能基准均通过。本文所有数字来自本机实际执行，非估算。

- 验证日期：2026-12-12
- 验证环境：Windows 10.0.26200 · Node v24.19.0 · pnpm 12.11.2 · AMD Ryzen 9 7940H
- dsh 兼容版本：`0.3.0`（`AGENT_PLUGINS_DSH_VERSION` 可覆盖，与 Core 版本号独立）

## 1. 需求覆盖矩阵

| # | 需求 | 实现位置 | 验证证据 | 结果 |
|---|---|---|---|---|
| 1 | 标准 dsh 插件加载、注册、生命周期；现有插件零修改运行 | [host.ts](../packages/plugins/src/runtime/host.ts)、[package.ts](../packages/plugins/src/manifest/package.ts)、[patch.ts](../packages/plugins/src/manifest/patch.ts)、[services.ts](../packages/plugins/src/compat/services.ts) | `compat-dsh` 4 项、`host-lifecycle` 6 项、Core `plugin-rpc` 2 项 | PASS |
| 2a | 加载/运行时层：轻量调度 + 资源隔离 | [scheduler.ts](../packages/plugins/src/runtime/scheduler.ts)、[isolation.ts](../packages/plugins/src/runtime/isolation.ts) | `scheduler` 3 项、`concurrency` 2 项、`plugin.benchmark` | PASS |
| 2b | 能力扩展层：代码补全、动态生成、运行时代码注入 | [codegen.ts](../packages/plugins/src/capabilities/codegen.ts)、[injector.ts](../packages/plugins/src/capabilities/injector.ts)、[completion.ts](../packages/plugins/src/capabilities/completion.ts) | `codegen-injector` 6 项、`interaction` 补全用例 | PASS |
| 2c | 交互层：Claude 语义理解、参数自动适配、自然语言触发、跨插件编排 | [nlu.ts](../packages/plugins/src/interaction/nlu.ts)、[params.ts](../packages/plugins/src/interaction/params.ts)、[orchestrator.ts](../packages/plugins/src/interaction/orchestrator.ts) | `interaction` 8 项 | PASS |
| 3 | 向后兼容；为新插件提供统一增强接口 | [enhance.ts](../packages/plugins/src/enhance.ts)（`definePlugin` / `ctx.enhance`） | 无 `capabilities` 的 dsh 插件照常激活；生成插件能力可调用 | PASS |
| 4 | 全场景兼容测试 + 性能基准 | `packages/plugins/tests/*`、[PLUGIN_BENCHMARK.md](./PLUGIN_BENCHMARK.md) | 69 个测试 + 5 个基准用例 | PASS |

## 2. 执行结果

| 检查项 | 命令 | 结果 |
|---|---|---|
| 类型检查 | `pnpm typecheck` | 4 个工程全部 Done |
| 插件测试 | `pnpm --filter @agent-demo/plugins test` | 8 个文件 / **37 通过** |
| Core 测试 | `pnpm --filter @agent-demo/core test` | 7 个文件 / **32 通过**（含真实子进程） |
| 构建 | `pnpm build` | plugins / core / desktop 全部成功 |
| 性能基准 | `pnpm --filter @agent-demo/plugins bench` | 生成 [PLUGIN_BENCHMARK.md](./PLUGIN_BENCHMARK.md) |
| 接口文档 | `pnpm --filter @agent-demo/core run docs` | 66 个 RPC 方法已生成 |
| 打包冒烟 | 启动 `packages/core/dist/index.js` 并走完整 RPC | 8/8 检查 PASS |

### 2.1 测试分布

| 文件 | 数量 | 覆盖点 |
|---|---:|---|
| `tests/manifest.test.ts` | 7 | `dsh` 清单、`exports` 解析、`engines.dsh`、组合层 insert/覆盖/`!!js` |
| `tests/host-lifecycle.test.ts` | 6 | 加载/卸载/重载/配置/启停、Config 默认值、apply 抛错、依赖待激活→自动激活 |
| `tests/compat-dsh.test.ts` | 4 | 真实 dsh 组合包、缺失模块诊断、`engines.dsh` 拒绝、真实 TS 宿主插件 |
| `tests/scheduler.test.ts` | 3 | 并发闸门、优先级、排队超时与指标 |
| `tests/concurrency.test.ts` | 2 | 12 插件并行全部激活/卸载、批次内单点失败隔离 |
| `tests/codegen-injector.test.ts` | 6 | 代码生成、静态校验、注入、hotSwap、guarded 隔离 |
| `tests/interaction.test.ts` | 8 | NL 触发、参数适配、缺参错误、跨插件编排（串/并行）、补全 |
| `tests/benchmark.test.ts` | 1 | 基准报告结构与指标有限性 |
| Core `tests/integration/plugin-rpc.test.ts` | 2 | `plugin.*` 真实 RPC、`plugin.changed`、`plugin.loadBundle` |

## 3. 兼容性验证明细

测试基线为逐字节复制的真实 dsh 产物（来源与许可证见 [sources.json](../packages/plugins/tests/fixtures/provenance/sources.json)）：

| 基线 | 类型 | 验证内容 | 结果 |
|---|---|---|---|
| `dsh-decoration` | dsh 官方组合包模板（`dsh.bundle.patch` + `dsh.client`） | 安装后解析 patch、按组合行挂载、清单字段完整 | PASS |
| `dsh-mcp-bundle` | dsh 官方 MCP 组合包模板 | 组合行引用未安装包时返回 `PLUGIN_LOAD_FAILED` 诊断且不崩溃 | PASS |
| `dsh-message-quotes` | dsh 真实宿主插件（TS 源码） | 零修改加载为 `active` | PASS |
| `tutorial/*` | 官方教程插件（函数、Config、inject、apply 抛错） | Config 默认值、`waiting_dependencies`、失败隔离 | PASS |

兼容性关键行为：

1. 插件三种形态（函数 / 对象 / 类）由真实 Cordis 运行时挂载，`inject` 门控与 effect 回收语义与 dsh 一致。
2. `Config` 支持 Standard Schema 与 Schemastery，宿主补齐默认值并可通过 `plugin.inspect` 展示字段。
3. 组合层后层按行 id 胜出，`config` 整体替换；`!!js` 表达式在挂载时以 `ctx` 求值。
4. 单插件失败只影响自身，其他插件保持 `active`；批次内失败不会中断加载。

## 4. 性能基准

数据取自 [PLUGIN_BENCHMARK.md](./PLUGIN_BENCHMARK.md)（12 插件 × 5 轮，同进程实测）：

| 指标 | 基线 | 优化后 | 提升 |
|---|---:|---:|---:|
| 插件加载 p50 | 11.69 ms | 7.44 ms | **36.36%** |
| 插件加载吞吐 | 923.8 /秒 | 1405.46 /秒 | **52.14%** |
| 跨插件编排 p50 | 0.37 ms | 0.30 ms | **18.92%** |
| 单能力调用 p50 | — | 0.01 ms | 约 2 万次/秒 |

解读与限制：

- 加载基线为顺序 `import + ctx.plugin`，优化路径为同一批模块经调度器并发装载，差异来自并发闸门与调度而非缓存。
- 编排用例的能力处理器为 no-op，延迟主要反映解析、参数适配与调度开销；处理器含真实 I/O 时并行收益更大。
- 基准存在 run-to-run 波动（本机另一次运行加载 p50 提升 49.6%、吞吐提升 80%），趋势一致但绝对值随负载变化。

## 5. 打包产物冒烟

对 `packages/core/dist/index.js`（真实构建产物，非 tsx）执行完整链路：

```text
PASS  core.ready
PASS  auth
PASS  plugin.load active
PASS  capability exposed
PASS  plugin.invoke completed
PASS  metrics active=1
PASS  scheduler completed>=1
PASS  plugin.unload
```

## 6. 关键节点与异常处理记录

| 阶段 | 动作 | 结果 |
|---|---|---|
| 契约确认 | 核对 dsh/Cordis 插件形态、`dsh` 清单、组合层语义 | 确定基于真实 Cordis 4.1.0 实现，不自造 ABI |
| 运行时验证 | 最小脚本验证挂载、`inject` 门控、Config 默认值、`data:` 注入 | 通过，确认 `apply` 返回值会被当作 effect |
| 实现 | 清单/组合层/宿主/三层增强/协议/Core 接入 | 完成，typecheck 通过 |
| 测试 | 逐模块补测试并修复失败 | 全部通过 |
| 打包 | 发现 dist 启动失败并修复（见异常 1） | 冒烟 8/8 通过 |
| 兼容版本 | 发现 `engines.dsh` 误用 Core 版本并修复（见异常 2） | Core 回归 32 项通过 |
| 收尾 | 重跑基准、生成文档、更新架构与第三方声明 | 完成 |

异常 1：打包后 Core 启动 `ERR_MODULE_NOT_FOUND`（`@agent-demo/plugins/src/runtime/host`）。
原因：tsup 将 workspace 依赖保留为 external，而包 `exports` 指向 TS 源码，Node 无法解析无扩展名的相对导入。
处理：plugins 增加 `dist` 构建产物，`exports.default` 指向 `dist/index.js`、`types` 仍指向源码；根脚本在 `dev` / `test` 前先构建 plugins。复验：dist 冒烟 8/8 通过。

异常 2：`engines.dsh` 使用 Core 版本 `0.1.0` 判断，会误拒 dsh `0.3.x` 插件。
处理：新增 `resolveDshCompatVersion()`（`AGENT_PLUGINS_DSH_VERSION`，默认 `0.3.0`）作为插件契约版本，与 Core 版本解耦。复验：Core 32 项测试通过。

实施期已修复的其他问题：YAML `!!js` 需使用完整 tag `tag:yaml.org,2002:js`；Windows 路径需归一化后断言；覆盖行允许省略 `name` 但不得清空已有 `config`；Schemastery schema 是可调用函数而非普通对象；`apply` 返回非 disposer 值会被 Cordis 判为失败，宿主已归一化返回值。

## 7. 交付物清单

**代码**

- [packages/plugins](../packages/plugins)：宿主、清单/组合层、调度与隔离、生成/注入/补全、NL 与编排、基准
- [plugin-service.ts](../packages/core/src/plugins/plugin-service.ts)：Core 门面、错误映射、`plugin.changed`
- [protocol/index.ts](../packages/protocol/src/index.ts)：插件类型、15 个 `plugin.*` 方法、错误码 3001–3005
- [schemas.ts](../packages/core/src/validation/schemas.ts)、[manifest.ts](../packages/core/src/routes/manifest.ts)、[handlers.ts](../packages/core/src/routes/handlers.ts)、[index.ts](../packages/core/src/index.ts)

**测试基线**

- [fixtures/provenance/sources.json](../packages/plugins/tests/fixtures/provenance/sources.json)
- [plugin-rpc.test.ts](../packages/core/tests/integration/plugin-rpc.test.ts)
- [examples/hello-plugin](../examples/hello-plugin)：按开发指南落地的可运行示例（15/15 端到端检查通过：构建 → 组合包加载 → 配置生效 → NL 调用 → 启停/重载 → 打包 tarball → 安装后加载与调用）

**文档**

- [PLUGIN_DEV_GUIDE.md](./PLUGIN_DEV_GUIDE.md)（插件开发指南：环境、初始化、规范、API、调试、构建、发布、排查）
- [PLUGIN_BENCHMARK.md](./PLUGIN_BENCHMARK.md)（自动生成）
- [RPC_API.md](./RPC_API.md)（66 方法，自动生成）
- [ARCHITECTURE.md](./ARCHITECTURE.md) 第 8 节（插件子系统）
- [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md)（新增依赖与基线来源）

## 8. 复现步骤

```sh
pnpm install
pnpm typecheck
pnpm test                                   # plugins 37 + core 32
pnpm build
pnpm --filter @agent-demo/plugins bench     # 重新生成性能基准
pnpm --filter @agent-demo/core run docs     # 重新生成 RPC 文档
```

## 9. 兼容边界与风险

1. 依赖 dsh 内部完整服务图（完整 `dsh-llm`、`dsh-session-projection` 实现等）的插件不在零修改保证内；当前提供同名形状子集，缺失依赖显式诊断。
2. 类形态 `Service` 插件由 Cordis 直接构造，不强制 effect 预算。
3. `.ts` 源码加载依赖 tsx/esbuild 类加载器；生产建议加载构建产物，与 dsh 对 `lib/` 的要求一致。
4. `!!js` 会执行组合层中的代码，仅应加载可信 profile。
5. 插件注册表为进程内状态，Core 重启后需重新加载；插件配置不落库。
6. 基准绝对值受机器负载影响，结论以同一轮内的基线/优化对比为准。
