/**
 * =====================================================================
 * spring-easing.mjs · 弹簧物理 → CSS linear() 缓动串生成器
 *
 * 算法来源：Caho1/open-claude-ui · code-examples/ClaudeMotionPresets.ts
 *           （MIT License, Copyright (c) 2026 Caho1）
 *           其中 calcDampedHarmonicOscillator() 的二阶阻尼振子解析解
 *           由本项目移植为独立脚本，未引入 framer-motion 依赖。
 *
 * 用途：原生 CSS 无法表达弹簧，但 CSS linear() 可以用任意多的采样点
 *       描述一条非线性进度曲线。把振子解在 [0, T] 上采样成 linear()
 *       即可让 transition/animation 获得真实的超调与回弹。
 *
 * 运行：node design/spring-easing.mjs        # 打印
 *       node design/spring-easing.mjs --css  # 输出可直接粘进 tokens.css 的块
 * =====================================================================
 */

/** 归一化位移 0 → 1；k 刚度、c 阻尼、m 质量、t 秒 */
function damped(k, c, m, t) {
  const w0 = Math.sqrt(k / m)
  const zeta = c / (2 * Math.sqrt(m * k))

  if (zeta < 1) {
    const wd = w0 * Math.sqrt(1 - zeta * zeta)
    return (
      1 -
      Math.exp(-zeta * w0 * t) *
        (Math.cos(wd * t) + (zeta / Math.sqrt(1 - zeta * zeta)) * Math.sin(wd * t))
    )
  }
  if (Math.abs(zeta - 1) < 1e-4) {
    return 1 - Math.exp(-w0 * t) * (1 + w0 * t)
  }
  const s1 = -w0 * (zeta - Math.sqrt(zeta * zeta - 1))
  const s2 = -w0 * (zeta + Math.sqrt(zeta * zeta - 1))
  return 1 - (s2 * Math.exp(s1 * t) - s1 * Math.exp(s2 * t)) / (s2 - s1)
}

/** 控制在 ±1% 带内即视为收敛，返回秒 */
function settleTime(k, c, m) {
  const dt = 0.001
  let last = 0
  for (let t = 0; t < 3; t += dt) {
    if (Math.abs(1 - damped(k, c, m, t)) > 0.01) last = t
  }
  return Math.min(2, last + 0.06)
}

/** 采样成 linear() 串；首尾强制 0 与 1，避免累积误差 */
function toLinear(k, c, m, samples = 22) {
  const T = settleTime(k, c, m)
  const pts = []
  for (let i = 0; i < samples; i++) {
    const t = (i / (samples - 1)) * T
    let v = i === 0 ? 0 : i === samples - 1 ? 1 : damped(k, c, m, t)
    pts.push(Number(v.toFixed(4)))
  }
  return { css: `linear(${pts.join(', ')})`, duration: Math.round(T * 1000), points: pts }
}

/**
 * 预设表。前四档的刚度/质量沿用 open-claude-ui 对 Claude.app 生产包的取证值，
 * 阻尼比统一改到临界阻尼（ζ≥1）：过冲回弹（ζ 0.57~0.8，8%~12% 超调）
 * 是「果冻感」的来源，落点要抖两下才停，读起来廉价且在大面积面板上尤其晃眼。
 * ζ=1 时曲线单调收敛——起步快、尾巴长，视觉上就是「贵」的那种减速。
 * 需要一点性格的地方靠时长与位移量区分，而不是靠回弹。
 */
const PRESETS = [
  { name: 'tick', k: 900, c: 60, m: 1.0, note: 'ζ=1 · 状态点/小图标出入场' },
  { name: 'enter', k: 320, c: 38, m: 1.0, note: 'ζ=1.06 · 消息上浮/卡片入场' },
  { name: 'pop', k: 450, c: 43, m: 1.0, note: 'ζ=1.01 · 气泡弹出/审批卡强调' },
  { name: 'panel', k: 1200, c: 80, m: 0.1, note: 'ζ=3.65 · 面板宽度（过阻尼，绝不越界）' },
  { name: 'dialog', k: 400, c: 44, m: 1.0, note: 'ζ=1.1 · 对话框居中' }
]

const out = []
let maxDur = 0
for (const p of PRESETS) {
  const { css, duration, points } = toLinear(p.k, p.c, p.m)
  const overshoot = ((Math.max(...points) - 1) * 100).toFixed(1)
  const zeta = (p.c / (2 * Math.sqrt(p.k * p.m))).toFixed(3)
  maxDur = Math.max(maxDur, duration)
  out.push({ ...p, css, duration, overshoot, zeta })
}

if (process.argv.includes('--css')) {
  console.log('  /* ---- 弹簧缓动（二阶阻尼振子采样，算法见 design/spring-easing.mjs）---- */')
  for (const o of out) {
    console.log(`  /* ζ=${o.zeta} 超调 ${o.overshoot}% ${o.duration}ms · ${o.note} */`)
    console.log(`  --ease-${o.name}: ${o.css};`)
  }
} else {
  console.log('预设'.padEnd(16), 'ζ'.padEnd(7), '超调'.padEnd(8), '时长')
  console.log('-'.repeat(58))
  for (const o of out) {
    console.log(
      o.name.padEnd(16),
      o.zeta.padEnd(7),
      `${o.overshoot}%`.padEnd(8),
      `${o.duration}ms`
    )
  }
  console.log('-'.repeat(58))
  console.log('最长收敛时长：', maxDur + 'ms')
  console.log()
  for (const o of out) {
    console.log(`${o.name} (${o.note})`)
    console.log(o.css)
    console.log()
  }
}
