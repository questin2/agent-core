import { spawn } from 'node:child_process'
import type {
  PluginCodegenKind,
  PluginCodegenParams,
  PluginCodegenProvider,
  PluginCodegenResult,
  PluginCodegenValidation
} from '@agent-demo/protocol'

export interface CodegenProvider {
  readonly id: PluginCodegenProvider
  readonly available: boolean
  generate(request: PluginCodegenParams): Promise<PluginCodegenResult>
}

export interface CodegenOptions {
  /** `auto`：存在 codex CLI 时使用，否则回退 mock。 */
  mode?: 'auto' | 'mock' | 'codex'
  cli?: string
  timeout_ms?: number
  env?: NodeJS.ProcessEnv
}

/**
 * Mock 代码生成器：按确定模板合成合法的 dsh 插件模块。
 *
 * 模板输出同时是增强插件的推荐写法（能力声明 + apply + effect 清理），
 * 可直接被运行时注入器挂载。
 */
export class MockCodegenProvider implements CodegenProvider {
  readonly id = 'mock' as const
  readonly available = true

  async generate(request: PluginCodegenParams): Promise<PluginCodegenResult> {
    const name = deriveName(request.prompt, request.kind)
    const inject = normalizeInject(request.inject)
    const code = buildTemplate(request.kind, name, request.prompt, inject)
    return {
      code,
      kind: request.kind,
      generated_by: 'mock',
      summary: `已按 ${request.kind} 模板生成插件 ${name}`,
      validation: validateModuleCode(code)
    }
  }
}

/** Codex CLI 适配器：调用 `codex exec` 生成代码，失败时回退 Mock。 */
export class CodexCliProvider implements CodegenProvider {
  readonly id = 'codex_cli' as const
  readonly available: boolean
  private readonly cli: string
  private readonly timeoutMs: number
  private readonly fallback = new MockCodegenProvider()

  constructor(options: CodegenOptions = {}) {
    this.cli = options.cli ?? options.env?.AGENT_PLUGINS_CODEX_CLI ?? 'codex'
    this.timeoutMs = options.timeout_ms ?? 60_000
    this.available = Boolean(options.env?.AGENT_PLUGINS_CODEX_CLI) || process.env.AGENT_PLUGINS_CODEX_CLI !== undefined
  }

  async generate(request: PluginCodegenParams): Promise<PluginCodegenResult> {
    const prompt = [
      'Generate a single ESM module implementing a DeepSeek Harness (dsh) / Cordis plugin.',
      'Rules: export `name` and `apply(ctx, config)`; use ctx.effect for cleanup;',
      'export an optional `capabilities` array of { name, summary, triggers, parameters, handler }.',
      `Kind: ${request.kind}.`,
      request.inject.length > 0 ? `Injected services: ${request.inject.join(', ')}.` : '',
      `Requirement: ${request.prompt}`,
      'Reply with the module source only, no explanation.'
    ]
      .filter(Boolean)
      .join('\n')

    try {
      const stdout = await runProcess(this.cli, ['exec', prompt], this.timeoutMs)
      const code = extractCode(stdout)
      if (!code) {
        throw new Error('codex CLI returned no code block')
      }
      const validation = validateModuleCode(code)
      if (!validation.syntax_ok) {
        throw new Error(`codex output failed validation: ${validation.issues.join('; ')}`)
      }
      return {
        code,
        kind: request.kind,
        generated_by: 'codex_cli',
        summary: `codex CLI 生成 ${request.kind} 插件`,
        validation
      }
    } catch (error) {
      const fallback = await this.fallback.generate(request)
      return {
        ...fallback,
        summary: `${fallback.summary}（codex CLI 不可用：${
          error instanceof Error ? error.message : String(error)
        }）`
      }
    }
  }
}

export function createCodegenProvider(options: CodegenOptions = {}): CodegenProvider {
  const mode = options.mode ?? (options.env?.AGENT_PLUGINS_CODEGEN as CodegenOptions['mode']) ?? 'auto'
  if (mode === 'mock') {
    return new MockCodegenProvider()
  }
  const cliConfigured = Boolean(
    options.cli ?? options.env?.AGENT_PLUGINS_CODEX_CLI ?? process.env.AGENT_PLUGINS_CODEX_CLI
  )
  if (mode === 'codex' || cliConfigured) {
    return new CodexCliProvider(options)
  }
  // auto 且未配置 CLI：直接用 Mock，避免每次生成都触发一次失败的进程拉起。
  return new MockCodegenProvider()
}

/** 静态校验生成的模块：不执行代码，只检查契约与明显风险。 */
export function validateModuleCode(code: string): PluginCodegenValidation {
  const issues: string[] = []
  const trimmed = code.trim()

  if (!trimmed.includes('export')) {
    issues.push('模块没有任何 export')
  }
  if (!/\bapply\s*[(:]/.test(trimmed) && !trimmed.includes('capabilities')) {
    issues.push('缺少 apply(ctx, config) 或 capabilities 声明')
  }
  if (countChar(trimmed, '{') !== countChar(trimmed, '}')) {
    issues.push('花括号不配对')
  }
  if (countChar(trimmed, '(') !== countChar(trimmed, ')')) {
    issues.push('圆括号不配对')
  }
  for (const forbidden of ['process.exit', 'child_process', 'require("fs")', "require('fs')"]) {
    if (trimmed.includes(forbidden)) {
      issues.push(`包含高风险调用：${forbidden}`)
    }
  }

  return { syntax_ok: issues.length === 0, issues }
}

function countChar(value: string, char: string): number {
  return value.split(char).length - 1
}

function deriveName(prompt: string, kind: PluginCodegenKind): string {
  const latin = prompt.match(/[a-zA-Z][a-zA-Z0-9_-]{2,}/g)
  const base = latin && latin.length > 0 ? latin[0]! : kind
  return `${base.toLowerCase().replace(/[^a-z0-9-]+/g, '-')}-plugin`
}

function normalizeInject(inject: string[]): string[] {
  return inject.filter((value) => value.trim().length > 0)
}

function buildTemplate(
  kind: PluginCodegenKind,
  name: string,
  prompt: string,
  inject: string[]
): string {
  const injectLiteral = inject.length > 0 ? `export const inject = ${JSON.stringify(inject)}\n` : ''

  if (kind === 'capability') {
    return `/** Generated by agent-demo plugin codegen. */
export const name = ${JSON.stringify(name)}
${injectLiteral}
export const capabilities = [
  {
    name: 'run',
    summary: ${JSON.stringify(prompt.slice(0, 120))},
    triggers: [${JSON.stringify(name)}, 'run'],
    parameters: [{ name: 'input', type: 'string', required: false, description: '调用输入' }],
    handler(input) {
      return { ok: true, input: input.input ?? null, plugin: name }
    }
  }
]

export function apply(ctx) {
  ctx.effect(() => {
    ctx.logger?.('${name}')?.info?.('plugin ready')
    return () => ctx.logger?.('${name}')?.info?.('plugin disposed')
  })
}
`
  }

  if (kind === 'hook') {
    return `/** Generated by agent-demo plugin codegen. */
export const name = ${JSON.stringify(name)}
${injectLiteral}
export function apply(ctx) {
  ctx.effect(() => {
    const dispose = ctx.on('plugin/bench', (payload) => {
      ctx.logger?.('${name}')?.debug?.('observed plugin/bench', payload)
    })
    return () => dispose()
  })
}
`
  }

  return `/** Generated by agent-demo plugin codegen. */
export const name = ${JSON.stringify(name)}
${injectLiteral}
export function apply(ctx, config) {
  ctx.effect(() => {
    ctx.logger?.('${name}')?.info?.('plugin loaded', config)
    return () => ctx.logger?.('${name}')?.info?.('plugin unloaded')
  })
}

export const capabilities = [
  {
    name: 'describe',
    summary: '返回插件自述',
    triggers: [${JSON.stringify(name)}],
    parameters: [],
    handler() {
      return { name, prompt: ${JSON.stringify(prompt.slice(0, 160))} }
    }
  }
]
`
}

function runProcess(command: string, args: string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      child.kill()
      reject(new Error(`codex CLI timed out after ${timeoutMs}ms`))
    }, timeoutMs)
    timer.unref?.()

    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8')
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8')
    })
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code === 0) {
        resolve(stdout)
      } else {
        reject(new Error(stderr.trim() || `codex CLI exited with ${code}`))
      }
    })
  })
}

function extractCode(output: string): string | null {
  const fenced = output.match(/```(?:js|javascript|ts|typescript)\n([\s\S]*?)```/)
  if (fenced && fenced[1]) {
    return fenced[1].trim()
  }
  if (/\bexport\b/.test(output)) {
    return output.trim()
  }
  return null
}
