// 生成应用图标：用 Electron 离屏渲染 256×256 品牌图标，输出 PNG + ICO。
// 好处是抗锯齿与字体由真实引擎完成，不必手写像素。
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const OUT_DIR = path.resolve(__dirname, '..', 'apps', 'desktop', 'build')
const SIZE = 256

const HTML = `<!doctype html>
<html><head><meta charset="utf-8" /><style>
  html, body { margin: 0; width: ${SIZE}px; height: ${SIZE}px; background: transparent; }
  .tile {
    width: ${SIZE}px; height: ${SIZE}px;
    display: grid; place-items: center;
    background: radial-gradient(120% 120% at 22% 12%, #1a2024 0%, #0d1113 52%, #090b0c 100%);
    border-radius: 56px;
    box-shadow: inset 0 0 0 2px rgba(198, 255, 61, 0.16);
  }
  svg { display: block; }
</style></head>
<body>
  <div class="tile">
    <svg width="176" height="176" viewBox="0 0 176 176" fill="none">
      <path d="M34 46 L86 88 L34 130" stroke="#C6FF3D" stroke-width="17"
            stroke-linecap="round" stroke-linejoin="round" />
      <rect x="104" y="112" width="38" height="17" rx="8.5" fill="#C6FF3D" />
    </svg>
  </div>
</body></html>`

/** 把单张 256 PNG 封进 ICO 容器（Vista 起支持 PNG 载荷） */
function pngToIco(png) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0) // reserved
  header.writeUInt16LE(1, 2) // type = icon
  header.writeUInt16LE(1, 4) // count

  const entry = Buffer.alloc(16)
  entry.writeUInt8(0, 0) // width 0 = 256
  entry.writeUInt8(0, 1) // height 0 = 256
  entry.writeUInt8(0, 2) // palette
  entry.writeUInt8(0, 3) // reserved
  entry.writeUInt16LE(1, 4) // color planes
  entry.writeUInt16LE(32, 6) // bits per pixel
  entry.writeUInt32LE(png.length, 8)
  entry.writeUInt32LE(6 + 16, 12) // offset

  return Buffer.concat([header, entry, png])
}

app.disableHardwareAcceleration()

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: SIZE,
    height: SIZE,
    show: false,
    transparent: true,
    frame: false,
    backgroundColor: '#00000000',
    webPreferences: { offscreen: true }
  })

  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(HTML)}`)

  // 离屏渲染会持续发 paint：只抓第一帧会拿到 SVG 尚未合成进去的画面，
  // 因此保留最后一次绘制结果，等稳定后再取。
  const png = await new Promise((resolve, reject) => {
    let last = null
    let settled = false
    const finish = () => {
      if (settled) {
        return
      }
      settled = true
      if (last && last.getSize().width > 0) {
        resolve(last.toPNG())
      } else {
        reject(new Error('离屏渲染未产生有效像素'))
      }
    }

    win.webContents.on('paint', (_event, _dirty, image) => {
      last = image
    })

    setTimeout(() => {
      win.webContents.invalidate()
      setTimeout(finish, 260)
    }, 1100)

    setTimeout(() => {
      if (!settled) {
        settled = true
        reject(new Error('离屏渲染超时'))
      }
    }, 9000)
  })

  fs.mkdirSync(OUT_DIR, { recursive: true })
  fs.writeFileSync(path.join(OUT_DIR, 'icon.png'), png)
  fs.writeFileSync(path.join(OUT_DIR, 'icon.ico'), pngToIco(png))

  console.log(`icon.png ${png.length} 字节`)
  console.log(`icon.ico ${pngToIco(png).length} 字节`)
  app.quit()
})
