// 原语层实机校验：用真实 Electron 引擎确认纯 CSS 能力真的生效。
// 覆盖：滚动时间轴是否驱动了 --sf-top/--sf-bottom、mask 是否生成、--hairline 是否按 DPR 取 0.5px。
// 退出码非 0 表示有断言失败，可直接用于 CI。
const { app, BrowserWindow } = require('electron')
const path = require('node:path')

app.disableHardwareAcceleration()

function fail(msg) {
  console.error(`FAIL  ${msg}`)
  process.exitCode = 1
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 900,
    height: 700,
    show: false,
    webPreferences: { offscreen: true }
  })

  await win.loadFile(path.resolve(__dirname, 'scroll-fade-check.html'))
  // 首帧布局后滚动范围才确定，时间轴才从 pending 变 running
  await new Promise((r) => setTimeout(r, 600))

  const r = await win.webContents.executeJavaScript(`
    (() => {
      const box = document.getElementById('box');
      const cs = getComputedStyle(box);
      const mask = cs.maskImage || cs.webkitMaskImage || 'none';
      return {
        sfTop: cs.getPropertyValue('--sf-top').trim(),
        sfBottom: cs.getPropertyValue('--sf-bottom').trim(),
        maskHasGradient: mask.includes('linear-gradient'),
        maskStops: (mask.match(/rgba?\\(/g) || []).length,
        hairline: getComputedStyle(document.getElementById('hairline')).borderBottomWidth,
        dpr: window.devicePixelRatio,
        chrome: (navigator.userAgent.match(/Chrome\\/[\\d.]+/) || ['n/a'])[0],
        animations: box.getAnimations().map((a) => ({
          name: a.animationName,
          timeline: a.timeline ? a.timeline.constructor.name : 'none'
        }))
      };
    })()
  `)

  console.log(`引擎：${r.chrome} · DPR ${r.dpr}`)
  console.log(`--sf-top = ${r.sfTop} / --sf-bottom = ${r.sfBottom}`)
  console.log(`mask 渐变停靠点 ${r.maskStops} 个`)
  console.log(`--hairline 实际 = ${r.hairline}`)
  console.log(`动画：${r.animations.map((a) => `${a.name}<${a.timeline}>`).join(', ')}`)

  if (r.sfTop !== '28px') fail(`滚动到中间时 --sf-top 应为 28px，实际 ${r.sfTop}`)
  if (r.sfBottom !== '28px') fail(`滚动到中间时 --sf-bottom 应为 28px，实际 ${r.sfBottom}`)
  if (!r.maskHasGradient) fail('mask-image 未生成渐变')
  if (r.maskStops < 8) fail(`mask 停靠点不足 8 个，实际 ${r.maskStops}`)
  if (r.animations.length !== 2) fail(`应有 2 条动画，实际 ${r.animations.length}`)
  if (r.animations.some((a) => a.timeline !== 'ScrollTimeline')) fail('存在非 ScrollTimeline 的动画')
  const expectHair = r.dpr >= 1.5 ? '0.5px' : '1px'
  if (r.hairline !== expectHair) fail(`--hairline 应为 ${expectHair}，实际 ${r.hairline}`)

  // ---- HUD 原语 ----
  // 伪元素不会出现在 DOM 里，只能通过 getComputedStyle(el, '::before') 读，
  // 所以这里动态造节点再断言，不依赖预览页里是否恰好有实例。
  const hud = await win.webContents.executeJavaScript(`
    (() => {
      const host = document.createElement('div');
      host.id = 'hud-probe';
      host.style.cssText = 'position:absolute;left:0;top:0;width:320px;height:200px';
      document.body.appendChild(host);

      const countLayers = (value) => {
        if (!value || value === 'none') return 0;
        // 不能用正则切逗号：computed 值里 gradient 的实参也带逗号。
        // 用括号深度扫一遍，只在顶层逗号处分层。
        let depth = 0;
        let layers = 1;
        for (const ch of value) {
          if (ch === '(') depth += 1;
          else if (ch === ')') depth -= 1;
          else if (ch === ',' && depth === 0) layers += 1;
        }
        return layers;
      };

      const frame = document.createElement('div');
      frame.className = 'hud-frame';
      frame.style.cssText = 'width:320px;height:200px';
      host.appendChild(frame);

      const cross = document.createElement('div');
      cross.className = 'hud-cross';
      cross.style.cssText = 'width:320px;height:200px';
      host.appendChild(cross);

      const glitch = document.createElement('span');
      glitch.className = 'glitch-mark';
      glitch.setAttribute('data-text', 'AGENT · CORE');
      glitch.textContent = 'AGENT · CORE';
      host.appendChild(glitch);

      const fBefore = getComputedStyle(frame, '::before');
      const fAfter = getComputedStyle(frame, '::after');
      const cBefore = getComputedStyle(cross, '::before');
      const gBefore = getComputedStyle(glitch, '::before');

      return {
        frameBorder: fBefore.borderTopWidth,
        frameBorderColor: fBefore.borderTopColor,
        frameLayers: countLayers(fBefore.backgroundImage),
        frameInset: fBefore.inset || fBefore.top,
        sweepName: fAfter.animationName,
        sweepLayers: countLayers(fAfter.backgroundImage),
        crossLayers: countLayers(cBefore.backgroundImage),
        crossZ: cBefore.zIndex,
        crossPos: cBefore.position,
        glitchClip: gBefore.clipPath || 'none',
        glitchState: gBefore.animationPlayState
      };
    })()
  `)

  console.log(`\nHUD 框：边框 ${hud.frameBorder} ${hud.frameBorderColor} · 背景 ${hud.frameLayers} 层 · inset ${hud.frameInset}`)
  console.log(`HUD 扫掠：${hud.sweepName} · 渐变 ${hud.sweepLayers} 层`)
  console.log(`空态准星：${hud.crossLayers} 层 · z-index ${hud.crossZ} · position ${hud.crossPos}`)
  console.log(`标题闪动：clip-path ${hud.glitchClip === 'none' ? '缺失' : '存在'} · 静息 ${hud.glitchState}`)

  if (hud.frameBorder !== expectHair) fail(`HUD 内框线宽应为 ${expectHair}，实际 ${hud.frameBorder}`)
  if (hud.frameLayers !== 3) fail(`HUD 内框应有 3 层背景（左右刻度 + 扫描线），实际 ${hud.frameLayers}`)
  if (hud.sweepName !== 'hud-sweep') fail(`扫掠动画名应为 hud-sweep，实际 ${hud.sweepName}`)
  if (hud.sweepLayers !== 1) fail(`扫掠应为 1 层渐变，实际 ${hud.sweepLayers}`)
  if (hud.crossLayers !== 11) fail(`准星应有 11 层（3 导轨 + 1 辉光 + 8 括角），实际 ${hud.crossLayers}`)
  if (hud.crossZ !== '-1') fail(`准星伪元素应为 z-index -1（压在文字下），实际 ${hud.crossZ}`)
  if (hud.crossPos !== 'absolute') fail(`准星伪元素应为 absolute，实际 ${hud.crossPos}`)
  if (hud.glitchClip === 'none') fail('标题闪动缺少 clip-path 切片')
  if (hud.glitchState !== 'paused') fail(`标题闪动静息时应为 paused，实际 ${hud.glitchState}`)

  console.log(process.exitCode ? '\n原语校验未通过' : '\n原语校验全部通过')
  app.quit()
})
