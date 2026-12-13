import { isAbsolute, join } from 'node:path'
import type {
  ApprovalActor,
  ApprovalExemption,
  AutoApproveRule,
  MockEngineOptions,
  PermissionAction,
  PermissionAllowlist,
  PermissionConfig,
  PermissionPolicy,
  PermissionRisk,
  PermissionRule,
  PermissionRuleDecision
} from '@agent-demo/protocol'

export interface PermissionEvaluation {
  decision: PermissionRuleDecision
  reason: string
  matched_rule_id: string | null
  /** 命中豁免或自动审批规则时标记来源，供引擎写入审计记录。 */
  auto: 'exemption' | 'auto_approve' | null
  matched_exemption_id: string | null
}

const RISK_WEIGHT: Record<PermissionRisk, number> = {
  safe: 0,
  moderate: 1,
  dangerous: 2
}

const READONLY_ALLOWED: PermissionAction['action_type'][] = [
  'file_read',
  'model_call'
]

/**
 * 兼容旧版本落库的 PermissionConfig：补齐新增的规则数组并同步工作区。
 * 旧配置没有 auto_approve_rules / exemptions 字段，直接读取会得到 undefined。
 */
export function normalizePermissionConfig(
  config: PermissionConfig,
  workspaceRoot: string
): PermissionConfig {
  return {
    ...config,
    workspace_root: workspaceRoot,
    rules: config.rules ?? [],
    allowlist: config.allowlist ?? { commands: [], paths: [], hosts: [] },
    auto_approve_rules: config.auto_approve_rules ?? [],
    exemptions: config.exemptions ?? []
  }
}

/**
 * 权限门禁评估。
 *
 * 决策顺序：
 * 1. 任务级 readonly 策略直接拒绝写操作；
 * 2. enabled 的 deny 规则优先生效（豁免与自动审批都不能绕过显式拒绝）；
 * 3. 完全访问豁免：actor + action_type + path_patterns 命中后跳过审批；
 * 4. 自动审批规则：条件命中后自动通过（仍写审计记录）；
 * 5. 其余 allow/ask 规则按顺序命中；
 * 6. 未命中规则时按任务策略与 allowlist 决定；
 * 7. Mock 的 approval_mode 只能放宽 ask，不能绕过 deny。
 */
export function evaluatePermission(input: {
  config: PermissionConfig
  taskPolicy: PermissionPolicy
  action: PermissionAction
  approvalMode: MockEngineOptions['approval_mode']
  hasPriorApproval: boolean
  /** 动作发起方，默认 agent；用于命中角色豁免。 */
  actor?: ApprovalActor
}): PermissionEvaluation {
  const { config, taskPolicy, action, approvalMode, hasPriorApproval } = input
  const actor: ApprovalActor = input.actor ?? 'agent'

  if (taskPolicy === 'readonly' && !READONLY_ALLOWED.includes(action.action_type)) {
    return {
      decision: 'deny',
      reason: `任务策略 readonly 禁止 ${action.action_type}`,
      matched_rule_id: null,
      auto: null,
      matched_exemption_id: null
    }
  }

  const denyRule = (config.rules ?? []).find(
    (rule) => rule.enabled && rule.decision === 'deny' && matchesRule(rule, action)
  )
  if (denyRule) {
    return {
      decision: 'deny',
      reason: denyRule.description ?? `命中拒绝规则 ${denyRule.rule_id}`,
      matched_rule_id: denyRule.rule_id,
      auto: null,
      matched_exemption_id: null
    }
  }

  const exemption = (config.exemptions ?? []).find((item) =>
    matchesExemption(item, action, actor)
  )
  if (exemption) {
    return {
      decision: 'allow',
      reason:
        exemption.description ??
        `角色 ${exemption.actor} 在路径豁免 ${exemption.exemption_id} 下跳过审批`,
      matched_rule_id: null,
      auto: 'exemption',
      matched_exemption_id: exemption.exemption_id
    }
  }

  const autoRule = (config.auto_approve_rules ?? []).find((rule) =>
    matchesAutoApproveRule(rule, action)
  )
  if (autoRule) {
    return {
      decision: 'allow',
      reason:
        autoRule.description ?? `自动审批规则 ${autoRule.rule_id} 命中，无需人工确认`,
      matched_rule_id: autoRule.rule_id,
      auto: 'auto_approve',
      matched_exemption_id: null
    }
  }

  for (const rule of config.rules ?? []) {
    if (!rule.enabled || rule.decision === 'deny' || !matchesRule(rule, action)) {
      continue
    }
    return {
      decision: rule.decision,
      reason:
        rule.description ??
        `命中权限规则 ${rule.rule_id}（${rule.decision}）`,
      matched_rule_id: rule.rule_id,
      auto: null,
      matched_exemption_id: null
    }
  }

  const base = baseDecision(taskPolicy, action, config.allowlist)
  if (base.decision === 'deny') {
    return base
  }

  if (approvalMode === 'never_ask') {
    return {
      decision: 'allow',
      reason: 'Mock approval_mode=never_ask，自动放行',
      matched_rule_id: null,
      auto: null,
      matched_exemption_id: null
    }
  }

  if (
    base.decision === 'ask' &&
    approvalMode === 'ask_first_write' &&
    hasPriorApproval
  ) {
    return {
      decision: 'allow',
      reason: 'Mock approval_mode=ask_first_write，本任务已审批过一次',
      matched_rule_id: null,
      auto: null,
      matched_exemption_id: null
    }
  }

  return base
}

function baseDecision(
  taskPolicy: PermissionPolicy,
  action: PermissionAction,
  allowlist: PermissionAllowlist
): PermissionEvaluation {
  if (taskPolicy === 'auto_safe') {
    if (action.risk === 'safe' || matchesAllowlist(action, allowlist)) {
      return {
        decision: 'allow',
        reason: 'auto_safe 策略：安全操作或命中 allowlist',
        matched_rule_id: null,
        auto: null,
        matched_exemption_id: null
      }
    }
    return {
      decision: 'ask',
      reason: 'auto_safe 策略下该操作存在风险，需要审批',
      matched_rule_id: null,
      auto: null,
      matched_exemption_id: null
    }
  }

  if (taskPolicy === 'readonly') {
    return READONLY_ALLOWED.includes(action.action_type)
      ? {
          decision: 'allow',
          reason: 'readonly 策略允许只读操作',
          matched_rule_id: null,
          auto: null,
          matched_exemption_id: null
        }
      : {
          decision: 'deny',
          reason: 'readonly 策略禁止该操作',
          matched_rule_id: null,
          auto: null,
          matched_exemption_id: null
        }
  }

  return {
    decision: 'ask',
    reason: '任务策略 ask：工作区修改需要用户审批',
    matched_rule_id: null,
    auto: null,
    matched_exemption_id: null
  }
}

function matchesAutoApproveRule(
  rule: AutoApproveRule,
  action: PermissionAction
): boolean {
  if (!rule.enabled) {
    return false
  }
  if (rule.action_type !== '*' && rule.action_type !== action.action_type) {
    return false
  }
  if (
    rule.risk_max !== null &&
    RISK_WEIGHT[action.risk] > RISK_WEIGHT[rule.risk_max]
  ) {
    return false
  }
  return matchPattern(rule.pattern, action.target)
}

function matchesExemption(
  exemption: ApprovalExemption,
  action: PermissionAction,
  actor: ApprovalActor
): boolean {
  if (!exemption.enabled) {
    return false
  }
  if (exemption.actor !== '*' && exemption.actor !== actor) {
    return false
  }
  if (
    exemption.action_type !== '*' &&
    exemption.action_type !== action.action_type
  ) {
    return false
  }
  if (exemption.path_patterns.length === 0) {
    return true
  }

  // 相对路径同时按原值与拼接 cwd 后的绝对路径匹配，兼容两种写法。
  const candidates = new Set<string>([
    action.target,
    action.target.replace(/\\/g, '/'),
    resolveTarget(action)
  ])
  return exemption.path_patterns.some((pattern) =>
    [...candidates].some((candidate) => matchPattern(pattern, candidate))
  )
}

function matchesRule(rule: PermissionRule, action: PermissionAction): boolean {
  if (rule.action_type !== '*' && rule.action_type !== action.action_type) {
    return false
  }
  if (
    rule.risk_max !== null &&
    RISK_WEIGHT[action.risk] > RISK_WEIGHT[rule.risk_max]
  ) {
    return false
  }
  return matchPattern(rule.pattern, action.target)
}

function resolveTarget(action: PermissionAction): string {
  return action.cwd && !isAbsolute(action.target)
    ? join(action.cwd, action.target).replace(/\\/g, '/')
    : action.target.replace(/\\/g, '/')
}

function matchPattern(pattern: string | null, value: string): boolean {
  if (!pattern) {
    return true
  }
  if (!pattern.includes('*')) {
    return value === pattern || value.startsWith(pattern)
  }
  const escaped = pattern
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
  return new RegExp(`^${escaped}$`).test(value)
}

function matchesAllowlist(
  action: PermissionAction,
  allowlist: PermissionAllowlist
): boolean {
  if (action.action_type === 'shell_exec') {
    return allowlist.commands.includes(action.target)
  }
  if (action.action_type === 'network_request') {
    return allowlist.hosts.includes(action.target)
  }
  if (
    action.action_type === 'file_read' ||
    action.action_type === 'file_write' ||
    action.action_type === 'file_delete'
  ) {
    return allowlist.paths.some((root) => isWithinPath(resolveTarget(action), root))
  }
  return false
}

function isWithinPath(target: string, root: string): boolean {
  const normalizedTarget = target.replace(/\\/g, '/').toLowerCase()
  const normalizedRoot = root
    .replace(/\\/g, '/')
    .replace(/\/+$/, '')
    .toLowerCase()
  return (
    normalizedTarget === normalizedRoot ||
    normalizedTarget.startsWith(`${normalizedRoot}/`)
  )
}
