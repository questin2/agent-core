import { defineConfig } from 'tsup'

/**
 * 单文件打包配置（用于 Electron 便携版）：
 * 把工作区依赖 @agent-demo/protocol、@agent-demo/plugins 一并内联，
 * 产物只依赖 Node 内置模块，避免在用户机器上还原 pnpm 符号链接。
 */
export default defineConfig({
  entry: ['src/index.ts'],
  // CJS：vscode-jsonrpc 是 CJS 包，打成 CJS 可以保留原生 require，
  // 避免 ESM 产物里出现“Dynamic require of util is not supported”。
  format: ['cjs'],
  platform: 'node',
  target: 'node22',
  outDir: 'dist-pack',
  clean: true,
  sourcemap: false,
  shims: true,
  noExternal: [
    '@agent-demo/protocol',
    '@agent-demo/plugins',
    'zod',
    'vscode-jsonrpc'
  ]
})
