import { describe, expect, it } from 'vitest'
import type { DiffHunkView } from '../src/lib/artifacts'
import {
  DIFF_FOLD_LINE_LIMIT,
  foldDiffHunks,
  selectionHiddenByCollapse,
  summarizeFold,
  toggleAllHunks
} from '../src/lib/diff-fold'

function hunk(id: string, lineCount: number): DiffHunkView {
  return {
    hunkId: id,
    header: `@@ -1,${lineCount} +1,${lineCount} @@`,
    lines: Array.from({ length: lineCount }, (_, index) => ({
      lineId: `${id}:${index + 1}`,
      hunkId: id,
      kind: 'context' as const,
      oldNumber: index + 1,
      newNumber: index + 1,
      content: `line ${index + 1}`
    }))
  }
}

describe('diff 折叠', () => {
  it('默认只展示前 3 行并给出剩余行数', () => {
    const folded = foldDiffHunks([hunk('h1', 8)], new Set())
    expect(folded[0]?.lines).toHaveLength(DIFF_FOLD_LINE_LIMIT)
    expect(folded[0]?.hiddenCount).toBe(5)
    expect(folded[0]?.collapsible).toBe(true)
    expect(folded[0]?.expanded).toBe(false)
  })

  it('展开单个 hunk 时展示全部行，其他 hunk 仍折叠', () => {
    const folded = foldDiffHunks(
      [hunk('h1', 6), hunk('h2', 9)],
      new Set(['h1'])
    )
    expect(folded[0]?.lines).toHaveLength(6)
    expect(folded[0]?.hiddenCount).toBe(0)
    expect(folded[0]?.expanded).toBe(true)
    expect(folded[1]?.lines).toHaveLength(3)
    expect(folded[1]?.hiddenCount).toBe(6)
  })

  it('短 hunk 不折叠也不显示剩余行数', () => {
    const folded = foldDiffHunks([hunk('short', 2)], new Set())
    expect(folded[0]?.collapsible).toBe(false)
    expect(folded[0]?.lines).toHaveLength(2)
    expect(folded[0]?.hiddenCount).toBe(0)
  })

  it('汇总隐藏行数并可一键展开 / 收起', () => {
    const collapsed = foldDiffHunks([hunk('h1', 8), hunk('h2', 5)], new Set())
    const summary = summarizeFold(collapsed)
    expect(summary.totalHidden).toBe(7)
    expect(summary.collapsibleHunks).toBe(2)
    expect(summary.allExpanded).toBe(false)

    const expandAll = toggleAllHunks(collapsed)
    expect([...expandAll].sort()).toEqual(['h1', 'h2'])
    const expanded = foldDiffHunks([hunk('h1', 8), hunk('h2', 5)], expandAll)
    expect(summarizeFold(expanded).allExpanded).toBe(true)
    expect(toggleAllHunks(expanded).size).toBe(0)
  })

  it('收起 hunk 后能判断选中行是否被隐藏', () => {
    const folded = foldDiffHunks([hunk('h1', 8)], new Set())
    expect(selectionHiddenByCollapse(['h1:2'], folded[0]!)).toBe(false)
    expect(selectionHiddenByCollapse(['h1:6'], folded[0]!)).toBe(true)
    expect(selectionHiddenByCollapse([], folded[0]!)).toBe(false)
  })

  it('非法 limit 会退化为至少 1 行', () => {
    const folded = foldDiffHunks([hunk('h1', 4)], new Set(), 0)
    expect(folded[0]?.lines).toHaveLength(1)
    expect(folded[0]?.hiddenCount).toBe(3)
  })
})
