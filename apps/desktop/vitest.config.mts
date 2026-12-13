import { defineConfig } from 'vitest/config'

// 渲染层只测与 DOM 无关的纯函数（折叠、骨架行模型等），
// 因此使用 node 环境，避免引入 jsdom / testing-library 依赖。
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts']
  }
})
