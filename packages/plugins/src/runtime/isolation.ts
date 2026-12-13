import type { Context } from '@deepseek-ai/cordis'
import { PluginSystemError } from '../errors'

export interface ResourceBudget {
  max_effects: number
  max_capabilities: number
}

export interface BudgetUsage {
  effects: number
  capabilities: number
}

/** 单个插件的资源计数与预算校验。 */
export class ResourceTracker {
  readonly budget: ResourceBudget
  private readonly enforce: boolean
  private readonly usage: BudgetUsage = { effects: 0, capabilities: 0 }

  constructor(budget: ResourceBudget, enforce: boolean) {
    this.budget = budget
    this.enforce = enforce
  }

  addEffect(): number {
    this.usage.effects += 1
    this.assertWithin('max_effects', this.usage.effects, this.budget.max_effects, 'effect')
    return this.usage.effects
  }

  removeEffect(): void {
    this.usage.effects = Math.max(0, this.usage.effects - 1)
  }

  addCapability(): number {
    this.usage.capabilities += 1
    this.assertWithin(
      'max_capabilities',
      this.usage.capabilities,
      this.budget.max_capabilities,
      'capability'
    )
    return this.usage.capabilities
  }

  removeCapability(): void {
    this.usage.capabilities = Math.max(0, this.usage.capabilities - 1)
  }

  snapshot(): BudgetUsage {
    return { effects: this.usage.effects, capabilities: this.usage.capabilities }
  }

  private assertWithin(
    field: keyof ResourceBudget,
    value: number,
    limit: number,
    label: string
  ): void {
    if (!this.enforce || value <= limit) {
      return
    }
    throw new PluginSystemError(
      'PLUGIN_LOAD_FAILED',
      `Plugin exceeded its ${label} budget (${limit})`,
      { field, value, limit }
    )
  }
}

export interface ServicePolicy {
  /** 允许访问的服务名；null 表示不限制（保持对 dsh 插件透明）。 */
  allowed: Set<string> | null
}

/**
 * 构造插件的受控上下文。
 *
 * 对插件完全透明：所有属性读取仍来自真实 Cordis 上下文，方法绑定到真实上下文，
 * 因此 `ctx.effect` / `ctx.plugin` / `ctx.on` 的生命周期归属不变；额外只做
 * effect 计数、能力计数与（可选）服务访问白名单校验。
 */
export function createGuardedContext(
  ctx: Context,
  tracker: ResourceTracker,
  policy: ServicePolicy = { allowed: null }
): Context {
  const countedEffect = (execute: () => unknown, label = 'anonymous'): (() => Promise<void>) => {
    tracker.addEffect()
    const disposer = (ctx.effect as unknown as (fn: () => unknown, label?: string) => () => Promise<void>)(
      execute,
      label
    )
    return async () => {
      tracker.removeEffect()
      await disposer()
    }
  }

  const guardedGet = (name: string, strict?: boolean): unknown => {
    if (policy.allowed && !policy.allowed.has(name)) {
      throw new PluginSystemError(
        'PLUGIN_INCOMPATIBLE',
        `Plugin service "${name}" is not in the isolation allowlist`,
        { service: name }
      )
    }
    return (ctx.get as unknown as (service: string, strict?: boolean) => unknown)(name, strict)
  }

  return new Proxy(ctx, {
    get(target, property) {
      if (property === 'effect') {
        return countedEffect
      }
      if (property === 'get') {
        return guardedGet
      }
      const value = Reflect.get(target, property, target)
      if (typeof value === 'function') {
        return value.bind(target)
      }
      return value
    }
  })
}

export function snapshotUsage(tracker: ResourceTracker): BudgetUsage {
  return tracker.snapshot()
}
