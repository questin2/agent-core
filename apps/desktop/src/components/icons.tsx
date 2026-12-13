import type { ReactElement } from 'react'

export type IconName =
  | 'clock'
  | 'branch'
  | 'layers'
  | 'alert'
  | 'terminal'
  | 'check'
  | 'close'
  | 'file'
  | 'spark'
  | 'activity'
  | 'chevron'

const PATHS: Record<IconName, ReactElement> = {
  clock: (
    <>
      <circle cx="8" cy="8" r="5.6" />
      <path d="M8 4.9V8l2.2 1.4" />
    </>
  ),
  branch: (
    <>
      <circle cx="4.2" cy="3.6" r="1.6" />
      <circle cx="4.2" cy="12.4" r="1.6" />
      <circle cx="11.8" cy="6.2" r="1.6" />
      <path d="M4.2 5.2v5.6" />
      <path d="M5.8 3.6h2.2a2.2 2.2 0 0 1 2.2 2.2v.2" />
    </>
  ),
  layers: (
    <>
      <path d="M8 2.4 13.4 5.4 8 8.4 2.6 5.4 8 2.4Z" />
      <path d="m2.6 8.4 5.4 3 5.4-3" />
      <path d="m2.6 11.2 5.4 3 5.4-3" />
    </>
  ),
  alert: (
    <>
      <path d="M8 2.8 14 13.4H2L8 2.8Z" />
      <path d="M8 6.6v2.9" />
      <path d="M8 11.4h.01" />
    </>
  ),
  terminal: (
    <>
      <rect x="2" y="3.2" width="12" height="9.6" rx="1.8" />
      <path d="m5 6.6 1.8 1.7L5 10" />
      <path d="M8.6 10h2.6" />
    </>
  ),
  check: <path d="m3.4 8.4 3 3 6.2-6.8" />,
  close: <path d="m4.4 4.4 7.2 7.2M11.6 4.4l-7.2 7.2" />,
  file: (
    <>
      <path d="M4 2.4h4.8L12.6 6v7.6H4V2.4Z" />
      <path d="M8.6 2.6V6.2h3.8" />
    </>
  ),
  spark: (
    <>
      <path d="M8 2.2c.5 2.7 1.4 3.6 4.1 4.1-2.7.5-3.6 1.4-4.1 4.1-.5-2.7-1.4-3.6-4.1-4.1 2.7-.5 3.6-1.4 4.1-4.1Z" />
      <path d="M12.2 10.2c.2 1.1.6 1.5 1.7 1.7-1.1.2-1.5.6-1.7 1.7-.2-1.1-.6-1.5-1.7-1.7 1.1-.2 1.5-.6 1.7-1.7Z" />
    </>
  ),
  activity: <path d="M2.2 9.2h2.3l1.6-4.4 2.2 7 1.7-4.6h3.8" />,
  chevron: <path d="m6.2 4.4 3.6 3.6-3.6 3.6" />
}

export function Icon({
  name,
  size = 14,
  className
}: {
  name: IconName
  size?: number
  className?: string
}): ReactElement {
  return (
    <svg
      className={`icon ${className ?? ''}`}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {PATHS[name]}
    </svg>
  )
}
