/**
 * check-font-tokens.mjs · 字号令牌守卫
 *
 * 为什么需要：字号收口这件事已经漏过一次——`font-size:` 全部换成令牌后，
 * 90 处 `font:` 简写里仍写着 9.5 / 10 / 10.5px，最小字号实际比令牌下限
 * 还低一档。人眼看不出来，只有脚本能看出来。
 *
 * 规则：`apps/desktop/src/styles` 下除 tokens.css（令牌定义处）之外，
 * 不允许出现 px 字号——无论写成 `font-size: 12px` 还是
 * `font: 500 12px/1.6 var(--font-sans)`。
 *
 * 运行：node design/check-font-tokens.mjs
 * 退出码：0 = 干净；1 = 有硬编码字号（可用于 CI 门禁）。
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const DIR = 'apps/desktop/src/styles'
const EXEMPT = new Set(['tokens.css'])

/** font-size: 12px / font: 500 12px/1.6 / font: 12.5px */
const PATTERNS = [
  /\bfont-size:\s*\d+(?:\.\d+)?px\b/g,
  /\bfont:\s*(?:\d{3}\s+)?\d+(?:\.\d+)?px\b/g
]

const hits = []

for (const file of readdirSync(DIR).filter((name) => name.endsWith('.css'))) {
  if (EXEMPT.has(file)) continue
  const lines = readFileSync(join(DIR, file), 'utf8').split('\n')
  lines.forEach((line, index) => {
    for (const pattern of PATTERNS) {
      pattern.lastIndex = 0
      if (pattern.test(line)) {
        hits.push(`${file}:${index + 1}  ${line.trim()}`)
        break
      }
    }
  })
}

if (hits.length === 0) {
  console.log('字号令牌检查通过：tokens.css 之外没有硬编码 px 字号。')
  process.exit(0)
}

console.error(`发现 ${hits.length} 处硬编码字号（应改用 var(--fs-*)）：`)
for (const hit of hits) console.error('  ' + hit)
process.exit(1)
