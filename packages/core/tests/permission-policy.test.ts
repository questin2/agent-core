import { describe, expect, it } from 'vitest'
import type { PermissionAction, PermissionConfig } from '@agent-demo/protocol'
import { evaluatePermission } from '../src/engine/permission-policy'

function action(overrides: Partial<PermissionAction> = {}): PermissionAction {
  return {
    action_type: 'file_write',
    target: 'src/app.ts',
    arguments: null,
    cwd: 'G:/work/demo',
    risk: 'moderate',
    description: 'write file',
    ...overrides
  }
}

function config(overrides: Partial<PermissionConfig> = {}): PermissionConfig {
  return {
    default_policy: 'ask',
    rules: [],
    allowlist: { commands: [], paths: [], hosts: [] },
    workspace_root: 'G:/work/demo',
    auto_approve_rules: [],
    exemptions: [],
    ...overrides
  }
}

describe('permission policy', () => {
  it('asks by default and lets never_ask bypass the approval', () => {
    const ask = evaluatePermission({
      config: config(),
      taskPolicy: 'ask',
      action: action(),
      approvalMode: 'ask_all_writes',
      hasPriorApproval: false
    })
    expect(ask.decision).toBe('ask')

    const relaxed = evaluatePermission({
      config: config(),
      taskPolicy: 'ask',
      action: action(),
      approvalMode: 'never_ask',
      hasPriorApproval: false
    })
    expect(relaxed.decision).toBe('allow')
  })

  it('denies writes under readonly but allows reads', () => {
    const write = evaluatePermission({
      config: config(),
      taskPolicy: 'readonly',
      action: action(),
      approvalMode: 'never_ask',
      hasPriorApproval: false
    })
    expect(write.decision).toBe('deny')

    const read = evaluatePermission({
      config: config(),
      taskPolicy: 'readonly',
      action: action({ action_type: 'file_read', risk: 'safe' }),
      approvalMode: 'ask_all_writes',
      hasPriorApproval: false
    })
    expect(read.decision).toBe('allow')
  })

  it('auto_safe allows workspace paths and asks outside the allowlist', () => {
    const inside = evaluatePermission({
      config: config({
        allowlist: { commands: [], paths: ['G:/work/demo'], hosts: [] }
      }),
      taskPolicy: 'auto_safe',
      action: action(),
      approvalMode: 'ask_all_writes',
      hasPriorApproval: false
    })
    expect(inside.decision).toBe('allow')

    const outside = evaluatePermission({
      config: config({
        allowlist: { commands: [], paths: ['G:/work/demo'], hosts: [] }
      }),
      taskPolicy: 'auto_safe',
      action: action({ target: '/etc/passwd' }),
      approvalMode: 'ask_all_writes',
      hasPriorApproval: false
    })
    expect(outside.decision).toBe('ask')
  })

  it('applies enabled rules in order and honors risk_max', () => {
    const denied = evaluatePermission({
      config: config({
        rules: [
          {
            rule_id: 'rule-deny-src',
            description: '禁止修改 src',
            action_type: 'file_write',
            pattern: 'src/*',
            decision: 'deny',
            risk_max: null,
            enabled: true
          }
        ]
      }),
      taskPolicy: 'ask',
      action: action(),
      approvalMode: 'never_ask',
      hasPriorApproval: false
    })
    expect(denied.decision).toBe('deny')
    expect(denied.matched_rule_id).toBe('rule-deny-src')

    const skippedByRisk = evaluatePermission({
      config: config({
        rules: [
          {
            rule_id: 'rule-danger-only',
            description: null,
            action_type: '*',
            pattern: null,
            decision: 'deny',
            risk_max: 'safe',
            enabled: true
          }
        ]
      }),
      taskPolicy: 'ask',
      action: action({ risk: 'moderate' }),
      approvalMode: 'never_ask',
      hasPriorApproval: false
    })
    expect(skippedByRisk.decision).toBe('allow')
  })

  it('ask_first_write allows writes after the first approval', () => {
    const first = evaluatePermission({
      config: config(),
      taskPolicy: 'ask',
      action: action(),
      approvalMode: 'ask_first_write',
      hasPriorApproval: false
    })
    expect(first.decision).toBe('ask')

    const second = evaluatePermission({
      config: config(),
      taskPolicy: 'ask',
      action: action(),
      approvalMode: 'ask_first_write',
      hasPriorApproval: true
    })
    expect(second.decision).toBe('allow')
  })

  it('allows allowlisted shell commands under auto_safe', () => {
    const shell = evaluatePermission({
      config: config({
        allowlist: {
          commands: ['git status'],
          paths: [],
          hosts: []
        }
      }),
      taskPolicy: 'auto_safe',
      action: action({
        action_type: 'shell_exec',
        target: 'git status',
        risk: 'moderate'
      }),
      approvalMode: 'ask_all_writes',
      hasPriorApproval: false
    })
    expect(shell.decision).toBe('allow')
  })

  it('auto-approve rules pass matching actions and expose the rule for audit', () => {
    const result = evaluatePermission({
      config: config({
        auto_approve_rules: [
          {
            rule_id: 'auto-docs',
            description: '文档目录自动通过',
            action_type: 'file_write',
            pattern: 'docs/*',
            risk_max: 'moderate',
            enabled: true
          }
        ]
      }),
      taskPolicy: 'ask',
      action: action({ target: 'docs/readme.md' }),
      approvalMode: 'ask_all_writes',
      hasPriorApproval: false
    })

    expect(result.decision).toBe('allow')
    expect(result.auto).toBe('auto_approve')
    expect(result.matched_rule_id).toBe('auto-docs')
    expect(result.reason).toBe('文档目录自动通过')
  })

  it('exemptions skip approval for the matching actor and path only', () => {
    const exemption = {
      exemption_id: 'ex-agent-src',
      description: null,
      actor: 'agent' as const,
      action_type: 'file_write' as const,
      path_patterns: ['G:/work/demo/src/*'],
      enabled: true
    }

    const matched = evaluatePermission({
      config: config({ exemptions: [exemption] }),
      taskPolicy: 'ask',
      action: action({ target: 'src/app.ts', cwd: 'G:/work/demo' }),
      approvalMode: 'ask_all_writes',
      hasPriorApproval: false,
      actor: 'agent'
    })
    expect(matched.decision).toBe('allow')
    expect(matched.auto).toBe('exemption')
    expect(matched.matched_exemption_id).toBe('ex-agent-src')

    const wrongActor = evaluatePermission({
      config: config({ exemptions: [exemption] }),
      taskPolicy: 'ask',
      action: action({ target: 'src/app.ts', cwd: 'G:/work/demo' }),
      approvalMode: 'ask_all_writes',
      hasPriorApproval: false,
      actor: 'user'
    })
    expect(wrongActor.decision).toBe('ask')

    const outsidePath = evaluatePermission({
      config: config({ exemptions: [exemption] }),
      taskPolicy: 'ask',
      action: action({ target: 'lib/app.ts', cwd: 'G:/work/demo' }),
      approvalMode: 'ask_all_writes',
      hasPriorApproval: false,
      actor: 'agent'
    })
    expect(outsidePath.decision).toBe('ask')
  })

  it('deny rules and readonly still win over exemptions', () => {
    const denied = evaluatePermission({
      config: config({
        rules: [
          {
            rule_id: 'deny-src',
            description: '禁止写入 src',
            action_type: 'file_write',
            pattern: 'src/*',
            decision: 'deny',
            risk_max: null,
            enabled: true
          }
        ],
        exemptions: [
          {
            exemption_id: 'ex-src',
            description: null,
            actor: '*',
            action_type: '*',
            path_patterns: ['G:/work/demo/src/*'],
            enabled: true
          }
        ]
      }),
      taskPolicy: 'ask',
      action: action({ target: 'src/app.ts', cwd: 'G:/work/demo' }),
      approvalMode: 'never_ask',
      hasPriorApproval: false
    })
    expect(denied.decision).toBe('deny')
    expect(denied.matched_rule_id).toBe('deny-src')

    const readonly = evaluatePermission({
      config: config({
        exemptions: [
          {
            exemption_id: 'ex-all',
            description: null,
            actor: '*',
            action_type: '*',
            path_patterns: [],
            enabled: true
          }
        ]
      }),
      taskPolicy: 'readonly',
      action: action(),
      approvalMode: 'never_ask',
      hasPriorApproval: false
    })
    expect(readonly.decision).toBe('deny')
    expect(readonly.auto).toBeNull()
  })

  it('ignores disabled auto-approve rules and exemptions', () => {
    const result = evaluatePermission({
      config: config({
        auto_approve_rules: [
          {
            rule_id: 'auto-off',
            description: null,
            action_type: '*',
            pattern: null,
            risk_max: null,
            enabled: false
          }
        ],
        exemptions: [
          {
            exemption_id: 'ex-off',
            description: null,
            actor: '*',
            action_type: '*',
            path_patterns: [],
            enabled: false
          }
        ]
      }),
      taskPolicy: 'ask',
      action: action(),
      approvalMode: 'ask_all_writes',
      hasPriorApproval: false
    })
    expect(result.decision).toBe('ask')
    expect(result.auto).toBeNull()
  })
})
