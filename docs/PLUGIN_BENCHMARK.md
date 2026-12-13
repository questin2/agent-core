# 插件系统性能基准

> 本文件由 `pnpm --filter @agent-demo/plugins bench` 生成，数字为本机同进程实测。

## 环境

| 项 | 值 |
|---|---|
| 生成时间 | 2026-12-12T03:39:26.368Z |
| Node | v24.19.0 |
| 平台 | win32 10.0.26200 |
| CPU | AMD Ryzen 9 7940H w/ Radeon 780M Graphics      |
| 迭代次数 | 5 |

## 用例结果

| 用例 | 说明 | 迭代 | 总耗时 (ms) | p50 (ms) | p95 (ms) | 吞吐 (单位/秒) |
|---|---|---:|---:|---:|---:|---:|
| `plugin_load_sequential` | 顺序加载（基线） | 5 | 64.95 | 11.69 | 18.86 | 923.8 |
| `plugin_load_parallel` | 调度并发加载（优化） | 5 | 42.69 | 7.44 | 14.02 | 1405.46 |
| `capability_invoke` | 单能力调用 | 5 | 0.25 | 0.01 | 0.21 | 20234.72 |
| `orchestrate_sequential` | 串行编排（基线） | 5 | 4.32 | 0.37 | 2.93 | 3472.38 |
| `orchestrate_parallel` | 并行编排（优化） | 5 | 1.8 | 0.3 | 0.57 | 8353.29 |

## 基线与提升

| 指标 | 基线 | 优化后 | 提升 |
|---|---:|---:|---:|
| plugin_load_p50_ms | 11.69 | 7.44 | 36.36% |
| plugin_load_throughput_per_sec | 923.8 | 1405.46 | 52.14% |
| orchestration_p50_ms | 0.37 | 0.3 | 18.92% |

## 方法说明

- 插件数量：12；每轮用例迭代 5 次。
- 基线 load 为顺序 import + ctx.plugin；优化 load 为同一模块经调度器并发装载。
- 编排基线为按依赖串行执行；优化编排在无 input 依赖时并行执行独立步骤。
- 编排用例的能力处理器为 no-op，延迟主要反映解析、参数适配与调度开销；处理器含真实 I/O 时并行收益更大，亚毫秒场景下并行调度开销可能略高于串行。
- 所有数值在本机同进程实测，受机器负载影响。

## 复现

```sh
pnpm --filter @agent-demo/plugins bench
# 或通过 Core RPC 实时运行
# plugin.benchmark { "iterations": 5, "plugin_count": 12 }
```

