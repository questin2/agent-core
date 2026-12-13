import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RefreshScheduler } from '../src/lib/refresh-scheduler'

describe('事件刷新合并器', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('debounce 窗口只触发一次刷新', () => {
    const calls: number[] = []
    const scheduler = new RefreshScheduler(() => calls.push(Date.now()), {
      debounceMs: 100,
      maxWaitMs: 400
    })

    scheduler.schedule()
    vi.advanceTimersByTime(50)
    scheduler.schedule()
    vi.advanceTimersByTime(50)
    scheduler.schedule()
    expect(calls).toHaveLength(0)

    vi.advanceTimersByTime(100)
    expect(calls).toHaveLength(1)
  })

  it('持续事件下达到最大等待时间也会刷新，不会被无限重置', () => {
    const calls: number[] = []
    const scheduler = new RefreshScheduler(() => calls.push(Date.now()), {
      debounceMs: 100,
      maxWaitMs: 300
    })

    scheduler.schedule()
    // 每 50ms 来一个事件，模拟流式分片；debounce 会被不断重置，但 maxWait 到点必须刷新
    for (let index = 0; index < 6; index += 1) {
      vi.advanceTimersByTime(50)
      scheduler.schedule()
    }

    expect(calls).toHaveLength(1)

    // 到达 maxWait 触发后重新计时，下一轮事件仍能刷新
    vi.advanceTimersByTime(100)
    expect(calls).toHaveLength(2)
  })

  it('cancel 之后不再触发', () => {
    const calls: number[] = []
    const scheduler = new RefreshScheduler(() => calls.push(Date.now()), {
      debounceMs: 50,
      maxWaitMs: 200
    })

    scheduler.schedule()
    scheduler.cancel()
    vi.advanceTimersByTime(500)
    expect(calls).toHaveLength(0)
  })

  it('刷新后重新计时，下一次事件仍会合并', () => {
    const calls: number[] = []
    const scheduler = new RefreshScheduler(() => calls.push(Date.now()), {
      debounceMs: 80,
      maxWaitMs: 200
    })

    scheduler.schedule()
    vi.advanceTimersByTime(80)
    expect(calls).toHaveLength(1)

    scheduler.schedule()
    vi.advanceTimersByTime(79)
    expect(calls).toHaveLength(1)
    vi.advanceTimersByTime(1)
    expect(calls).toHaveLength(2)
  })
})
