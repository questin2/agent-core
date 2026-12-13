import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import type {
  ModelInvocationRecord,
  RuntimeLogEntry,
  TaskDetail
} from '@agent-demo/protocol'
import { formatClock } from '../lib/view-model'
import { useFocusTrap } from '../lib/use-focus-trap'

type LogLevel = RuntimeLogEntry['level']
type LogFilter = 'all' | LogLevel
type DrawerTab = 'logs' | 'usage'
type InvocationScope = 'task' | 'all'

interface RuntimeLogDrawerProps {
  open: boolean
  logs: RuntimeLogEntry[]
  level: LogFilter
  onLevelChange: (level: LogFilter) => void
  invocations: ModelInvocationRecord[]
  invocationScope: InvocationScope
  invocationLoading: boolean
  onInvocationScopeChange: (scope: InvocationScope) => void
  task: TaskDetail | null
  onClose: () => void
  onClear: () => void
}

const FILTERS: Array<{ value: LogFilter; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'debug', label: 'debug' },
  { value: 'info', label: 'info' },
  { value: 'warn', label: 'warn' },
  { value: 'error', label: 'error' }
]

interface UsageTotals {
  calls: number
  input: number
  output: number
  total: number
  cost: number
  hasCost: boolean
}

interface ModelUsage {
  key: string
  providerId: string
  modelId: string
  calls: number
  tokens: number
  cost: number
}

export function RuntimeLogDrawer({
  open,
  logs,
  level,
  onLevelChange,
  invocations,
  invocationScope,
  invocationLoading,
  onInvocationScopeChange,
  task,
  onClose,
  onClear
}: RuntimeLogDrawerProps): ReactElement | null {
  const [tab, setTab] = useState<DrawerTab>('logs')
  const [mounted, setMounted] = useState(open)
  const [closing, setClosing] = useState(false)
  const listRef = useRef<HTMLDivElement | null>(null)
  const panelRef = useRef<HTMLElement | null>(null)

  // 模态语义：打开时焦点进抽屉并锁在内部，关闭时归还给打开它的按钮。
  // 退场动画期间（closing）不再锁，避免焦点被已隐藏的节点拖住。
  useFocusTrap(panelRef, open)

  // 关闭时保留一帧退场动画再卸载，避免抽屉瞬间消失。
  useEffect(() => {
    if (open) {
      setMounted(true)
      setClosing(false)
      return
    }
    if (!mounted) {
      return
    }
    setClosing(true)
    const timer = window.setTimeout(() => {
      setMounted(false)
      setClosing(false)
    }, 180)
    return () => window.clearTimeout(timer)
  }, [open, mounted])

  useEffect(() => {
    if (!open || tab !== 'logs') {
      return
    }
    const element = listRef.current
    if (element) {
      element.scrollTop = element.scrollHeight
    }
  }, [open, logs.length, level, tab])

  const filteredLogs =
    level === 'all' ? logs : logs.filter((entry) => entry.level === level)

  const usage = useMemo(() => {
    const totals: UsageTotals = {
      calls: invocations.length,
      input: 0,
      output: 0,
      total: 0,
      cost: 0,
      hasCost: false
    }
    const byModel = new Map<string, ModelUsage>()

    for (const invocation of invocations) {
      const input = invocation.usage?.input_tokens ?? 0
      const output = invocation.usage?.output_tokens ?? 0
      totals.input += input
      totals.output += output
      totals.total += invocation.usage?.total_tokens ?? input + output
      if (invocation.usage?.cost_usd !== null && invocation.usage?.cost_usd !== undefined) {
        totals.cost += invocation.usage.cost_usd
        totals.hasCost = true
      }

      const key = `${invocation.provider_id}/${invocation.model_id}`
      const model = byModel.get(key) ?? {
        key,
        providerId: invocation.provider_id,
        modelId: invocation.model_id,
        calls: 0,
        tokens: 0,
        cost: 0
      }
      model.calls += 1
      model.tokens += invocation.usage?.total_tokens ?? input + output
      model.cost += invocation.usage?.cost_usd ?? 0
      byModel.set(key, model)
    }

    const models = [...byModel.values()].sort(
      (left, right) => right.tokens - left.tokens
    )
    return { totals, models }
  }, [invocations])

  if (!open && !mounted) {
    return null
  }

  const nodeTitles = new Map(
    (task?.topology.nodes ?? []).map((node) => [node.node_id, node.title])
  )

  return (
    <section
      className={`log-drawer ${closing ? 'log-drawer-closing' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label="诊断面板"
      aria-hidden={!open}
      tabIndex={-1}
      ref={panelRef}
    >
      <div className="log-drawer-head">
        <div className="drawer-tabs">
          <button
            type="button"
            className={`drawer-tab ${tab === 'logs' ? 'drawer-tab-active' : ''}`}
            onClick={() => setTab('logs')}
          >
            运行时日志
            <span className="section-count">{logs.length}</span>
          </button>
          <button
            type="button"
            className={`drawer-tab ${tab === 'usage' ? 'drawer-tab-active' : ''}`}
            onClick={() => setTab('usage')}
          >
            模型调用
            <span className="section-count">{invocations.length}</span>
          </button>
        </div>

        {tab === 'logs' ? (
          <div className="log-filters">
            {FILTERS.map((filter) => (
              <button
                key={filter.value}
                type="button"
                className={`log-filter ${
                  level === filter.value ? 'log-filter-active' : ''
                }`}
                onClick={() => onLevelChange(filter.value)}
              >
                {filter.label}
              </button>
            ))}
          </div>
        ) : (
          <div className="log-filters">
            <button
              type="button"
              className={`log-filter ${
                invocationScope === 'task' ? 'log-filter-active' : ''
              }`}
              disabled={!task}
              onClick={() => onInvocationScopeChange('task')}
            >
              当前任务
            </button>
            <button
              type="button"
              className={`log-filter ${
                invocationScope === 'all' ? 'log-filter-active' : ''
              }`}
              onClick={() => onInvocationScopeChange('all')}
            >
              全部任务
            </button>
            {invocationLoading ? (
              <span className="usage-loading">加载中…</span>
            ) : null}
          </div>
        )}

        <div className="log-actions">
          {tab === 'logs' ? (
            <button
              type="button"
              className="button button-ghost button-small"
              onClick={onClear}
            >
              清空视图
            </button>
          ) : null}
          <button
            type="button"
            className="button button-ghost button-small"
            onClick={onClose}
          >
            关闭
          </button>
        </div>
      </div>

      {tab === 'logs' ? (
        <div className="log-list" ref={listRef}>
          {filteredLogs.length === 0 ? (
            <div className="empty-state compact">当前筛选条件下暂无日志。</div>
          ) : (
            filteredLogs.map((entry) => {
              const cells = (
                <>
                  <span className="log-time">{formatClock(entry.timestamp)}</span>
                  <span className={`log-level log-level-${entry.level}`}>
                    {entry.level}
                  </span>
                  <span className="log-scope">{entry.scope ?? 'core'}</span>
                  <span className="log-message">{entry.message}</span>
                </>
              )

              if (!entry.data) {
                return (
                  <div
                    key={entry.log_id}
                    className={`log-row log-row-${entry.level}`}
                  >
                    {cells}
                  </div>
                )
              }

              return (
                <details key={entry.log_id} className="log-entry">
                  <summary className={`log-row log-row-${entry.level}`}>
                    {cells}
                  </summary>
                  <pre className="log-data-block">
                    {JSON.stringify(entry.data, null, 2)}
                  </pre>
                </details>
              )
            })
          )}
        </div>
      ) : (
        <div className="usage-panel">
          {invocations.length === 0 ? (
            <div className="empty-state compact">
              当前范围还没有模型调用记录。任务执行后会记录 route、provider、model
              与 token 用量。
            </div>
          ) : (
            <>
              <div className="usage-summary">
                <UsageCard label="调用次数" value={String(usage.totals.calls)} />
                <UsageCard
                  label="输入 Tokens"
                  value={formatNumber(usage.totals.input)}
                />
                <UsageCard
                  label="输出 Tokens"
                  value={formatNumber(usage.totals.output)}
                />
                <UsageCard
                  label="总 Tokens"
                  value={formatNumber(usage.totals.total)}
                />
                <UsageCard
                  label="估算成本"
                  value={
                    usage.totals.hasCost
                      ? `$${usage.totals.cost.toFixed(4)}`
                      : '未配置定价'
                  }
                />
              </div>

              <div className="usage-models">
                <div className="usage-section-title">按模型汇总</div>
                {usage.models.map((model) => {
                  const share =
                    usage.totals.total > 0
                      ? Math.round((model.tokens / usage.totals.total) * 100)
                      : 0
                  return (
                    <div key={model.key} className="usage-model-row">
                      <span className="usage-model-name">
                        {model.modelId}
                        <span className="usage-model-provider">
                          {model.providerId}
                        </span>
                      </span>
                      <span className="usage-model-count">{model.calls} 次</span>
                      <span className="usage-model-tokens mono">
                        {formatNumber(model.tokens)}
                      </span>
                      <span className="usage-bar">
                        <span
                          className="usage-bar-fill"
                          style={{ transform: `scaleX(${share / 100})` }}
                        />
                      </span>
                      <span className="usage-model-share">{share}%</span>
                    </div>
                  )
                })}
              </div>

              <div className="usage-table">
                <div className="usage-section-title">调用明细</div>
                <div className="usage-table-head">
                  <span>时间</span>
                  <span>模型</span>
                  <span>Route</span>
                  <span>节点</span>
                  <span>Tokens</span>
                  <span>状态</span>
                </div>
                {invocations.map((invocation) => (
                  <details key={invocation.invocation_id} className="usage-row">
                    <summary className="usage-row-main">
                      <span className="usage-time">
                        {formatClock(invocation.started_at)}
                      </span>
                      <span className="usage-model-cell">
                        {invocation.model_id}
                      </span>
                      <span className="usage-route mono">
                        {invocation.route_id}
                      </span>
                      <span className="usage-node">
                        {nodeTitles.get(invocation.node_id) ??
                          invocation.node_id.slice(0, 12)}
                      </span>
                      <span className="usage-tokens mono">
                        {formatNumber(invocation.usage?.input_tokens ?? 0)} /{' '}
                        {formatNumber(invocation.usage?.output_tokens ?? 0)}
                      </span>
                      <span className={`status-chip status-${invocation.status}`}>
                        {invocation.status}
                      </span>
                    </summary>
                    <div className="usage-detail">
                      <span>provider {invocation.provider_id}</span>
                      <span>model {invocation.model_id}</span>
                      <span>route {invocation.route_id}</span>
                      <span>step {invocation.step_id}</span>
                      <span>node {invocation.node_id}</span>
                      <span>
                        {formatClock(invocation.started_at)} →{' '}
                        {formatClock(invocation.completed_at)}
                      </span>
                      <span>
                        cost{' '}
                        {invocation.usage?.cost_usd !== null &&
                        invocation.usage?.cost_usd !== undefined
                          ? `$${invocation.usage.cost_usd.toFixed(6)}`
                          : '—'}
                      </span>
                    </div>
                  </details>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </section>
  )
}

function UsageCard({
  label,
  value
}: {
  label: string
  value: string
}): ReactElement {
  return (
    <div className="usage-card">
      <span className="usage-card-label">{label}</span>
      <strong className="usage-card-value">{value}</strong>
    </div>
  )
}

function formatNumber(value: number): string {
  return value.toLocaleString('en-US')
}
