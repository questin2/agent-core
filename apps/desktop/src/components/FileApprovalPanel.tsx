import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactElement
} from 'react'
import type {
  ApprovalExemption,
  AutoApproveRule,
  FileApprovalRecord,
  PermissionActionType,
  PermissionConfig,
  PermissionRisk,
  TaskDetail
} from '@agent-demo/protocol'
import { formatClock } from '../lib/view-model'
import { request } from '../lib/rpc'

const ACTION_TYPES: PermissionActionType[] = [
  'file_read',
  'file_write',
  'file_delete',
  'shell_exec',
  'network_request',
  'model_call',
  'mcp_tool'
]

const RISKS: PermissionRisk[] = ['safe', 'moderate', 'dangerous']
const STATUS_FILTERS = ['all', 'pending', 'approved', 'rejected'] as const
type StatusFilter = (typeof STATUS_FILTERS)[number]

type ActionDraft = PermissionActionType | '*'

interface FileApprovalPanelProps {
  task: TaskDetail
}

/**
 * 文件详情页的审批管理：
 * 1. 针对当前文件发起 / 查看 / 处理审批单，并关联 Artifact Revision；
 * 2. 配置自动审批规则与角色路径豁免（写入 PermissionConfig）。
 */
export function FileApprovalPanel({
  task
}: FileApprovalPanelProps): ReactElement {
  const taskId = task.task.task_id
  const files = useMemo(() => {
    const paths = task.artifacts
      .map((artifact) => artifact.file_path)
      .filter((path): path is string => Boolean(path))
    return [...new Set(paths)]
  }, [task.artifacts])

  const defaultFile = useMemo(() => {
    const diffArtifact = task.artifacts.find(
      (artifact) => artifact.kind === 'code_diff' && artifact.file_path
    )
    return diffArtifact?.file_path ?? files[0] ?? ''
  }, [files, task.artifacts])

  const [approvals, setApprovals] = useState<FileApprovalRecord[]>([])
  const [config, setConfig] = useState<PermissionConfig | null>(null)
  const [filePath, setFilePath] = useState(defaultFile)
  const [reason, setReason] = useState('')
  const [actionType, setActionType] = useState<PermissionActionType>('file_write')
  const [risk, setRisk] = useState<PermissionRisk>('moderate')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [autoDraft, setAutoDraft] = useState<{
    actionType: ActionDraft
    pattern: string
    riskMax: PermissionRisk
  }>({ actionType: 'file_write', pattern: 'src/*', riskMax: 'moderate' })
  const [exemptDraft, setExemptDraft] = useState<{
    actor: ExemptionActor
    actionType: ActionDraft
    patterns: string
  }>({ actor: 'agent', actionType: 'file_write', patterns: 'src/*' })

  useEffect(() => {
    setFilePath(defaultFile)
  }, [defaultFile, taskId])

  const reload = useCallback(async (): Promise<void> => {
    const [list, permission] = await Promise.all([
      request('approval.file.list', {
        task_id: taskId,
        file_path: null,
        status: null,
        limit: 200
      }),
      request('permission.config.get', { task_id: taskId })
    ])
    setApprovals(list.approvals)
    setConfig(permission)
  }, [taskId])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        await reload()
      } catch (caught) {
        if (!cancelled) {
          setError(toMessage(caught))
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [reload])

  const runAction = async (
    work: () => Promise<void>,
    successMessage?: string
  ): Promise<void> => {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      await work()
      await reload()
      if (successMessage) {
        setNotice(successMessage)
      }
    } catch (caught) {
      setError(toMessage(caught))
    } finally {
      setBusy(false)
    }
  }

  const handleRequest = (): Promise<void> =>
    runAction(async () => {
      const artifact =
        task.artifacts.find((item) => item.file_path === filePath) ?? null
      await request('approval.file.request', {
        task_id: taskId,
        file_path: filePath.trim(),
        artifact_id: artifact?.artifact_id ?? null,
        revision_id: artifact?.current_revision_id ?? null,
        action_type: actionType,
        risk,
        reason: reason.trim()
      })
      setReason('')
    }, '审批单已发起')

  const handleDecide = (
    record: FileApprovalRecord,
    decision: 'approve' | 'reject'
  ): Promise<void> =>
    runAction(async () => {
      await request('approval.file.decide', {
        approval_id: record.approval_id,
        decision,
        note: noteDrafts[record.approval_id]?.trim() || null
      })
    }, decision === 'approve' ? '已批准该文件变更' : '已拒绝该文件变更')

  const persistConfig = async (patch: Partial<PermissionConfig>): Promise<void> => {
    if (!config) {
      return
    }
    const next = await request('permission.config.update', {
      task_id: taskId,
      config: { ...config, ...patch }
    })
    setConfig(next)
  }

  const addAutoRule = (): Promise<void> =>
    runAction(async () => {
      if (!config) {
        return
      }
      const rule: AutoApproveRule = {
        rule_id: `auto_${Date.now().toString(36)}`,
        description: null,
        action_type: autoDraft.actionType,
        pattern: autoDraft.pattern.trim() || null,
        risk_max: autoDraft.riskMax,
        enabled: true
      }
      await persistConfig({
        auto_approve_rules: [...config.auto_approve_rules, rule]
      })
    }, '自动审批规则已添加')

  const toggleAutoRule = (ruleId: string, enabled: boolean): Promise<void> =>
    runAction(async () => {
      if (!config) {
        return
      }
      await persistConfig({
        auto_approve_rules: config.auto_approve_rules.map((rule) =>
          rule.rule_id === ruleId ? { ...rule, enabled } : rule
        )
      })
    })

  const removeAutoRule = (ruleId: string): Promise<void> =>
    runAction(async () => {
      if (!config) {
        return
      }
      await persistConfig({
        auto_approve_rules: config.auto_approve_rules.filter(
          (rule) => rule.rule_id !== ruleId
        )
      })
    }, '规则已删除')

  const addExemption = (): Promise<void> =>
    runAction(async () => {
      if (!config) {
        return
      }
      const patterns = exemptDraft.patterns
        .split(/[,，\n]/)
        .map((item) => item.trim())
        .filter(Boolean)
      if (patterns.length === 0) {
        throw new Error('请至少填写一个路径模式')
      }
      const exemption: ApprovalExemption = {
        exemption_id: `ex_${Date.now().toString(36)}`,
        description: null,
        actor: exemptDraft.actor,
        action_type: exemptDraft.actionType,
        path_patterns: patterns,
        enabled: true
      }
      await persistConfig({
        exemptions: [...config.exemptions, exemption]
      })
    }, '访问豁免已添加')

  const toggleExemption = (
    exemptionId: string,
    enabled: boolean
  ): Promise<void> =>
    runAction(async () => {
      if (!config) {
        return
      }
      await persistConfig({
        exemptions: config.exemptions.map((item) =>
          item.exemption_id === exemptionId ? { ...item, enabled } : item
        )
      })
    })

  const removeExemption = (exemptionId: string): Promise<void> =>
    runAction(async () => {
      if (!config) {
        return
      }
      await persistConfig({
        exemptions: config.exemptions.filter(
          (item) => item.exemption_id !== exemptionId
        )
      })
    }, '豁免已删除')

  const filtered = approvals.filter((record) => {
    if (statusFilter === 'all') {
      return true
    }
    return record.status === statusFilter
  })

  return (
    <div className="approval-panel">
      <div className="approval-scroll">
        {error ? <div className="inline-error">{error}</div> : null}
        {notice ? <div className="inline-notice">{notice}</div> : null}

        <section className="approval-section">
          <div className="approval-section-head">
            <span>文件审批</span>
            <span className="section-count">{approvals.length}</span>
          </div>

          <div className="approval-form">
            <label className="approval-field approval-field-wide">
              <span>文件</span>
              <input
                list="approval-file-options"
                value={filePath}
                onChange={(event) => setFilePath(event.target.value)}
                placeholder="src/app.ts"
              />
              <datalist id="approval-file-options">
                {files.map((path) => (
                  <option key={path} value={path} />
                ))}
              </datalist>
            </label>
            <label className="approval-field">
              <span>动作</span>
              <select
                value={actionType}
                onChange={(event) =>
                  setActionType(event.target.value as PermissionActionType)
                }
              >
                {ACTION_TYPES.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </label>
            <label className="approval-field">
              <span>风险</span>
              <select
                value={risk}
                onChange={(event) =>
                  setRisk(event.target.value as PermissionRisk)
                }
              >
                {RISKS.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </label>
            <label className="approval-field approval-field-wide">
              <span>原因</span>
              <input
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                placeholder="说明这次变更需要谁确认"
              />
            </label>
            <button
              type="button"
              className="button button-primary button-small approval-submit"
              disabled={busy || !filePath.trim() || !reason.trim()}
              onClick={() => void handleRequest()}
            >
              发起审批
            </button>
          </div>

          <div className="approval-filters">
            {STATUS_FILTERS.map((value) => (
              <button
                key={value}
                type="button"
                className={`task-filter ${
                  statusFilter === value ? 'task-filter-active' : ''
                }`}
                onClick={() => setStatusFilter(value)}
              >
                {value === 'all' ? '全部' : value}
              </button>
            ))}
          </div>

          {filtered.length === 0 ? (
            <div className="empty-state compact">
              该任务还没有文件审批单。填写文件与原因后发起第一条。
            </div>
          ) : (
            <div className="approval-list">
              {filtered.map((record) => {
                const artifact = record.artifact_id
                  ? task.artifacts.find(
                      (item) => item.artifact_id === record.artifact_id
                    )
                  : null
                return (
                  <div key={record.approval_id} className="approval-row">
                    <div className="approval-row-head">
                      <span className="mono approval-row-path">
                        {record.file_path}
                      </span>
                      <span className={`status-chip status-${record.status}`}>
                        {record.status}
                      </span>
                    </div>
                    <div className="approval-row-meta mono">
                      <span>{record.action_type}</span>
                      <span>·</span>
                      <span>{record.risk}</span>
                      {record.diff_stats ? (
                        <>
                          <span>·</span>
                          <span className="diff-add">
                            +{record.diff_stats.additions}
                          </span>
                          <span className="diff-del">
                            -{record.diff_stats.deletions}
                          </span>
                        </>
                      ) : null}
                      {artifact ? (
                        <>
                          <span>·</span>
                          <span>关联 {artifact.title}</span>
                        </>
                      ) : null}
                      <span>·</span>
                      <span>{formatClock(record.requested_at)}</span>
                    </div>
                    <div className="approval-row-reason">{record.reason}</div>
                    {record.status === 'pending' ? (
                      <div className="approval-row-actions">
                        <input
                          value={noteDrafts[record.approval_id] ?? ''}
                          onChange={(event) =>
                            setNoteDrafts((current) => ({
                              ...current,
                              [record.approval_id]: event.target.value
                            }))
                          }
                          placeholder="决策备注（可选）"
                        />
                        <button
                          type="button"
                          className="button button-primary button-small"
                          disabled={busy}
                          onClick={() => void handleDecide(record, 'approve')}
                        >
                          批准
                        </button>
                        <button
                          type="button"
                          className="button button-danger button-small"
                          disabled={busy}
                          onClick={() => void handleDecide(record, 'reject')}
                        >
                          拒绝
                        </button>
                      </div>
                    ) : (
                      <div className="approval-row-note">
                        {record.decided_by === 'policy' ? '策略自动决策' : '人工决策'}
                        {record.decision_note ? ` · ${record.decision_note}` : ''}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </section>

        <section className="approval-section">
          <div className="approval-section-head">
            <span>自动审批规则</span>
            <span className="section-count">
              {config?.auto_approve_rules.length ?? 0}
            </span>
          </div>
          <p className="approval-hint">
            条件命中后直接通过，不再挂起等待人工确认；仍会写入 decided_by=policy
            的审计记录。显式 deny 规则与 readonly 策略不会被绕过。
          </p>

          {(config?.auto_approve_rules ?? []).map((rule) => (
            <div
              key={rule.rule_id}
              className={`approval-rule ${rule.enabled ? '' : 'approval-rule-off'}`}
            >
              <label className="approval-rule-toggle">
                <input
                  type="checkbox"
                  checked={rule.enabled}
                  disabled={busy}
                  onChange={(event) =>
                    void toggleAutoRule(rule.rule_id, event.target.checked)
                  }
                />
                启用
              </label>
              <span className="mono approval-rule-action">
                {rule.action_type}
              </span>
              <span className="mono approval-rule-pattern">
                {rule.pattern ?? '任意路径'}
              </span>
              <span className="mono approval-rule-risk">
                ≤ {rule.risk_max ?? 'dangerous'}
              </span>
              <button
                type="button"
                className="approval-remove"
                disabled={busy}
                onClick={() => void removeAutoRule(rule.rule_id)}
              >
                删除
              </button>
            </div>
          ))}

          <div className="approval-form approval-form-inline">
            <select
              value={autoDraft.actionType}
              onChange={(event) =>
                setAutoDraft((current) => ({
                  ...current,
                  actionType: event.target.value as ActionDraft
                }))
              }
            >
              <option value="*">任意动作</option>
              {ACTION_TYPES.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
            <input
              value={autoDraft.pattern}
              onChange={(event) =>
                setAutoDraft((current) => ({
                  ...current,
                  pattern: event.target.value
                }))
              }
              placeholder="路径模式，如 src/*"
            />
            <select
              value={autoDraft.riskMax}
              onChange={(event) =>
                setAutoDraft((current) => ({
                  ...current,
                  riskMax: event.target.value as PermissionRisk
                }))
              }
            >
              {RISKS.map((item) => (
                <option key={item} value={item}>
                  风险 ≤ {item}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="button button-ghost button-small"
              disabled={busy || !config}
              onClick={() => void addAutoRule()}
            >
              添加规则
            </button>
          </div>
        </section>

        <section className="approval-section">
          <div className="approval-section-head">
            <span>完全访问豁免</span>
            <span className="section-count">
              {config?.exemptions.length ?? 0}
            </span>
          </div>
          <p className="approval-hint">
            按角色 + 路径跳过审批流程。代理以 agent 身份发起动作，人工操作以 user
            身份发起。
          </p>

          {(config?.exemptions ?? []).map((exemption) => (
            <div
              key={exemption.exemption_id}
              className={`approval-rule ${
                exemption.enabled ? '' : 'approval-rule-off'
              }`}
            >
              <label className="approval-rule-toggle">
                <input
                  type="checkbox"
                  checked={exemption.enabled}
                  disabled={busy}
                  onChange={(event) =>
                    void toggleExemption(
                      exemption.exemption_id,
                      event.target.checked
                    )
                  }
                />
                启用
              </label>
              <span className="mono approval-rule-action">
                {exemption.actor}
              </span>
              <span className="mono approval-rule-pattern">
                {exemption.path_patterns.join(', ')}
              </span>
              <span className="mono approval-rule-risk">
                {exemption.action_type}
              </span>
              <button
                type="button"
                className="approval-remove"
                disabled={busy}
                onClick={() => void removeExemption(exemption.exemption_id)}
              >
                删除
              </button>
            </div>
          ))}

          <div className="approval-form approval-form-inline">
            <select
              value={exemptDraft.actor}
              onChange={(event) =>
                setExemptDraft((current) => ({
                  ...current,
                  actor: event.target.value as ExemptionActor
                }))
              }
            >
              {EXEMPTION_ACTORS.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
            <select
              value={exemptDraft.actionType}
              onChange={(event) =>
                setExemptDraft((current) => ({
                  ...current,
                  actionType: event.target.value as ActionDraft
                }))
              }
            >
              <option value="*">任意动作</option>
              {ACTION_TYPES.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
            <input
              value={exemptDraft.patterns}
              onChange={(event) =>
                setExemptDraft((current) => ({
                  ...current,
                  patterns: event.target.value
                }))
              }
              placeholder="路径模式，逗号分隔"
            />
            <button
              type="button"
              className="button button-ghost button-small"
              disabled={busy || !config}
              onClick={() => void addExemption()}
            >
              添加豁免
            </button>
          </div>
        </section>
      </div>
    </div>
  )
}

type ExemptionActor = 'agent' | 'user' | 'system' | '*'

const EXEMPTION_ACTORS: ExemptionActor[] = ['agent', 'user', 'system', '*']

function toMessage(caught: unknown): string {
  if (caught instanceof Error) {
    return caught.message
  }
  return String(caught)
}
