import { describe, expect, it } from 'vitest'
import {
  DEFAULT_UI_PREFERENCES,
  applyUiPreferences,
  parseUiPreferences,
  serializeUiPreferences,
  type DatasetHost
} from '../src/lib/ui-prefs'
import { trapStep } from '../src/lib/use-focus-trap'
import { PANEL_WIDTH, clampPanelWidth } from '../src/lib/panel-width'

describe('界面偏好解析', () => {
  it('没有存过值时用默认档', () => {
    expect(parseUiPreferences(null)).toEqual(DEFAULT_UI_PREFERENCES)
    expect(parseUiPreferences('')).toEqual(DEFAULT_UI_PREFERENCES)
  })

  it('非法 JSON 不抛错，退回默认', () => {
    expect(parseUiPreferences('{oops')).toEqual(DEFAULT_UI_PREFERENCES)
    expect(parseUiPreferences('null')).toEqual(DEFAULT_UI_PREFERENCES)
    expect(parseUiPreferences('"large"')).toEqual(DEFAULT_UI_PREFERENCES)
  })

  it('只接受已知枚举，脏值一律归位', () => {
    expect(parseUiPreferences('{"scale":"huge","motion":"off"}')).toEqual(
      DEFAULT_UI_PREFERENCES
    )
    expect(
      parseUiPreferences('{"scale":"large","motion":"reduced"}')
    ).toEqual({ scale: 'large', motion: 'reduced' })
  })

  it('序列化后能原样解析回来', () => {
    const prefs = { scale: 'large', motion: 'reduced' } as const
    expect(parseUiPreferences(serializeUiPreferences(prefs))).toEqual(prefs)
  })
})

describe('界面偏好落地到 dataset', () => {
  const host = (): DatasetHost => ({ dataset: {} })

  it('默认档不写属性，避免 DOM 里出现「显式等于默认」的噪音', () => {
    const node = host()
    applyUiPreferences(node, DEFAULT_UI_PREFERENCES)
    expect(node.dataset).toEqual({})
  })

  it('非默认档写成 CSS 属性选择器认的名字', () => {
    const node = host()
    applyUiPreferences(node, { scale: 'large', motion: 'reduced' })
    expect(node.dataset).toEqual({ uiScale: 'large', motion: 'reduce' })
  })

  it('从非默认退回默认时清掉旧属性', () => {
    const node = host()
    applyUiPreferences(node, { scale: 'large', motion: 'reduced' })
    applyUiPreferences(node, DEFAULT_UI_PREFERENCES)
    expect(node.dataset).toEqual({})
  })
})

describe('焦点陷阱步进', () => {
  it('正向走到末位回卷到首位', () => {
    expect(trapStep(0, 3, false)).toBeNull()
    expect(trapStep(1, 3, false)).toBeNull()
    expect(trapStep(2, 3, false)).toBe(0)
  })

  it('反向走到首位回卷到末位', () => {
    expect(trapStep(2, 3, true)).toBeNull()
    expect(trapStep(0, 3, true)).toBe(2)
  })

  it('焦点不在容器内时，正向从第一个开始、反向从最后一个开始', () => {
    expect(trapStep(-1, 3, false)).toBe(0)
    expect(trapStep(-1, 3, true)).toBe(2)
  })

  it('没有可聚焦元素时不接管，避免把 Tab 彻底卡死', () => {
    expect(trapStep(-1, 0, false)).toBeNull()
    expect(trapStep(0, 0, false)).toBeNull()
  })
})

describe('右栏宽度钳制', () => {
  it('越界值收进上下限', () => {
    expect(clampPanelWidth(100)).toBe(PANEL_WIDTH.min)
    expect(clampPanelWidth(2000)).toBe(PANEL_WIDTH.max)
  })

  it('小数四舍五入，非数字退回默认', () => {
    expect(clampPanelWidth(430.6)).toBe(431)
    expect(clampPanelWidth(Number.NaN)).toBe(PANEL_WIDTH.fallback)
    expect(clampPanelWidth(Number.POSITIVE_INFINITY)).toBe(PANEL_WIDTH.fallback)
  })
})
