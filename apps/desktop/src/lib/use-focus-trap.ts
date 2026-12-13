import { useEffect, type RefObject } from 'react'

/**
 * 焦点陷阱：把一个浮层变成真正的模态对话框。
 *
 * 为什么不能只写 role="dialog"：读屏会被告知「这里是对话框、外面是惰性的」，
 * 但键盘不受影响——Tab 一路能走到背后的工作台上，用户在看不见焦点的地方
 * 敲回车，很容易误触「删除任务」这类操作。
 *
 * 只处理 Tab 键，其余键交回业务；不接管 Esc（Esc 的优先级属于布局层，
 * 抽屉 → 设置 → 面板是三级回退，混在一起会一次退两层）。
 */

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])'
].join(',')

/** 可见性过滤：`display:none` 的按钮不该占 Tab 位（offsetParent 为 null）。 */
export function listFocusable(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (element) => element.offsetParent !== null || element === document.activeElement
  )
}

/**
 * 计算 Tab / Shift+Tab 该落到哪一格。
 *
 * 返回 null 表示「浏览器默认行为已经正确」，调用方不必 preventDefault——
 * 少拦一次默认行为，就少一处和浏览器对不齐的地方。
 */
export function trapStep(
  index: number,
  count: number,
  shift: boolean
): number | null {
  if (count <= 0) {
    return null
  }
  if (index < 0 || index >= count) {
    return shift ? count - 1 : 0
  }
  if (shift) {
    return index === 0 ? count - 1 : null
  }
  return index === count - 1 ? 0 : null
}

export function useFocusTrap<T extends HTMLElement>(
  ref: RefObject<T | null>,
  active: boolean
): void {
  useEffect(() => {
    if (!active) {
      return
    }
    const root = ref.current
    if (!root) {
      return
    }

    // 记住打开前的落点，关闭时还回去——否则焦点掉到 body，下次 Tab 从头开始。
    const previous = document.activeElement as HTMLElement | null
    const first = listFocusable(root)[0] ?? root
    first.focus()

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Tab') {
        return
      }
      const items = listFocusable(root)
      const current = items.indexOf(document.activeElement as HTMLElement)
      const target = trapStep(current, items.length, event.shiftKey)

      if (event.currentTarget === root && current === -1 && items.length === 0) {
        event.preventDefault()
        root.focus()
        return
      }
      if (target === null) {
        return
      }
      event.preventDefault()
      items[target]?.focus()
    }

    root.addEventListener('keydown', handleKeyDown)
    return () => {
      root.removeEventListener('keydown', handleKeyDown)
      if (previous && previous.isConnected) {
        previous.focus()
      }
    }
  }, [active, ref])
}
