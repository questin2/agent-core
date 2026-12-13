/**
 * WireframeLoader · 线框八面体加载指示器
 *
 * 来源：mdrbx/nerv-ui（MIT）的 WireframeLoader 组件。
 * 本项目移植时做了三处改动：
 *   1. 移除 framer-motion —— 全部动画改为 CSS keyframes，
 *      描边展开靠 stroke-dashoffset 的 animation-delay 分级。
 *   2. 移除 Tailwind 与内联颜色 —— 颜色由 --wf-color 令牌驱动，
 *      跟随深浅主题。
 *   3. 去掉 3D 旋转的 perspective 包装层，改用 CSS transform-style，
 *      减少一层 DOM。
 * 原实现见 https://github.com/mdrbx/nerv-ui（MIT, Copyright mdrbx）。
 * 详见 THIRD_PARTY_NOTICES.md。
 */

import type { ReactElement } from 'react'

interface WireframeLoaderProps {
  /** 图形边长，像素 */
  size?: number
  /** 下方标签；传空串则不渲染标签 */
  label?: string
  /** 旋转一周的秒数 */
  speed?: number
  className?: string
}

/* 八面体等轴测投影：外菱形 + 内菱形 + 十字 + 四条结构斜线。
 * viewBox 固定 100×100，实际尺寸由 size 缩放，所以路径不用重算。 */
const OUTER = '50,5 95,50 50,95 5,50'
const INNER = '50,25 75,50 50,75 25,50'
const DIAGONALS = [
  { x1: 50, y1: 5, x2: 75, y2: 50 },
  { x1: 50, y1: 5, x2: 25, y2: 50 },
  { x1: 50, y1: 95, x2: 75, y2: 50 },
  { x1: 50, y1: 95, x2: 25, y2: 50 }
]

export function WireframeLoader({
  size = 44,
  label = '',
  speed = 2.5,
  className = ''
}: WireframeLoaderProps): ReactElement {
  return (
    <div
      className={`wf-loader ${className}`.trim()}
      style={{ '--wf-speed': `${speed}s` } as React.CSSProperties}
      role="status"
      aria-label={label || '加载中'}
    >
      <div className="wf-stage">
        <svg
          className="wf-svg"
          width={size}
          height={size}
          viewBox="0 0 100 100"
          fill="none"
          aria-hidden="true"
        >
          {/* 描边展开：pathLength 统一归一化为 1，dasharray 就能对所有
              边共用一套数值，不必逐条算真实周长。delay 让线依次画出。 */}
          <polygon
            className="wf-edge wf-edge-main"
            points={OUTER}
            pathLength={1}
            style={{ animationDelay: '0ms' }}
          />
          <line
            className="wf-edge wf-edge-soft"
            x1={5}
            y1={50}
            x2={95}
            y2={50}
            pathLength={1}
            style={{ animationDelay: '600ms' }}
          />
          <line
            className="wf-edge wf-edge-soft"
            x1={50}
            y1={5}
            x2={50}
            y2={95}
            pathLength={1}
            style={{ animationDelay: '800ms' }}
          />
          <polygon
            className="wf-edge wf-edge-inner"
            points={INNER}
            pathLength={1}
            style={{ animationDelay: '400ms' }}
          />
          {DIAGONALS.map((edge, index) => (
            <line
              key={`${edge.x1}-${edge.y1}-${edge.x2}`}
              className="wf-edge wf-edge-hair"
              x1={edge.x1}
              y1={edge.y1}
              x2={edge.x2}
              y2={edge.y2}
              pathLength={1}
              style={{ animationDelay: `${1000 + index * 100}ms` }}
            />
          ))}
        </svg>
      </div>
      {label ? <span className="wf-label mono">{label}</span> : null}
    </div>
  )
}
