/**
 * SegmentDisplay · 七段数码管读数
 *
 * 来源：mdrbx/nerv-ui（MIT）的 SegmentDisplay 组件（七段路径几何与
 * 段码表移植）。改动：
 *   1. 移除地址计数/倒计时内部定时器 —— 数值完全由外部传入，组件不做
 *      时间推算，避免出现「看着在跳但跟真实耗时无关」的假读数。
 *   2. 移除 framer-motion 与 Tailwind —— 只用 SVG path 与 CSS 令牌。
 *   3. 颜色改为单色令牌驱动（--seg-on / --seg-off / --seg-glow），
 *      不再内置 NERV 的五套霓虹配色。
 * 原实现见 https://github.com/mdrbx/nerv-ui（MIT, Copyright mdrbx）。
 * 详见 THIRD_PARTY_NOTICES.md。
 */

import type { ReactElement } from 'react'

/** 段序：[上, 右上, 右下, 下, 左下, 左上, 中] */
const SEGMENT_MAP: Record<string, readonly boolean[]> = {
  '0': [true, true, true, true, true, true, false],
  '1': [false, true, true, false, false, false, false],
  '2': [true, true, false, true, true, false, true],
  '3': [true, true, true, true, false, false, true],
  '4': [false, true, true, false, false, true, true],
  '5': [true, false, true, true, false, true, true],
  '6': [true, false, true, true, true, true, true],
  '7': [true, true, true, false, false, false, false],
  '8': [true, true, true, true, true, true, true],
  '9': [true, true, true, true, false, true, true]
}

const BLANK: readonly boolean[] = [false, false, false, false, false, false, false]

type SegmentSize = 'sm' | 'md'

const SIZE: Record<SegmentSize, { w: number; h: number; stroke: number; gap: number }> = {
  sm: { w: 13, h: 22, stroke: 2.4, gap: 2 },
  md: { w: 17, h: 29, stroke: 3.2, gap: 3 }
}

function buildPaths(w: number, h: number, stroke: number): string[] {
  const pad = stroke * 0.8
  const half = h / 2
  const inner = w - pad * 2
  return [
    `M ${pad + stroke} ${pad} L ${pad + inner - stroke} ${pad}`,
    `M ${w - pad} ${pad + stroke} L ${w - pad} ${half - stroke / 2}`,
    `M ${w - pad} ${half + stroke / 2} L ${w - pad} ${h - pad - stroke}`,
    `M ${pad + stroke} ${h - pad} L ${pad + inner - stroke} ${h - pad}`,
    `M ${pad} ${half + stroke / 2} L ${pad} ${h - pad - stroke}`,
    `M ${pad} ${pad + stroke} L ${pad} ${half - stroke / 2}`,
    `M ${pad + stroke} ${half} L ${pad + inner - stroke} ${half}`
  ]
}

function Digit({
  char,
  size
}: {
  char: string
  size: SegmentSize
}): ReactElement {
  const dims = SIZE[size]
  const lit = SEGMENT_MAP[char] ?? BLANK
  return (
    <svg
      width={dims.w}
      height={dims.h}
      viewBox={`0 0 ${dims.w} ${dims.h}`}
      aria-hidden="true"
    >
      {buildPaths(dims.w, dims.h, dims.stroke).map((d, index) => (
        <path
          key={index}
          className="seg-bar"
          data-lit={lit[index] ? 'true' : 'false'}
          d={d}
          strokeWidth={dims.stroke}
          strokeLinecap="square"
          fill="none"
        />
      ))}
    </svg>
  )
}

/** 秒数 → "M:SS" 或 "SS"；超过 99 分钟按 99:59 封顶，避免撑破布局 */
function formatSeconds(total: number, format: 'MM:SS' | 'SS'): string {
  const safe = Math.min(Math.max(0, Math.floor(total)), 5999)
  if (format === 'SS') {
    return String(Math.min(safe, 99)).padStart(2, '0')
  }
  const minutes = Math.floor(safe / 60)
  const seconds = safe % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

interface SegmentDisplayProps {
  /** 秒数；组件不做时间推算，调用方负责每帧/每秒更新 */
  seconds: number
  format?: 'MM:SS' | 'SS'
  size?: SegmentSize
  /** 上方小标签 */
  label?: string
  /** 数值达到该秒数时转为警示色 */
  warnAt?: number
  className?: string
}

export function SegmentDisplay({
  seconds,
  format = 'MM:SS',
  size = 'sm',
  label,
  warnAt,
  className = ''
}: SegmentDisplayProps): ReactElement {
  const text = formatSeconds(seconds, format)
  const warn = warnAt !== undefined && seconds >= warnAt
  return (
    <div
      className={`seg-display ${className}`.trim()}
      data-warn={warn ? 'true' : 'false'}
      role="timer"
      aria-label={label ? `${label} ${text}` : text}
    >
      {label ? <span className="seg-label mono">{label}</span> : null}
      <div className="seg-digits">
        {text.split('').map((char, index) =>
          char === ':' ? (
            <span key={index} className="seg-colon" aria-hidden="true">
              <i />
              <i />
            </span>
          ) : (
            <Digit key={index} char={char} size={size} />
          )
        )}
      </div>
    </div>
  )
}
