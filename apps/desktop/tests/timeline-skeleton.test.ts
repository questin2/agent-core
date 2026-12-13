import { describe, expect, it } from 'vitest'
import { buildTimelineSkeleton } from '../src/lib/timeline-skeleton'

describe('时间线骨架模型', () => {
  it('默认生成 5 行且形状稳定', () => {
    const rows = buildTimelineSkeleton()
    expect(rows).toHaveLength(5)
    expect(rows.map((row) => row.id)).toEqual([
      'timeline-skeleton-0',
      'timeline-skeleton-1',
      'timeline-skeleton-2',
      'timeline-skeleton-3',
      'timeline-skeleton-4'
    ])
    expect(buildTimelineSkeleton()).toEqual(rows)
  })

  it('每三行出现一级缩进，模拟子节点层级', () => {
    const rows = buildTimelineSkeleton(6)
    expect(rows.map((row) => row.indent)).toEqual([0, 0, 0, 1, 0, 0])
  })

  it('宽度在合理区间内且有限制范围', () => {
    const rows = buildTimelineSkeleton(20)
    expect(rows).toHaveLength(12)
    for (const row of rows) {
      expect(row.titleWidth).toBeGreaterThan(40)
      expect(row.titleWidth).toBeLessThanOrEqual(80)
      expect(row.metaWidth).toBeGreaterThan(20)
      expect(row.metaWidth).toBeLessThanOrEqual(52)
    }
  })

  it('count 为 0 或负数时至少保留一行', () => {
    expect(buildTimelineSkeleton(0)).toHaveLength(1)
    expect(buildTimelineSkeleton(-3)).toHaveLength(1)
  })
})
