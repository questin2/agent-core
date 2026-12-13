import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  main: {
    // 便携版不携带 node_modules：把运行期依赖一起打进 Main bundle。
    plugins: [
      externalizeDepsPlugin({
        exclude: ['vscode-jsonrpc', '@agent-demo/protocol']
      })
    ],
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'electron/main.ts')
        }
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'electron/preload.ts')
        }
      }
    }
  },
  renderer: {
    root: resolve(__dirname, 'src'),
    build: {
      // electron-vite 默认不压缩渲染层产物，导致 index.js 20k 行、
      // CSS 按源码原样输出。便携版会把它整包塞进 asar，压一下值得。
      minify: 'esbuild',
      rollupOptions: {
        input: resolve(__dirname, 'src/index.html')
      }
    },
    plugins: [react()]
  }
})
