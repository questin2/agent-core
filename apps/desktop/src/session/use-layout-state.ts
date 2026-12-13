import { useCallback, useEffect, useState, type Dispatch, type SetStateAction } from 'react'
import { flushSync } from 'react-dom'
import type { RuntimeLogEntry } from '@agent-demo/protocol'
import { PANEL_WIDTH, clampPanelWidth } from '../lib/panel-width'
import type { CenterView } from '../components/TaskHead'
import { THEME_KEY } from '../lib/app-view'
import {
  DEFAULT_UI_PREFERENCES,
  UI_PREFS_KEY,
  applyUiPreferences,
  parseUiPreferences,
  serializeUiPreferences,
  type MotionPreference,
  type UiPreferences,
  type UiScale
} from '../lib/ui-prefs'

/** 中心列的两个场景：对话工作台 / 设置页。 */
export type SceneMode = 'chat' | 'settings'

const PANEL_WIDTH_KEY = 'agent-demo.panel-width'

/** 面板宽度是纯视图偏好，落 localStorage 即可，不进 Core 数据库。 */
function readPanelWidth(): number {
  try {
    const raw = window.localStorage.getItem(PANEL_WIDTH_KEY)
    const parsed = raw ? Number(raw) : Number.NaN
    return Number.isFinite(parsed) ? clampPanelWidth(parsed) : PANEL_WIDTH.fallback
  } catch {
    return PANEL_WIDTH.fallback
  }
}

/** 主题切换用 View Transition 交叉淡化：Chromium 支持时才有，降级为瞬时切换。 */
type ViewTransitionCapableDocument = Document & {
  startViewTransition?: (callback: () => void) => { finished: Promise<void> }
}

function prefersReducedMotion(): boolean {
  if (document.documentElement.dataset.motion === 'reduce') return true
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

export interface LayoutState {
  centerView: CenterView
  setCenterView: Dispatch<SetStateAction<CenterView>>
  centerMode: SceneMode
  setCenterMode: Dispatch<SetStateAction<SceneMode>>
  panelOpen: boolean
  setPanelOpen: Dispatch<SetStateAction<boolean>>
  sidebarCollapsed: boolean
  setSidebarCollapsed: Dispatch<SetStateAction<boolean>>
  /** 右栏宽度：拖拽过程中实时变，松手才写盘。 */
  panelWidth: number
  setPanelWidth: Dispatch<SetStateAction<number>>
  commitPanelWidth: (width: number) => void
  theme: 'dark' | 'light'
  toggleTheme: () => void
  /** 显式设主题：设置页里要能直接点「深色 / 浅色」，而不是只能来回切。 */
  setTheme: (theme: 'dark' | 'light') => void
  uiScale: UiScale
  setUiScale: (scale: UiScale) => void
  motionPreference: MotionPreference
  setMotionPreference: (motion: MotionPreference) => void
  logDrawerOpen: boolean
  setLogDrawerOpen: Dispatch<SetStateAction<boolean>>
  logLevel: 'all' | RuntimeLogEntry['level']
  setLogLevel: Dispatch<SetStateAction<'all' | RuntimeLogEntry['level']>>
  invocationScope: 'task' | 'all'
  setInvocationScope: Dispatch<SetStateAction<'task' | 'all'>>
}

/**
 * 工作台的纯布局状态：视图切换、面板开合、宽度、主题、抽屉。
 *
 * 这一层刻意不碰任何 RPC 与业务数据——它只回答「现在屏幕上摆的是什么」。
 * 会话数据在 useAgentSession，两边的唯一耦合是会话动作会请求布局做跳转
 * （打开任务时展开右栏、打开产物时切回对话），方向单一，不互相持有。
 */
export function useLayoutState(): LayoutState {
  const [centerView, setCenterView] = useState<CenterView>('thread')
  const [centerMode, setCenterMode] = useState<SceneMode>('chat')
  const [panelOpen, setPanelOpen] = useState(true)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [panelWidth, setPanelWidth] = useState<number>(readPanelWidth)
  const [logDrawerOpen, setLogDrawerOpen] = useState(false)
  const [logLevel, setLogLevel] = useState<'all' | RuntimeLogEntry['level']>(
    'all'
  )
  const [invocationScope, setInvocationScope] = useState<'task' | 'all'>('task')
  const [theme, setThemeState] = useState<'dark' | 'light'>(() => {
    try {
      return window.localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark'
    } catch {
      return 'dark'
    }
  })
  const [prefs, setPrefs] = useState<UiPreferences>(() => {
    try {
      return parseUiPreferences(window.localStorage.getItem(UI_PREFS_KEY))
    } catch {
      return DEFAULT_UI_PREFERENCES
    }
  })

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    try {
      window.localStorage.setItem(THEME_KEY, theme)
    } catch {
      // 主题偏好写入失败不影响使用。
    }
  }, [theme])

  // 界面偏好（字号档 / 动效）落 dataset，CSS 属性选择器直接接管，不进 React 渲染。
  useEffect(() => {
    applyUiPreferences(document.documentElement, prefs)
    try {
      window.localStorage.setItem(UI_PREFS_KEY, serializeUiPreferences(prefs))
    } catch {
      // 隐私模式下写盘会抛，观感偏好丢了不影响当前会话。
    }
  }, [prefs])

  const setUiScale = useCallback((scale: UiScale): void => {
    setPrefs((current) => (current.scale === scale ? current : { ...current, scale }))
  }, [])

  const setMotionPreference = useCallback((motion: MotionPreference): void => {
    setPrefs((current) => (current.motion === motion ? current : { ...current, motion }))
  }, [])

  // 全局快捷键与参考原型保持一致：Ctrl+, 设置 · Ctrl+B 侧栏 · Ctrl+J 右栏 · Esc 回退
  useEffect(() => {
    const handler = (event: KeyboardEvent): void => {
      const mod = event.ctrlKey || event.metaKey
      if (mod && event.key === ',') {
        event.preventDefault()
        setCenterMode((current) => (current === 'settings' ? 'chat' : 'settings'))
        return
      }
      if (mod && event.key.toLowerCase() === 'b') {
        event.preventDefault()
        setSidebarCollapsed((current) => !current)
        return
      }
      if (mod && event.key.toLowerCase() === 'j') {
        event.preventDefault()
        setPanelOpen((current) => !current)
        return
      }
      if (event.key === 'Escape') {
        if (logDrawerOpen) {
          return
        }
        if (centerMode === 'settings') {
          setCenterMode('chat')
          return
        }
        if (panelOpen && document.activeElement === document.body) {
          setPanelOpen(false)
        }
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [centerMode, logDrawerOpen, panelOpen])

  // 日志抽屉自己吃掉 Esc：优先级高于「退出设置页」，避免一次按键退两层。
  useEffect(() => {
    if (!logDrawerOpen) {
      return
    }
    const handler = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setLogDrawerOpen(false)
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [logDrawerOpen])

  // 主题切换走 View Transition：浏览器在切换前后各拍一帧快照做交叉淡化，
  // 避免深色 HUD 直接闪成浅色造成刺眼。reduced-motion 或降级环境瞬时切换。
  const setTheme = useCallback((next: 'dark' | 'light'): void => {
    const root = document.documentElement
    const apply = (): void => {
      root.dataset.theme = next
      flushSync(() => setThemeState(next))
    }
    const doc = document as ViewTransitionCapableDocument
    if (!doc.startViewTransition || prefersReducedMotion()) {
      apply()
      return
    }
    doc.startViewTransition(apply)
  }, [])

  const toggleTheme = useCallback((): void => {
    setTheme(theme === 'dark' ? 'light' : 'dark')
  }, [setTheme, theme])

  const commitPanelWidth = useCallback((width: number): void => {
    setPanelWidth(width)
    try {
      window.localStorage.setItem(PANEL_WIDTH_KEY, String(width))
    } catch {
      // 隐私模式下 localStorage 可能抛错：宽度偏好丢失无所谓，不打断交互。
    }
  }, [])

  return {
    centerView,
    setCenterView,
    centerMode,
    setCenterMode,
    panelOpen,
    setPanelOpen,
    sidebarCollapsed,
    setSidebarCollapsed,
    panelWidth,
    setPanelWidth,
    commitPanelWidth,
    theme,
    toggleTheme,
    setTheme,
    uiScale: prefs.scale,
    setUiScale,
    motionPreference: prefs.motion,
    setMotionPreference,
    logDrawerOpen,
    setLogDrawerOpen,
    logLevel,
    setLogLevel,
    invocationScope,
    setInvocationScope
  }
}
