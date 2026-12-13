import { describe, expect, it } from 'vitest'
import { Typewriter, type TypewriterOptions } from '../src/lib/typewriter'

interface Harness {
  tw: Typewriter
  target: { textContent: string }
  events: string[]
  chars: string[]
  step: (delta?: number) => void
  hasFrame: () => boolean
  text: () => string
}

function createHarness(options: Partial<TypewriterOptions> = {}): Harness {
  let frameCallback: ((timestamp: number) => void) | null = null
  let time = 0
  const target = { textContent: '' }
  const events: string[] = []
  const chars: string[] = []

  const tw = new Typewriter({
    charDelayMs: 10,
    maxCharsPerFrame: 5,
    burstThreshold: 0,
    target,
    requestFrame: (callback) => {
      frameCallback = callback
      return 1
    },
    cancelFrame: () => {
      frameCallback = null
    },
    now: () => time,
    onStart: () => events.push('start'),
    onChar: (char) => chars.push(char),
    onComplete: () => events.push('complete'),
    onCancel: (reason) => events.push(`cancel:${reason}`),
    ...options
  })

  return {
    tw,
    target,
    events,
    chars,
    step: (delta = 10) => {
      time += delta
      const callback = frameCallback
      frameCallback = null
      callback?.(time)
    },
    hasFrame: () => frameCallback !== null,
    text: () => target.textContent
  }
}

describe('Typewriter 逐字渲染', () => {
  it('正常渲染：按间隔逐字输出并在完成后回调一次', () => {
    const harness = createHarness()
    harness.tw.feed('hello')

    // 首帧只对时，从第二帧开始产出字符
    for (let index = 0; index < 10 && harness.hasFrame(); index += 1) {
      harness.step()
    }

    expect(harness.text()).toBe('hello')
    expect(harness.chars.join('')).toBe('hello')
    expect(harness.events).toEqual(['start', 'complete'])
    expect(harness.tw.status).toBe('completed')
  })

  it('渲染过程中追加内容会拼接输出', () => {
    const harness = createHarness({ maxCharsPerFrame: 1 })
    harness.tw.feed('ab')
    harness.step()
    harness.step()
    harness.tw.feed('cd')

    for (let index = 0; index < 10 && harness.hasFrame(); index += 1) {
      harness.step()
    }

    expect(harness.text()).toBe('abcd')
    expect(harness.events.filter((event) => event === 'complete')).toHaveLength(1)
  })

  it('空内容不触发 onStart，finish 后立即完成', () => {
    const harness = createHarness()
    harness.tw.feed('')

    expect(harness.events).toEqual([])
    expect(harness.hasFrame()).toBe(false)

    harness.tw.finish()
    expect(harness.events).toEqual(['complete'])
    expect(harness.text()).toBe('')
    expect(harness.tw.status).toBe('completed')
  })

  it('运行中终止会保留已输出文本并只回调一次 onCancel', () => {
    const harness = createHarness({ maxCharsPerFrame: 1 })
    harness.tw.feed('abcdef')
    harness.step()
    harness.step()
    harness.step()

    const renderedBeforeCancel = harness.text()
    harness.tw.cancel('user')

    expect(harness.events).toEqual(['start', 'cancel:user'])
    expect(harness.text()).toBe(renderedBeforeCancel)
    expect(harness.hasFrame()).toBe(false)

    harness.step()
    harness.step()
    expect(harness.text()).toBe(renderedBeforeCancel)
  })

  it('cancel({ clear: true }) 会清空目标节点', () => {
    const harness = createHarness({ maxCharsPerFrame: 1 })
    harness.tw.feed('abcdef')
    harness.step()
    harness.step()
    harness.tw.cancel('reset', { clear: true })

    expect(harness.text()).toBe('')
    expect(harness.tw.status).toBe('cancelled')
  })

  it('超长文本单帧渲染量受上限约束，且最终能追平', () => {
    const harness = createHarness({
      charDelayMs: 1,
      maxCharsPerFrame: 100,
      burstThreshold: 100
    })
    const total = 5000
    harness.tw.feed('x'.repeat(total))

    let previous = 0
    let maxPerFrame = 0
    for (let frame = 0; frame < 200 && harness.hasFrame(); frame += 1) {
      harness.step(16)
      const current = harness.text().length
      maxPerFrame = Math.max(maxPerFrame, current - previous)
      previous = current
    }

    expect(harness.text()).toHaveLength(total)
    expect(maxPerFrame).toBeLessThanOrEqual(100)
    expect(harness.events).toContain('complete')
  })

  it('暂停期间不产出字符，恢复后继续', () => {
    const harness = createHarness({ maxCharsPerFrame: 1 })
    harness.tw.feed('abcdef')
    harness.step()
    harness.step()
    const pausedAt = harness.text().length

    harness.tw.pause()
    for (let index = 0; index < 5; index += 1) {
      harness.step()
    }
    expect(harness.text().length).toBe(pausedAt)

    harness.tw.resume()
    for (let index = 0; index < 10 && harness.hasFrame(); index += 1) {
      harness.step()
    }
    expect(harness.text()).toBe('abcdef')
  })

  it('finish 立即输出剩余内容且不再调度帧', () => {
    const harness = createHarness({ maxCharsPerFrame: 1 })
    harness.tw.feed('abcdef')
    harness.step()
    harness.step()

    harness.tw.finish()

    expect(harness.text()).toBe('abcdef')
    expect(harness.events.filter((event) => event === 'complete')).toHaveLength(1)
    expect(harness.hasFrame()).toBe(false)

    harness.step()
    expect(harness.text()).toBe('abcdef')
  })

  it('快照恢复后能从断点继续渲染', () => {
    const harness = createHarness({ maxCharsPerFrame: 1 })
    harness.tw.feed('abcdef')
    harness.step()
    harness.step()
    harness.step()

    const snapshot = harness.tw.snapshot()
    expect(snapshot.rendered.length).toBeGreaterThan(0)
    expect(snapshot.pending.length).toBeGreaterThan(0)

    harness.tw.cancel('interrupted')
    harness.tw.restore(snapshot)
    for (let index = 0; index < 10 && harness.hasFrame(); index += 1) {
      harness.step()
    }

    expect(harness.text()).toBe('abcdef')
    expect(harness.tw.status).toBe('completed')
  })

  it('单帧字符上限始终生效（即使字符延迟为 0）', () => {
    const harness = createHarness({
      charDelayMs: 0,
      maxCharsPerFrame: 3,
      burstThreshold: 0
    })
    harness.tw.feed('0123456789')

    let previous = 0
    let maxPerFrame = 0
    for (let frame = 0; frame < 20 && harness.hasFrame(); frame += 1) {
      harness.step(16)
      const current = harness.text().length
      maxPerFrame = Math.max(maxPerFrame, current - previous)
      previous = current
    }

    expect(maxPerFrame).toBeLessThanOrEqual(3)
    expect(harness.text()).toBe('0123456789')
  })
})
