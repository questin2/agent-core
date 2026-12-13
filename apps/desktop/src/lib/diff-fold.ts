import type { DiffHunkView, DiffLineRef } from './artifacts'

/** 折叠时每个 hunk 默认展示的行数。 */
export const DIFF_FOLD_LINE_LIMIT = 3

export interface FoldedHunk {
  hunkId: string
  header: string
  /** 当前可见的行；展开时等于原始行。 */
  lines: DiffLineRef[]
  /** 被折叠的行数，0 表示完全展开或本来就短。 */
  hiddenCount: number
  collapsible: boolean
  expanded: boolean
}

/**
 * 把 Diff 分块折算成“可见行 + 隐藏行数”。
 * 纯函数，便于在无 DOM 环境下测试折叠行为。
 */
export function foldDiffHunks(
  hunks: DiffHunkView[],
  expandedHunkIds: ReadonlySet<string>,
  limit: number = DIFF_FOLD_LINE_LIMIT
): FoldedHunk[] {
  const visibleLimit = Math.max(1, Math.floor(limit))

  return hunks.map((hunk) => {
    const collapsible = hunk.lines.length > visibleLimit
    const expanded = collapsible && expandedHunkIds.has(hunk.hunkId)
    const showAll = !collapsible || expanded

    return {
      hunkId: hunk.hunkId,
      header: hunk.header,
      lines: showAll ? hunk.lines : hunk.lines.slice(0, visibleLimit),
      hiddenCount:
        collapsible && !expanded ? hunk.lines.length - visibleLimit : 0,
      collapsible,
      expanded
    }
  })
}

export interface DiffFoldSummary {
  totalHidden: number
  collapsibleHunks: number
  allExpanded: boolean
}

export function summarizeFold(hunks: FoldedHunk[]): DiffFoldSummary {
  const collapsible = hunks.filter((hunk) => hunk.collapsible)
  return {
    totalHidden: hunks.reduce((sum, hunk) => sum + hunk.hiddenCount, 0),
    collapsibleHunks: collapsible.length,
    allExpanded:
      collapsible.length > 0 && collapsible.every((hunk) => hunk.expanded)
  }
}

/**
 * 一键切换：已全部展开时收起全部，否则展开全部可折叠 hunk。
 * 返回新的 hunk id 集合，保持 React 状态的不可变更新习惯。
 */
export function toggleAllHunks(hunks: FoldedHunk[]): Set<string> {
  if (summarizeFold(hunks).allExpanded) {
    return new Set()
  }
  return new Set(
    hunks.filter((hunk) => hunk.collapsible).map((hunk) => hunk.hunkId)
  )
}

/** 收起某个 hunk 时，如果选中行被隐藏，需要一并清空选择。 */
export function selectionHiddenByCollapse(
  selectionLineIds: readonly string[],
  hunk: FoldedHunk
): boolean {
  if (selectionLineIds.length === 0) {
    return false
  }
  const visible = new Set(hunk.lines.map((line) => line.lineId))
  return selectionLineIds.some((lineId) => !visible.has(lineId))
}
