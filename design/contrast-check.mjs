#!/usr/bin/env node
/**
 * WCAG 2.1 对比度校验 · 深浅双主题同 token
 *
 * 直接读取 apps/desktop/src/styles/tokens.css，解析 :root 与 :root[data-theme='light']
 * 两组变量，按 WCAG 相对亮度公式计算关键前景/背景配对的对比度。
 *
 * 判定标准：正文 >= 4.5:1（AA），大字/图标与 UI 边界 >= 3:1（AA 大字号）。
 * 用法：node design/contrast-check.mjs  （失败时退出码 1）
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const css = readFileSync(join(here, '..', 'apps', 'desktop', 'src', 'styles', 'tokens.css'), 'utf8')

/** 从指定选择器块里抽取 --var: value 对 */
function parseBlock(source, selector) {
  const start = source.indexOf(selector)
  if (start < 0) throw new Error(`未找到选择器 ${selector}`)
  const open = source.indexOf('{', start)
  let depth = 0
  let end = open
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1
    else if (source[i] === '}') {
      depth -= 1
      if (depth === 0) {
        end = i
        break
      }
    }
  }
  const body = source.slice(open + 1, end)
  const vars = {}
  for (const line of body.split('\n')) {
    const m = /^\s*(--[\w-]+)\s*:\s*(.+?);\s*$/.exec(line)
    if (m) vars[m[1]] = m[2].trim()
  }
  return vars
}

/** #rgb / #rrggbb / rgba() / rgb() → [r,g,b,a] */
function toRgba(value) {
  const v = value.trim()
  if (v.startsWith('#')) {
    let hex = v.slice(1)
    if (hex.length === 3 || hex.length === 4) hex = [...hex].map((c) => c + c).join('')
    const int = Number.parseInt(hex.slice(0, 6), 16)
    return [(int >> 16) & 255, (int >> 8) & 255, int & 255, 1]
  }
  const m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?\s*\)$/.exec(v)
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])]
  return null
}

/** alpha 合成：前景覆盖在不透明度为 1 的底色上 */
function composite(fg, bg) {
  const a = fg[3]
  return [fg[0] * a + bg[0] * (1 - a), fg[1] * a + bg[1] * (1 - a), fg[2] * a + bg[2] * (1 - a), 1]
}

function luminance([r, g, b]) {
  const lin = (c) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

function contrast(fgRaw, bgRaw, vars, depth = 0) {
  const fg = resolve(fgRaw, vars, depth)
  const bg = resolve(bgRaw, vars, depth)
  if (!fg || !bg) throw new Error(`无法解析颜色：${fgRaw} / ${bgRaw}`)
  const bgSolid = [bg[0], bg[1], bg[2], 1]
  const fgSolid = composite(fg, bgSolid)
  const [hi, lo] = [luminance(fgSolid), luminance(bgSolid)].sort((a, b) => b - a)
  return (hi + 0.05) / (lo + 0.05)
}

/** 支持 var(--x) 单层/多层引用 */
function resolve(value, vars, depth = 0) {
  if (depth > 8) return null
  const varOnly = /^var\((--[\w-]+)\)$/.exec(value)
  if (varOnly) {
    const next = vars[varOnly[1]]
    return next ? resolve(next, vars, depth + 1) : null
  }
  return toRgba(value)
}

// ---- 需要校验的配对：[名称, 前景, 背景, 最低要求, 用途说明] ----
const PAIRS = [
  ['正文', 'var(--text)', 'var(--bg)', 4.5, '正文'],
  ['正文/面板', 'var(--text)', 'var(--surface-panel)', 4.5, '正文'],
  ['正文/侧栏', 'var(--text)', 'var(--surface-sidebar)', 4.5, '正文'],
  ['正文/浮起', 'var(--text)', 'var(--surface-raised)', 4.5, '正文'],
  ['正文/内嵌', 'var(--text)', 'var(--surface-inset)', 4.5, '正文'],
  ['次要文字', 'var(--text-muted)', 'var(--bg)', 4.5, '次要正文'],
  ['次要文字/面板', 'var(--text-muted)', 'var(--surface-panel)', 4.5, '次要正文'],
  ['次要文字/浮起', 'var(--text-muted)', 'var(--surface-raised)', 4.5, '次要正文'],
  ['弱化文字', 'var(--text-dim)', 'var(--bg)', 3, '占位/时间戳（大字或非关键）'],
  ['强调按钮文字', 'var(--text-on-accent)', 'var(--accent)', 4.5, '主按钮'],
  ['强调色文字', 'var(--accent)', 'var(--bg)', 4.5, '强调链接/数值'],
  ['强调色文字/面板', 'var(--accent)', 'var(--surface-panel)', 4.5, '强调链接/数值'],
  ['警告', 'var(--warn)', 'var(--bg)', 4.5, '警告文字'],
  ['危险', 'var(--danger)', 'var(--bg)', 4.5, '错误/危险文字'],
  ['成功', 'var(--ok)', 'var(--bg)', 4.5, '成功状态'],
  ['信息', 'var(--info)', 'var(--bg)', 4.5, '信息状态'],
  ['第二强调', 'var(--accent-alt)', 'var(--bg)', 4.5, 'sub-agent 节点图标'],
  ['危险块图形', 'var(--on-danger)', 'var(--danger)', 3, '红底上的停止图标'],
  ['静默状态点', 'var(--dot-idle)', 'var(--surface-sidebar)', 1.5, '待办/空闲状态点（装饰性）'],
  ['强线', 'var(--line-strong)', 'var(--surface-panel)', 1.2, '分割线（非文字，仅需可见）']
]

const themes = [
  ['深色', parseBlock(css, ':root {'), ':root'],
  ['浅色', parseBlock(css, ":root[data-theme='light']"), ":root[data-theme='light']"]
]

let failed = 0
for (const [label, vars, selector] of themes) {
  console.log(`\n=== ${label}主题（${selector}）===`)
  for (const [name, fg, bg, min, usage] of PAIRS) {
    const ratio = contrast(fg, bg, vars)
    const pass = ratio >= min
    if (!pass) failed += 1
    const mark = pass ? 'PASS' : 'FAIL'
    console.log(
      `${mark}  ${name.padEnd(12, '　')} ${ratio.toFixed(2).padStart(6)}:1  (>= ${min})  ${usage}`
    )
  }
}

console.log(`\n${failed === 0 ? '全部通过' : `${failed} 项未达标`}`)
process.exit(failed === 0 ? 0 : 1)
