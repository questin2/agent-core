/**
 * 界面偏好：主题之外的三件事——字号档、动效开关、面板默认开合。
 *
 * 为什么不进 Core 数据库：这些是「这台机器上这个人」的观感偏好，
 * 换台机器就是另一套屏幕尺寸；落 localStorage 即可，Core 不必知道。
 *
 * 这一层刻意做成纯函数 + 一个 DOM 写入点：解析/序列化/落地都能脱离
 * React 单测（渲染层没引 jsdom，见 vitest.config.mts 的取舍说明）。
 */

export type UiScale = 'standard' | 'large'
export type MotionPreference = 'system' | 'reduced'

export interface UiPreferences {
  /** 界面字号档：large 会把 UI 段整体抬一档（11→12 … 15→16），显示段不动。 */
  scale: UiScale
  /** reduced 时无视系统设置一律关动效；system 交回媒体查询。 */
  motion: MotionPreference
}

export const UI_PREFS_KEY = 'agent-demo.ui-prefs'

export const DEFAULT_UI_PREFERENCES: UiPreferences = {
  scale: 'standard',
  motion: 'system'
}

/** 只认已知枚举值：localStorage 里可能是上个版本写入的脏数据。 */
export function parseUiPreferences(raw: string | null): UiPreferences {
  if (!raw) {
    return DEFAULT_UI_PREFERENCES
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') {
      return DEFAULT_UI_PREFERENCES
    }
    const record = parsed as Record<string, unknown>
    return {
      scale: record.scale === 'large' ? 'large' : 'standard',
      motion: record.motion === 'reduced' ? 'reduced' : 'system'
    }
  } catch {
    return DEFAULT_UI_PREFERENCES
  }
}

export function serializeUiPreferences(prefs: UiPreferences): string {
  return JSON.stringify(prefs)
}

/** 最小的 DOM 宿主契约：只要 dataset，单测里传个对象即可。 */
export interface DatasetHost {
  dataset: Record<string, string | undefined>
}

/**
 * 写入 documentElement.dataset，由 CSS 的属性选择器接管：
 *   [data-ui-scale='large'] → 抬字号
 *   [data-motion='reduce']  → 关动效
 * 默认档不写属性，避免在 DOM 里留下「显式等于默认」的噪音。
 */
export function applyUiPreferences(host: DatasetHost, prefs: UiPreferences): void {
  if (prefs.scale === 'large') {
    host.dataset.uiScale = 'large'
  } else {
    delete host.dataset.uiScale
  }

  if (prefs.motion === 'reduced') {
    host.dataset.motion = 'reduce'
  } else {
    delete host.dataset.motion
  }
}
