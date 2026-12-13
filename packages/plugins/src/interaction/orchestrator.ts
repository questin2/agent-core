import type {
  AgentError,
  JsonObject,
  JsonValue,
  PluginAdaptedArgument,
  PluginCapabilityDescriptor,
  PluginDescriptor,
  PluginInvocationMatch,
  PluginInvocationRequest,
  PluginInvocationResult,
  PluginPlanStep,
  PluginPlanStepResult
} from '@agent-demo/protocol'
import type { PluginHost } from '../runtime/host'
import { ParameterAdapter } from './params'
import type { IntentResolver } from './nlu'

export interface OrchestratorDeps {
  host: PluginHost
  resolver: IntentResolver
  adapter?: ParameterAdapter
  max_steps?: number
  logger?: (level: 'debug' | 'info' | 'warn' | 'error', message: string, data?: unknown) => void
}

const SEGMENT_SPLIT = /(?:然后|接着|之后|并且|同时|；|;|\n|->|→)/g

interface PlannedStep {
  step: PluginPlanStep
  capability: PluginCapabilityDescriptor
  independent: boolean
}

/**
 * 跨插件智能编排（Claude 交互层落地）。
 *
 * 流程：自然语言 → 意图与能力匹配（可替换为 Claude 语义解析）→ 参数自动适配 →
 * 生成带依赖的有序计划 → 按依赖执行。无数据依赖的步骤并行执行，
 * 有 `input` 参数的步骤串接上一步输出。
 */
export class PluginOrchestrator {
  private readonly host: PluginHost
  private readonly resolver: IntentResolver
  private readonly adapter: ParameterAdapter
  private readonly maxSteps: number
  private readonly log: OrchestratorDeps['logger']

  constructor(deps: OrchestratorDeps) {
    this.host = deps.host
    this.resolver = deps.resolver
    this.adapter = deps.adapter ?? new ParameterAdapter()
    this.maxSteps = deps.max_steps ?? 6
    this.log = deps.logger
  }

  /** 单能力调用：`execute=false` 时只返回计划与适配结果。 */
  async invoke(request: PluginInvocationRequest): Promise<PluginInvocationResult> {
    const startedAt = Date.now()
    const capabilities = this.capabilitiesFor(request.plugin_id)
    const resolution = await this.resolver.resolve(request.text, capabilities)
    const match = pickMatch(resolution.matches, request.plugin_id)

    if (!match) {
      return {
        request_id: createRequestId(),
        intent: request.text,
        confidence: 0,
        matched: [],
        adapted_arguments: [],
        plan: [],
        executed_steps: [],
        error: errorOf('NO_MATCH', '没有插件能力与请求匹配', null),
        duration_ms: Date.now() - startedAt
      }
    }

    const capability = capabilities.find((item) => item.capability_id === match.capability_id)
    if (!capability) {
      return {
        request_id: createRequestId(),
        intent: resolution.intent,
        confidence: match.confidence,
        matched: resolution.matches,
        adapted_arguments: [],
        plan: [],
        executed_steps: [],
        error: errorOf('CAPABILITY_MISSING', `能力 ${match.capability_id} 不可用`, null),
        duration_ms: Date.now() - startedAt
      }
    }

    const adapted = this.adapter.adapt(request.text, capability, request.parameters)
    if (adapted.missing.length > 0) {
      return {
        request_id: createRequestId(),
        intent: resolution.intent,
        confidence: match.confidence,
        matched: resolution.matches,
        adapted_arguments: adapted.adapted,
        plan: [],
        executed_steps: [],
        error: errorOf('MISSING_ARGUMENTS', `缺少必填参数：${adapted.missing.join(', ')}`, {
          missing: adapted.missing
        }),
        duration_ms: Date.now() - startedAt
      }
    }

    const step: PluginPlanStep = {
      step_id: 'step-1',
      plugin_id: match.plugin_id,
      capability_id: match.capability_id,
      arguments: adapted.arguments,
      depends_on: [],
      rationale: `匹配 ${capability.name}（置信度 ${match.confidence}）`
    }

    const executed = request.execute
      ? [await this.executeStep(step, capability, null)]
      : []

    return {
      request_id: createRequestId(),
      intent: resolution.intent,
      confidence: match.confidence,
      matched: resolution.matches,
      adapted_arguments: adapted.adapted,
      plan: [step],
      executed_steps: executed,
      error: executed[0]?.error ?? null,
      duration_ms: Date.now() - startedAt
    }
  }

  /**
   * 多能力编排：按连接词拆解目标，逐段匹配能力并生成依赖计划。
   * `parallel` 为 true 时，无数据依赖的步骤并行执行。
   */
  async orchestrate(
    text: string,
    execute: boolean,
    maxSteps?: number,
    parallel = false
  ): Promise<PluginInvocationResult> {
    const startedAt = Date.now()
    const capabilities = this.capabilitiesFor(null)
    const segments = splitSegments(text).slice(0, Math.max(1, maxSteps ?? this.maxSteps))
    const planned: PlannedStep[] = []
    const matched: PluginInvocationMatch[] = []
    const adapted: PluginAdaptedArgument[] = []
    const used = new Set<string>()

    for (const [index, segment] of segments.entries()) {
      const resolution = await this.resolver.resolve(segment, capabilities)
      const match = pickMatch(resolution.matches, null)
      if (!match || used.has(match.capability_id)) {
        continue
      }
      used.add(match.capability_id)
      matched.push(...resolution.matches)

      const capability = capabilities.find((item) => item.capability_id === match.capability_id)
      if (!capability) {
        continue
      }
      const adaptedArgs = this.adapter.adapt(segment, capability)
      adapted.push(...adaptedArgs.adapted)
      if (adaptedArgs.missing.length > 0) {
        continue
      }

      const independent = !capability.parameters.some((parameter) => parameter.name === 'input')
      const previous = planned[planned.length - 1]
      planned.push({
        capability,
        independent,
        step: {
          step_id: `step-${index + 1}`,
          plugin_id: match.plugin_id,
          capability_id: match.capability_id,
          arguments: adaptedArgs.arguments,
          depends_on:
            independent || !previous ? [] : [previous.step.step_id],
          rationale: `匹配 ${capability.name}（置信度 ${match.confidence}）`
        }
      })
    }

    const plan = planned.map((item) => item.step)
    const executed = execute ? await this.executePlan(planned, parallel) : []
    const firstError = executed.find((step) => step.error)?.error ?? null

    this.log?.('info', 'plugin orchestration planned', {
      segments: segments.length,
      steps: plan.length,
      parallel
    })

    return {
      request_id: createRequestId(),
      intent: text,
      confidence:
        matched.length === 0
          ? 0
          : Math.round((matched.reduce((sum, item) => sum + item.confidence, 0) / matched.length) * 100) /
            100,
      matched: dedupeMatches(matched),
      adapted_arguments: adapted,
      plan,
      executed_steps: executed,
      error:
        firstError ??
        (planned.length === 0 ? errorOf('NO_MATCH', '没有插件能力与请求匹配', null) : null),
      duration_ms: Date.now() - startedAt
    }
  }

  private capabilitiesFor(pluginId: string | null): PluginCapabilityDescriptor[] {
    return this.host
      .listCapabilities(pluginId)
      .filter((capability) => {
        if (!pluginId) {
          return true
        }
        return capability.plugin_id === pluginId
      })
  }

  private async executePlan(planned: PlannedStep[], parallel: boolean): Promise<PluginPlanStepResult[]> {
    if (!parallel) {
      const results: PluginPlanStepResult[] = []
      let previousOutput: JsonValue | null = null
      for (const item of planned) {
        const result = await this.executeStep(item.step, item.capability, previousOutput)
        results.push(result)
        if (result.status === 'failed') {
          break
        }
        previousOutput = result.output
      }
      return results
    }

    // 无数据依赖的步骤并发执行；有 `input` 参数的步骤串行等待上一步输出。
    const results = new Map<string, PluginPlanStepResult>()
    const chained = planned.filter((item) => !item.independent)
    const independent = planned.filter((item) => item.independent)

    const independentResults = await Promise.all(
      independent.map((item) => this.executeStep(item.step, item.capability, null))
    )
    independent.forEach((item, index) => {
      const result = independentResults[index]
      if (result) {
        results.set(item.step.step_id, result)
      }
    })

    let previousOutput: JsonValue | null =
      independentResults.find((result) => result.status === 'completed')?.output ?? null
    for (const item of chained) {
      const result = await this.executeStep(item.step, item.capability, previousOutput)
      results.set(item.step.step_id, result)
      previousOutput = result.output
    }

    return planned
      .map((item) => results.get(item.step.step_id))
      .filter((result): result is PluginPlanStepResult => !!result)
  }

  private async executeStep(
    step: PluginPlanStep,
    capability: PluginCapabilityDescriptor,
    previousOutput: JsonValue | null
  ): Promise<PluginPlanStepResult> {
    const startedAt = Date.now()
    const args: JsonObject =
      previousOutput !== null && capability.parameters.some((parameter) => parameter.name === 'input')
        ? { ...step.arguments, input: previousOutput }
        : step.arguments

    try {
      const output = await this.host.invokeCapability(step.plugin_id, step.capability_id, args)
      return {
        step_id: step.step_id,
        plugin_id: step.plugin_id,
        capability_id: step.capability_id,
        arguments: args,
        status: 'completed',
        output,
        error: null,
        duration_ms: Date.now() - startedAt
      }
    } catch (error) {
      return {
        step_id: step.step_id,
        plugin_id: step.plugin_id,
        capability_id: step.capability_id,
        arguments: args,
        status: 'failed',
        output: null,
        error: errorOf(
          'PLUGIN_INVOCATION_FAILED',
          error instanceof Error ? error.message : String(error),
          null
        ),
        duration_ms: Date.now() - startedAt
      }
    }
  }
}

function pickMatch(
  matches: PluginInvocationMatch[],
  pluginId: string | null
): PluginInvocationMatch | null {
  if (matches.length === 0) {
    return null
  }
  if (!pluginId) {
    return matches[0] ?? null
  }
  return matches.find((match) => match.plugin_id === pluginId) ?? matches[0] ?? null
}

function splitSegments(text: string): string[] {
  return text
    .split(SEGMENT_SPLIT)
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0)
}

function dedupeMatches(matches: PluginInvocationMatch[]): PluginInvocationMatch[] {
  const seen = new Map<string, PluginInvocationMatch>()
  for (const match of matches) {
    const existing = seen.get(match.capability_id)
    if (!existing || existing.confidence < match.confidence) {
      seen.set(match.capability_id, match)
    }
  }
  return [...seen.values()].sort((left, right) => right.confidence - left.confidence)
}

function errorOf(code: string, message: string, detail: JsonValue | null): AgentError {
  return {
    code,
    message,
    retryable: false,
    source: 'tool',
    detail: detail ?? undefined
  }
}

function createRequestId(): string {
  return `pinv_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
}

export type { PluginDescriptor }
