export interface TimelineSkeletonRow {
  id: string
  /** 0 表示根节点，1 表示子节点缩进。 */
  indent: 0 | 1
  /** 标题占位宽度（百分比），用于生成错落的骨架条。 */
  titleWidth: number
  metaWidth: number
}

const TITLE_WIDTHS = [72, 58, 80, 64, 70, 54]
const META_WIDTHS = [44, 38, 52, 40, 46, 36]

/**
 * 生成时间线骨架行模型。
 * 固定宽度序列而不是随机值，保证每次渲染形状一致、不闪烁。
 */
export function buildTimelineSkeleton(
  count = 5,
  indentEvery = 3
): TimelineSkeletonRow[] {
  const total = Math.max(1, Math.min(12, Math.floor(count)))
  const step = Math.max(1, Math.floor(indentEvery))
  const rows: TimelineSkeletonRow[] = []

  for (let index = 0; index < total; index += 1) {
    rows.push({
      id: `timeline-skeleton-${index}`,
      indent: index > 0 && index % step === 0 ? 1 : 0,
      titleWidth: TITLE_WIDTHS[index % TITLE_WIDTHS.length] ?? 64,
      metaWidth: META_WIDTHS[index % META_WIDTHS.length] ?? 40
    })
  }

  return rows
}
