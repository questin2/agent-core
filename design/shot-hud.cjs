// 组件验收截图：用真实 Electron 引擎渲染 design/hud-check.html 并落 PNG。
// 与 make-icon.cjs 同一套路（离屏 paint 事件取像素，保留最后一帧），
// 用来在无法打开 UI 预览时也能肉眼核对渲染结果。
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const target = path.resolve(__dirname, 'hud-check.html')
const out = path.resolve(__dirname, 'hud-check.png')

app.disableHardwareAcceleration()

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1180,
    height: 900,
    show: false,
    webPreferences: { offscreen: true }
  })

  await win.loadFile(target)
  // 等字体与首帧动画稳定；弹簧/描边展开都在 1.2s 内收敛
  await new Promise((r) => setTimeout(r, 1400))

  const png = await new Promise((resolve, reject) => {
    let latest = null
    let settled = false
    const finish = () => {
      if (settled) return
      settled = true
      if (latest) resolve(latest)
      else reject(new Error('未拿到任何 paint 帧'))
    }
    win.webContents.on('paint', (_event, _dirty, image) => {
      latest = image.toPNG()
    })
    // 保留最后一次 paint：SVG 与渐变需要多帧才合成完整
    win.webContents.invalidate()
    setTimeout(() => {
      win.webContents.invalidate()
      setTimeout(finish, 500)
    }, 250)
  })

  fs.writeFileSync(out, png)
  console.log(`已写出 ${path.relative(process.cwd(), out)} · ${(png.length / 1024).toFixed(1)} kB`)
  app.quit()
})
