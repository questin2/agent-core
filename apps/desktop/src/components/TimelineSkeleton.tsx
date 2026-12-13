import type { ReactElement } from 'react'
import { buildTimelineSkeleton } from '../lib/timeline-skeleton'

interface TimelineSkeletonProps {
  rows?: number
}

/**
 * Step 时间线骨架屏。
 * 行高与 `.timeline-row` 对齐，加载完成后替换为真实列表时不产生跳动。
 */
export function TimelineSkeleton({ rows = 5 }: TimelineSkeletonProps): ReactElement {
  const items = buildTimelineSkeleton(rows)

  return (
    <div
      className="timeline timeline-skeleton"
      aria-busy="true"
      aria-label="正在加载步骤时间线"
    >
      {items.map((item) => (
        <div
          key={item.id}
          className={`timeline-skeleton-row ${
            item.indent ? 'timeline-skeleton-indent' : ''
          }`}
        >
          <span className="timeline-skeleton-glyph skeleton-block" />
          <span className="timeline-skeleton-lines">
            <span
              className="skeleton-block skeleton-title"
              style={{ width: `${item.titleWidth}%` }}
            />
            <span
              className="skeleton-block skeleton-meta"
              style={{ width: `${item.metaWidth}%` }}
            />
          </span>
        </div>
      ))}
    </div>
  )
}
