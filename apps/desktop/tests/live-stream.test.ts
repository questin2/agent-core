import { describe, expect, it } from 'vitest'
import { applyStreamDelta, type LiveStreamState } from '../src/lib/live-stream'

function delta(overrides: Partial<Parameters<typeof applyStreamDelta>[1]> = {}) {
  return {
    nodeId: 'node_1',
    messageId: 'msg_1',
    chunkIndex: 0,
    delta: 'a',
    done: false,
    ...overrides
  }
}

describe('实时流合并', () => {
  it('按分片顺序拼接文本', () => {
    const seen = new Set<string>()
    const first = applyStreamDelta(null, delta({ delta: '你' }), seen)
    expect(first.state?.text).toBe('你')

    const second = applyStreamDelta(
      first.state,
      delta({ chunkIndex: 1, delta: '好' }),
      seen
    )
    expect(second.state?.text).toBe('你好')
    expect(second.state?.done).toBe(false)
  })

  it('重复的 chunk_index 会被丢弃', () => {
    const seen = new Set<string>()
    const first = applyStreamDelta(null, delta({ delta: 'abc' }), seen)
    const duplicate = applyStreamDelta(first.state, delta({ delta: 'abc' }), seen)

    expect(duplicate.duplicate).toBe(true)
    expect(duplicate.state?.text).toBe('abc')
  })

  it('done 标记保持粘性', () => {
    const seen = new Set<string>()
    const first = applyStreamDelta(null, delta({ done: true }), seen)
    const next = applyStreamDelta(
      first.state,
      delta({ chunkIndex: 1, delta: 'b', done: false }),
      seen
    )
    expect(next.state?.done).toBe(true)
  })

  it('新 message 会替换旧内容', () => {
    const seen = new Set<string>()
    const first = applyStreamDelta(null, delta({ delta: 'old' }), seen)
    const next = applyStreamDelta(
      first.state,
      delta({ messageId: 'msg_2', chunkIndex: 0, delta: 'new' }),
      seen
    )
    expect(next.state).toMatchObject({
      messageId: 'msg_2',
      text: 'new',
      done: false
    })
  })

  it('缺少 message_id 时忽略该分片', () => {
    const seen = new Set<string>()
    const first = applyStreamDelta(null, delta(), seen)
    const next = applyStreamDelta(first.state, delta({ messageId: null }), seen)
    expect(next.state).toBe(first.state)
    expect(next.duplicate).toBe(false)
  })

  it('相同内容但不同 message 不会被误判为重复', () => {
    const seen = new Set<string>()
    const first = applyStreamDelta(null, delta({ messageId: 'm1' }), seen)
    const second = applyStreamDelta(
      first.state,
      delta({ messageId: 'm2' }),
      seen
    )
    expect(second.duplicate).toBe(false)
    expect(second.state?.messageId).toBe('m2')
  })

  it('空 delta 且非 done 时不产生新状态对象', () => {
    const seen = new Set<string>()
    const current: LiveStreamState = {
      nodeId: 'n',
      messageId: 'm',
      text: 'x',
      done: false
    }
    const result = applyStreamDelta(
      current,
      delta({ messageId: 'm', chunkIndex: 9, delta: '', done: false }),
      seen
    )
    expect(result.state).toBe(current)
  })
})
