/**
 * 右栏宽度的唯一真源。
 *
 * 抽出来是因为 RightPanel 现在是懒加载的：布局层（useLayoutState）要读
 * 宽度上下限与持久化值，若继续从组件文件里 import，就会把整个面板
 * 及其依赖（Diff / 产物审查 / 审批）拖回首屏 chunk，分包等于白做。
 */

export const PANEL_WIDTH = { min: 320, max: 720, fallback: 420 } as const

export function clampPanelWidth(value: number): number {
  if (!Number.isFinite(value)) {
    return PANEL_WIDTH.fallback
  }
  return Math.min(PANEL_WIDTH.max, Math.max(PANEL_WIDTH.min, Math.round(value)))
}
