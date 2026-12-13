import { describe, expect, it } from 'vitest'
import { PluginScheduler } from '../src/runtime/scheduler'

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

describe('PluginScheduler（反重力式轻量调度）', () => {
  it('并发闸门限制同时运行的任务数', async () => {
    const scheduler = new PluginScheduler({ concurrency: 3 })
    let running = 0
    let peak = 0

    await Promise.all(
      Array.from({ length: 12 }, (_, index) =>
        scheduler.schedule({
          id: `task-${index}`,
          priority: 'normal',
          timeout_ms: 5_000,
          run: async () => {
            running += 1
            peak = Math.max(peak, running)
            await delay(10)
            running -= 1
          }
        })
      )
    )

    expect(peak).toBeLessThanOrEqual(3)
    const metrics = scheduler.getMetrics()
    expect(metrics.completed).toBe(12)
    expect(metrics.failed).toBe(0)
    expect(metrics.p95_run_ms).toBeGreaterThan(0)
  })

  it('critical 优先于 background', async () => {
    const scheduler = new PluginScheduler({ concurrency: 1 })
    const order: string[] = []

    const background = scheduler.schedule({
      id: 'bg',
      priority: 'background',
      timeout_ms: 5_000,
      run: async () => {
        order.push('bg')
      }
    })
    // 让 background 先入队，再放入 critical。
    await delay(1)
    const critical = scheduler.schedule({
      id: 'critical',
      priority: 'critical',
      timeout_ms: 5_000,
      run: async () => {
        order.push('critical')
      }
    })

    await Promise.all([background, critical])
    expect(order).toEqual(['bg', 'critical'])
  })

  it('排队超时快速失败而不是无限等待', async () => {
    const scheduler = new PluginScheduler({ concurrency: 1 })
    const blocker = scheduler.schedule({
      id: 'blocker',
      priority: 'critical',
      timeout_ms: 5_000,
      run: () => delay(60)
    })
    const impatient = scheduler.schedule({
      id: 'impatient',
      priority: 'background',
      timeout_ms: 5,
      run: async () => 'never'
    })

    await expect(impatient).rejects.toThrow(/deadline/)
    await blocker
    expect(scheduler.getMetrics().failed).toBeGreaterThanOrEqual(1)
  })
})
