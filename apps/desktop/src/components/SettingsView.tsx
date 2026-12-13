import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactElement,
  type ReactNode
} from 'react'
import type {
  ArenaRunResult,
  ArenaStatus,
  CoreEngineKind,
  McpCallRecord,
  McpServerConfig,
  McpServerSnapshot,
  JsonObject,
  ModelApiKeyStatus,
  ModelConnectionTestResult,
  ModelRouterConfig,
  ModelUsageGroupBy,
  ModelUsageSummary,
  PermissionConfig,
  PermissionPolicy,
  PluginDescriptor,
  PluginRuntimeMetricsSnapshot,
  ProviderSchedulerSnapshot,
  RuntimeLogEntry,
  RuntimeStatus
} from '@agent-demo/protocol'
import { describeError, request } from '../lib/rpc'
import { formatClock, formatRelativeTime } from '../lib/view-model'
import type { MotionPreference, UiScale } from '../lib/ui-prefs'
import { Icon } from './icons'
import { SegmentDisplay } from './SegmentDisplay'
import { WireframeLoader } from './WireframeLoader'
import type { SecretVaultStatus } from '../../shared/ipc'

export type SettingsSection =
  | 'model'
  | 'permission'
  | 'usage'
  | 'plugin'
  | 'mcp'
  | 'arena'
  | 'runtime'
  | 'appearance'

interface SettingsViewProps {
  workspaceRoot: string | null
  engine: CoreEngineKind
  modelConfig: ModelRouterConfig | null
  onModelConfigChange: (config: ModelRouterConfig) => void
  permissionPolicy: PermissionPolicy
  onPermissionPolicyChange: (policy: PermissionPolicy) => void
  taskId: string | null
  runtimeStatus: RuntimeStatus | null
  providers: ProviderSchedulerSnapshot | null
  logs: RuntimeLogEntry[]
  /** 每次收到 `plugin.changed` 自增，用于让插件列表跟着 Core 状态刷新。 */
  pluginRevision: number
  notify: (text: string, kind?: 'ok' | 'error') => void
  onOpenLogs: () => void
  /** 以下四项是本机观感偏好：只写 localStorage，不进 Core。 */
  theme: 'dark' | 'light'
  onThemeChange: (theme: 'dark' | 'light') => void
  uiScale: UiScale
  onUiScaleChange: (scale: UiScale) => void
  motion: MotionPreference
  onMotionChange: (motion: MotionPreference) => void
}

const NAV: Array<{ id: SettingsSection; label: string; glyph: string }> = [
  { id: 'model', label: '模型', glyph: '◈' },
  { id: 'permission', label: '权限', glyph: '⛨' },
  { id: 'usage', label: '用量', glyph: '▤' },
  { id: 'plugin', label: '插件', glyph: '⬡' },
  { id: 'mcp', label: 'MCP', glyph: '⇄' },
  { id: 'arena', label: 'Arena', glyph: '⚔' },
  { id: 'runtime', label: '运行时', glyph: '⚙' },
  { id: 'appearance', label: '界面', glyph: '◐' }
]

const POLICY_LABEL: Record<PermissionPolicy, string> = {
  ask: 'ask · 写入前审批',
  readonly: 'readonly · 只读放行',
  auto_safe: 'auto_safe · 安全操作自放行'
}

/**
 * 设置页：所有读写都走真实 RPC，没有数据的区块显式标注「未接入」，
 * 不用演示数据填充，避免界面看起来通了、实际没通。
 */
export function SettingsView(props: SettingsViewProps): ReactElement {
  const [section, setSection] = useState<SettingsSection>('model')
  // 导航用 roving tabindex：整条栏只占一个 Tab 位，栏内用方向键移动。
  // 否则用户按 Tab 要连按 7 次才能跳出导航到内容区。
  const navRefs = useRef<Array<HTMLButtonElement | null>>([])

  const moveNavFocus = (index: number): void => {
    const total = NAV.length
    const next = ((index % total) + total) % total
    const target = navRefs.current[next]
    const entry = NAV[next]
    if (!target || !entry) {
      return
    }
    target.focus()
    setSection(entry.id)
  }

  const handleNavKey = (
    event: ReactKeyboardEvent<HTMLButtonElement>,
    index: number
  ): void => {
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowRight':
        event.preventDefault()
        moveNavFocus(index + 1)
        break
      case 'ArrowUp':
      case 'ArrowLeft':
        event.preventDefault()
        moveNavFocus(index - 1)
        break
      case 'Home':
        event.preventDefault()
        moveNavFocus(0)
        break
      case 'End':
        event.preventDefault()
        moveNavFocus(NAV.length - 1)
        break
      default:
        break
    }
  }

  return (
    <div className="settings-view">
      <nav className="settings-nav" aria-label="设置分区">
        <div className="settings-nav-head mono">SETTINGS</div>
        {NAV.map((item, index) => (
          <button
            key={item.id}
            type="button"
            ref={(node) => {
              navRefs.current[index] = node
            }}
            className={`settings-nav-item ${
              section === item.id ? 'settings-nav-item-active' : ''
            }`}
            aria-current={section === item.id}
            tabIndex={section === item.id ? 0 : -1}
            onKeyDown={(event) => handleNavKey(event, index)}
            onClick={() => setSection(item.id)}
          >
            <span className="settings-nav-glyph" aria-hidden="true">
              {item.glyph}
            </span>
            {item.label}
          </button>
        ))}
        <div className="settings-nav-foot mono">
          {props.engine === 'real' ? 'LIVE ENGINE' : 'MOCK ENGINE'}
        </div>
      </nav>

      <div className="settings-content scroll-fade-y">
        {section === 'model' ? <ModelSection {...props} /> : null}
        {section === 'permission' ? <PermissionSection {...props} /> : null}
        {section === 'usage' ? <UsageSection {...props} /> : null}
        {section === 'plugin' ? (
          <PluginSection revision={props.pluginRevision} />
        ) : null}
        {section === 'mcp' ? <McpSection /> : null}
        {section === 'arena' ? <ArenaSection config={props.modelConfig} /> : null}
        {section === 'runtime' ? <RuntimeSection {...props} /> : null}
        {section === 'appearance' ? <AppearanceSection {...props} /> : null}
      </div>
    </div>
  )
}

/* ============================ 通用骨架 ============================ */

function SectionHead({
  title,
  desc,
  rpc
}: {
  title: string
  desc: string
  rpc: string
}): ReactElement {
  return (
    <header className="settings-head">
      <div>
        <h2>{title}</h2>
        <p>{desc}</p>
      </div>
      <span className="rpc-tag mono">{rpc}</span>
    </header>
  )
}

function Card({
  title,
  hint,
  actions,
  children
}: {
  title: string
  hint?: ReactNode
  actions?: ReactNode
  children: ReactNode
}): ReactElement {
  return (
    <section className="card">
      <div className="card-head">
        <h3>{title}</h3>
        {hint ? <span className="card-hint">{hint}</span> : null}
        <span className="card-spacer" />
        {actions}
      </div>
      <div className="card-body">{children}</div>
    </section>
  )
}

function DataRow({
  label,
  value,
  mono = true
}: {
  label: string
  value: ReactNode
  mono?: boolean
}): ReactElement {
  return (
    <div className="data-row">
      <span className="data-key">{label}</span>
      <span className={`data-value ${mono ? 'mono' : ''}`}>{value}</span>
    </div>
  )
}

function Badge({
  tone = 'neutral',
  children
}: {
  tone?: 'neutral' | 'ok' | 'warn' | 'bad' | 'accent'
  children: ReactNode
}): ReactElement {
  return <span className={`badge badge-${tone}`}>{children}</span>
}

function Empty({
  children,
  hud = false
}: {
  children: ReactNode
  /** 用空态准星（HUD 十字导轨）垫底，只在纯仪表卡里开 */
  hud?: boolean
}): ReactElement {
  return (
    <div className={`settings-empty${hud ? ' hud-cross' : ''}`}>{children}</div>
  )
}

function Loading({ label = '读取中…' }: { label?: string }): ReactElement {
  return (
    <div className="settings-loading" role="status">
      <span className="spin" />
      <span className="mono">{label}</span>
    </div>
  )
}

function ErrorLine({ message }: { message: string }): ReactElement {
  return (
    <div className="inline-error" role="alert">
      {message}
    </div>
  )
}

/* ============================ 模型 ============================ */

interface KeyStatusMap {
  keys: ModelApiKeyStatus[]
  configured_provider_ids: string[]
}

function ModelSection(props: SettingsViewProps): ReactElement {
  const config = props.modelConfig
  const [keyStatus, setKeyStatus] = useState<KeyStatusMap | null>(null)
  const [vault, setVault] = useState<SecretVaultStatus | null>(null)
  const [test, setTest] = useState<ModelConnectionTestResult | null>(null)
  const [testingId, setTestingId] = useState<string | null>(null)
  const [keyDraft, setKeyDraft] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  /**
   * 两个来源必须分别取、分别展示：
   * - `model.apiKey.status` → Core 内存里有没有（进程重启即空）
   * - `getModelApiKeyStatus()` → 系统钥匙串里有没有（跨重启留存）
   * 只读 Core 会让人以为密钥丢了，只读钥匙串会以为已经生效。
   */
  const loadKeys = useCallback(async (): Promise<void> => {
    try {
      const [next, nextVault] = await Promise.all([
        request('model.apiKey.status', { provider_id: null }),
        window.agentApi.getModelApiKeyStatus()
      ])
      setKeyStatus(next)
      setVault(nextVault)
    } catch (caught) {
      setError(describeError(caught))
    }
  }, [])

  useEffect(() => {
    void loadKeys()
  }, [loadKeys])

  const handleSaveRoute = useCallback(
    async (routeId: string): Promise<void> => {
      if (!config) {
        return
      }
      setSaving(true)
      setError(null)
      try {
        const next = await request('model.config.update', {
          config: {
            ...config,
            default_route_id: routeId,
            role_route_ids: { ...config.role_route_ids, chat: routeId }
          },
          expected_revision: config.revision
        })
        props.onModelConfigChange(next)
        props.notify('默认对话路由已更新')
      } catch (caught) {
        setError(describeError(caught))
      } finally {
        setSaving(false)
      }
    },
    [config, props]
  )

  const handleSaveKey = useCallback(
    async (providerId: string): Promise<void> => {
      const apiKey = (keyDraft[providerId] ?? '').trim()
      if (!apiKey) {
        return
      }
      if (apiKey.length < 8) {
        // Main 侧同规则校验，这里提前拦住，避免用户拿到一句笼统的 IPC 报错。
        setError('密钥过短（至少 8 个字符），请检查是否粘贴完整')
        return
      }
      setSaving(true)
      setError(null)
      try {
        // 必须走 Main 的钥匙串通道：写入系统钥匙串后再回灌 Core 内存。
        // 直接调 model.apiKey.set 只会进 Core 内存，重启后密钥即失效。
        await window.agentApi.setModelApiKey(providerId, apiKey)
        setKeyDraft((current) => ({ ...current, [providerId]: '' }))
        await loadKeys()
        props.notify('密钥已加密存入钥匙串，并同步到 Core')
      } catch (caught) {
        setError(describeError(caught))
      } finally {
        setSaving(false)
      }
    },
    [keyDraft, loadKeys, props]
  )

  const handleDeleteKey = useCallback(
    async (providerId: string): Promise<void> => {
      setSaving(true)
      setError(null)
      try {
        await window.agentApi.deleteModelApiKey(providerId)
        await loadKeys()
        props.notify('密钥已从钥匙串与 Core 中删除')
      } catch (caught) {
        setError(describeError(caught))
      } finally {
        setSaving(false)
      }
    },
    [loadKeys, props]
  )

  const handleTest = useCallback(
    async (providerId: string, modelId: string | null): Promise<void> => {
      setTestingId(providerId)
      setTest(null)
      setError(null)
      try {
        const next = await request('model.testConnection', {
          provider_id: providerId,
          model_id: modelId,
          api_key: null,
          timeout_ms: 8000
        })
        setTest(next)
      } catch (caught) {
        setError(describeError(caught))
      } finally {
        setTestingId(null)
      }
    },
    []
  )

  if (!config) {
    return (
      <>
        <SectionHead
          title="模型"
          desc="Provider、路由与密钥。所有变更走 model.config.update，带 revision 防止覆盖他人修改。"
          rpc="model.config.get"
        />
        <Loading />
      </>
    )
  }

  return (
    <>
      <SectionHead
        title="模型"
        desc="Provider、路由与密钥。默认对话路由决定新线程使用的模型；角色路由决定规划/编码/审查各自用哪个模型。"
        rpc="model.config.get"
      />

      {error ? <ErrorLine message={error} /> : null}

      <Card
        title="Provider"
        hint={`revision ${config.revision} · ${config.providers.length} 个`}
        actions={
          <button
            type="button"
            className="button button-ghost button-small"
            onClick={() => void loadKeys()}
          >
            刷新密钥状态
          </button>
        }
      >
        <div className="provider-grid">
          {config.providers.map((provider) => {
            const status = keyStatus?.keys.find(
              (item) => item.provider_id === provider.provider_id
            )
            return (
              <div key={provider.provider_id} className="provider-card">
                <div className="provider-card-head">
                  <span className="provider-card-name mono">
                    {provider.display_name}
                  </span>
                  <Badge tone={provider.enabled ? 'ok' : 'neutral'}>
                    {provider.kind}
                  </Badge>
                  <span className="card-spacer" />
                  {provider.kind === 'mock' ? (
                    <Badge tone="accent">本地模拟</Badge>
                  ) : status?.configured && vault?.provider_ids.includes(provider.provider_id) ? (
                    <Badge tone="ok">已配密钥</Badge>
                  ) : status?.configured ? (
                    <Badge tone="warn">仅在内存</Badge>
                  ) : (
                    <Badge tone="warn">缺密钥</Badge>
                  )}
                </div>
                <div className="provider-card-meta mono">
                  {provider.kind === 'mock'
                    ? `latency ${provider.latency_ms}ms`
                    : provider.base_url}
                </div>
                <div className="provider-card-models mono">
                  {provider.models.map((model) => (
                    <span key={model.model_id} className="provider-model">
                      {model.model_id}
                      <span className="provider-model-ctx">
                        {Math.round(model.context_window_tokens / 1000)}k
                      </span>
                    </span>
                  ))}
                </div>
                {provider.kind !== 'mock' ? (
                  <div className="provider-card-key">
                    <input
                      className="inp"
                      type="password"
                      placeholder={
                        status?.masked_key
                          ? `已保存 ${status.masked_key}`
                          : '粘贴 API Key（加密存入系统钥匙串）'
                      }
                      value={keyDraft[provider.provider_id] ?? ''}
                      onChange={(event) =>
                        setKeyDraft((current) => ({
                          ...current,
                          [provider.provider_id]: event.target.value
                        }))
                      }
                    />
                    <button
                      type="button"
                      className="button button-ghost button-small"
                      disabled={saving || (vault !== null && !vault.available)}
                      onClick={() => void handleSaveKey(provider.provider_id)}
                    >
                      保存
                    </button>
                    <button
                      type="button"
                      className="button button-ghost button-small"
                      disabled={saving || !status?.configured}
                      onClick={() => void handleDeleteKey(provider.provider_id)}
                    >
                      删除
                    </button>
                  </div>
                ) : null}
                {provider.kind !== 'mock' ? (
                  <div className="provider-card-meta mono">
                    {vault === null
                      ? '钥匙串状态读取中…'
                      : vault.available
                        ? vault.provider_ids.includes(provider.provider_id)
                          ? `钥匙串 ${vault.backend} · 已留存（跨重启有效）`
                          : `钥匙串 ${vault.backend} · 未留存（重启后需重新输入）`
                        : '系统钥匙串不可用：密钥仅存 Core 内存，重启即失效'}
                  </div>
                ) : null}
                <div className="provider-card-actions">
                  <button
                    type="button"
                    className="button button-ghost button-small"
                    disabled={testingId !== null}
                    onClick={() =>
                      void handleTest(
                        provider.provider_id,
                        provider.models[0]?.model_id ?? null
                      )
                    }
                  >
                    {testingId === provider.provider_id ? '测试中…' : '测试连接'}
                  </button>
                  {test?.provider_id === provider.provider_id ? (
                    test.ok ? (
                      <Badge tone="ok">
                        200 · {test.latency_ms}ms
                      </Badge>
                    ) : (
                      <Badge tone="bad">
                        {test.error?.code ?? 'failed'} · {test.latency_ms}ms
                      </Badge>
                    )
                  ) : null}
                </div>
              </div>
            )
          })}
        </div>
      </Card>

      <Card
        title="路由"
        hint="双击或点「设为默认」把某条路由作为新会话的 chat 路由"
      >
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>route_id</th>
                <th>角色</th>
                <th>Provider / 模型</th>
                <th>温度</th>
                <th>max out</th>
                <th>状态</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {config.routes.map((route) => (
                <tr key={route.route_id}>
                  <td className="mono">{route.route_id}</td>
                  <td className="mono">{route.role}</td>
                  <td className="mono">
                    {route.provider_id} / {route.model_id}
                  </td>
                  <td className="mono num">
                    {route.parameters.temperature ?? '—'}
                  </td>
                  <td className="mono num">
                    {route.parameters.max_output_tokens ?? '—'}
                  </td>
                  <td>
                    {config.default_route_id === route.route_id ? (
                      <Badge tone="accent">默认</Badge>
                    ) : route.enabled ? (
                      <Badge tone="ok">启用</Badge>
                    ) : (
                      <Badge>停用</Badge>
                    )}
                  </td>
                  <td>
                    <button
                      type="button"
                      className="button button-ghost button-small"
                      disabled={
                        saving || config.default_route_id === route.route_id
                      }
                      onClick={() => void handleSaveRoute(route.route_id)}
                    >
                      设为默认
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="Arena 配置" hint="并行对比的参赛路由与评审路由">
        <DataRow label="启用" value={config.arena.enabled ? '是' : '否'} />
        <DataRow label="模式" value={config.arena.mode} />
        <DataRow
          label="参赛路由"
          value={
            config.arena.contestants.length === 0
              ? '未配置（Arena 页可临时选路由直接跑）'
              : config.arena.contestants
                  .map((item) => item.route_id)
                  .join(', ')
          }
        />
        <DataRow label="评审路由" value={config.arena.judge_route_id ?? '未指定'} />
      </Card>
    </>
  )
}

/* ============================ 权限 ============================ */

function PermissionSection(props: SettingsViewProps): ReactElement {
  const [config, setConfig] = useState<PermissionConfig | null>(null)
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async (): Promise<void> => {
    try {
      const next = await request('permission.config.get', {
        task_id: props.taskId
      })
      setConfig(next)
      setDirty(false)
    } catch (caught) {
      setError(describeError(caught))
    }
  }, [props.taskId])

  useEffect(() => {
    void load()
  }, [load])

  const patchRule = (ruleId: string, enabled: boolean): void => {
    setConfig((current) =>
      current
        ? {
            ...current,
            rules: current.rules.map((rule) =>
              rule.rule_id === ruleId ? { ...rule, enabled } : rule
            )
          }
        : current
    )
    setDirty(true)
  }

  const patchAuto = (ruleId: string, enabled: boolean): void => {
    setConfig((current) =>
      current
        ? {
            ...current,
            auto_approve_rules: current.auto_approve_rules.map((rule) =>
              rule.rule_id === ruleId ? { ...rule, enabled } : rule
            )
          }
        : current
    )
    setDirty(true)
  }

  const setPolicy = (policy: PermissionPolicy): void => {
    setConfig((current) =>
      current ? { ...current, default_policy: policy } : current
    )
    setDirty(true)
  }

  const save = async (): Promise<void> => {
    if (!config) {
      return
    }
    setSaving(true)
    setError(null)
    try {
      const next = await request('permission.config.update', {
        task_id: props.taskId,
        config
      })
      setConfig(next)
      setDirty(false)
      props.onPermissionPolicyChange(next.default_policy)
      props.notify('权限配置已保存')
    } catch (caught) {
      setError(describeError(caught))
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <SectionHead
        title="权限"
        desc="拒绝规则优先于放行；自动审批与路径豁免按顺序命中。保存后立即影响下一次工具调用。"
        rpc="permission.config.get / update"
      />
      {error ? <ErrorLine message={error} /> : null}
      {!config ? (
        <Loading />
      ) : (
        <>
          <Card
            title="默认策略"
            hint={props.taskId ? '仅作用于当前任务' : '全局默认（新任务继承）'}
            actions={
              <button
                type="button"
                className="button button-primary button-small"
                disabled={!dirty || saving}
                onClick={() => void save()}
              >
                {saving ? '保存中…' : dirty ? '保存变更' : '无未保存变更'}
              </button>
            }
          >
            <div className="seg seg-wide" role="group" aria-label="默认策略">
              {(['ask', 'readonly', 'auto_safe'] as const).map((policy) => (
                <button
                  key={policy}
                  type="button"
                  aria-pressed={config.default_policy === policy}
                  onClick={() => setPolicy(policy)}
                >
                  {POLICY_LABEL[policy]}
                </button>
              ))}
            </div>
            <DataRow label="工作区根" value={config.workspace_root} />
          </Card>

          <Card title="规则" hint={`${config.rules.length} 条，按顺序求值`}>
            <div className="rule-list">
              {config.rules.map((rule) => (
                <div key={rule.rule_id} className="rule-row">
                  <button
                    type="button"
                    className="toggle"
                    role="switch"
                    aria-checked={rule.enabled}
                    aria-label={`启用规则 ${rule.rule_id}`}
                    onClick={() => patchRule(rule.rule_id, !rule.enabled)}
                  />
                  <span className="rule-id mono">{rule.rule_id}</span>
                  <Badge
                    tone={
                      rule.decision === 'deny'
                        ? 'bad'
                        : rule.decision === 'ask'
                          ? 'warn'
                          : 'ok'
                    }
                  >
                    {rule.decision}
                  </Badge>
                  <span className="rule-action mono">{rule.action_type}</span>
                  <span className="rule-pattern mono">
                    {rule.pattern ?? '*（不限）'}
                  </span>
                  <span className="rule-desc">
                    {rule.description ?? '无描述'}
                  </span>
                </div>
              ))}
            </div>
          </Card>

          <Card title="自动审批与豁免" hint="命中即跳过人工确认，请谨慎开启">
            <div className="rule-list">
              {config.auto_approve_rules.map((rule) => (
                <div key={rule.rule_id} className="rule-row">
                  <button
                    type="button"
                    className="toggle"
                    role="switch"
                    aria-checked={rule.enabled}
                    aria-label={`启用自动审批 ${rule.rule_id}`}
                    onClick={() => patchAuto(rule.rule_id, !rule.enabled)}
                  />
                  <span className="rule-id mono">{rule.rule_id}</span>
                  <Badge tone="accent">auto</Badge>
                  <span className="rule-action mono">{rule.action_type}</span>
                  <span className="rule-pattern mono">
                    {rule.pattern ?? '*（不限）'}
                  </span>
                  <span className="rule-desc">
                    {rule.description ?? '无描述'}
                  </span>
                </div>
              ))}
              {config.auto_approve_rules.length === 0 ? (
                <Empty>还没有自动审批规则。</Empty>
              ) : null}
            </div>
            <div className="chip-row">
              {config.allowlist.commands.map((command) => (
                <span key={command} className="chip mono">
                  {command}
                </span>
              ))}
              {config.allowlist.paths.map((path) => (
                <span key={path} className="chip mono">
                  {path}
                </span>
              ))}
              {config.allowlist.hosts.map((host) => (
                <span key={host} className="chip mono">
                  {host}
                </span>
              ))}
            </div>
          </Card>
        </>
      )}
    </>
  )
}

/* ============================ 用量 ============================ */

function UsageSection(props: SettingsViewProps): ReactElement {
  const [groupBy, setGroupBy] = useState<ModelUsageGroupBy>('model')
  const [summary, setSummary] = useState<ModelUsageSummary | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async (): Promise<void> => {
    setLoading(true)
    setError(null)
    try {
      const next = await request('model.usage.summary', {
        task_id: null,
        group_by: groupBy,
        from: null,
        to: null,
        limit: 50
      })
      setSummary(next)
    } catch (caught) {
      setError(describeError(caught))
    } finally {
      setLoading(false)
    }
  }, [groupBy])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <>
      <SectionHead
        title="用量"
        desc="按模型/路由/Provider/任务/日期聚合真实调用记录。无定价的调用单独计数，不计入金额。"
        rpc="model.usage.summary"
      />
      {error ? <ErrorLine message={error} /> : null}
      <Card
        title="聚合维度"
        actions={
          <button
            type="button"
            className="button button-ghost button-small"
            onClick={() => void load()}
          >
            刷新
          </button>
        }
      >
        <div className="seg" role="group" aria-label="聚合维度">
          {(
            [
              ['model', '模型'],
              ['route', '路由'],
              ['provider', 'Provider'],
              ['task', '任务'],
              ['day', '日期']
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={groupBy === value}
              onClick={() => setGroupBy(value)}
            >
              {label}
            </button>
          ))}
        </div>

        {summary ? (
          <>
            <div className="metric-grid">
              <div className="metric">
                <b>{summary.totals.invocation_count}</b>
                <span>调用</span>
              </div>
              <div className="metric">
                <b>{summary.totals.failed_invocation_count}</b>
                <span>失败</span>
              </div>
              <div className="metric">
                <b>{summary.totals.total_tokens.toLocaleString()}</b>
                <span>tokens</span>
              </div>
              <div className="metric">
                <b>{summary.totals.cached_input_tokens.toLocaleString()}</b>
                <span>缓存命中</span>
              </div>
              <div className="metric">
                <b>${summary.totals.cost_usd.toFixed(4)}</b>
                <span>费用</span>
              </div>
              <div className="metric">
                <b>{summary.totals.unpriced_invocation_count}</b>
                <span>无定价</span>
              </div>
            </div>

            {loading ? <Loading label="聚合中…" /> : null}

            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>分组</th>
                    <th className="num">调用</th>
                    <th className="num">失败</th>
                    <th className="num">输入</th>
                    <th className="num">输出</th>
                    <th className="num">缓存</th>
                    <th className="num">费用</th>
                    <th>最近调用</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.rows.map((row) => (
                    <tr key={row.key}>
                      <td className="mono">{row.label}</td>
                      <td className="mono num">{row.invocation_count}</td>
                      <td className="mono num">{row.failed_invocation_count}</td>
                      <td className="mono num">
                        {row.input_tokens.toLocaleString()}
                      </td>
                      <td className="mono num">
                        {row.output_tokens.toLocaleString()}
                      </td>
                      <td className="mono num">
                        {row.cached_input_tokens.toLocaleString()}
                      </td>
                      <td className="mono num">${row.cost_usd.toFixed(4)}</td>
                      <td className="mono">
                        {row.last_invoked_at
                          ? formatRelativeTime(row.last_invoked_at)
                          : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {summary.rows.length === 0 ? (
                <Empty>还没有可聚合的调用记录。</Empty>
              ) : null}
            </div>
          </>
        ) : (
          <Loading />
        )}
      </Card>
    </>
  )
}

/* ============================ 插件 ============================ */

function PluginSection({ revision }: { revision: number }): ReactElement {
  const [plugins, setPlugins] = useState<PluginDescriptor[]>([])
  const [metrics, setMetrics] = useState<PluginRuntimeMetricsSnapshot | null>(
    null
  )
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [pendingId, setPendingId] = useState<string | null>(null)

  const load = useCallback(async (): Promise<void> => {
    setLoading(true)
    setError(null)
    try {
      const [list, snapshot] = await Promise.all([
        request('plugin.list', { state: null, include_disabled: true }),
        request('plugin.metrics', {})
      ])
      setPlugins(list.plugins)
      setMetrics(snapshot)
    } catch (caught) {
      setError(describeError(caught))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
    // revision 变化代表 Core 推了 plugin.changed，重新拉一次而不是轮询。
  }, [load, revision])

  const toggle = async (
    plugin: PluginDescriptor,
    enabled: boolean
  ): Promise<void> => {
    setPendingId(plugin.plugin_id)
    setError(null)
    try {
      await request('plugin.enable', {
        plugin_id: plugin.plugin_id,
        enabled
      })
      await load()
    } catch (caught) {
      setError(describeError(caught))
    } finally {
      setPendingId(null)
    }
  }

  return (
    <>
      <SectionHead
        title="插件"
        desc="dsh 风格插件运行时：生命周期、依赖满足度、诊断与调用指标。停用后能力立即从编排中移除。"
        rpc="plugin.list / enable / metrics"
      />
      {error ? <ErrorLine message={error} /> : null}
      {metrics ? (
        <Card title="运行时指标" hint={`并发上限 ${metrics.concurrency_limit}`}>
          <div className="metric-grid">
            <div className="metric">
              <b>{metrics.plugins.total}</b>
              <span>插件</span>
            </div>
            <div className="metric">
              <b>{metrics.plugins.active}</b>
              <span>活跃</span>
            </div>
            <div className="metric">
              <b>{metrics.plugins.waiting}</b>
              <span>等依赖</span>
            </div>
            <div className="metric">
              <b>{metrics.plugins.failed}</b>
              <span>失败</span>
            </div>
            <div className="metric">
              <b>{metrics.scheduler.completed}</b>
              <span>已完成调用</span>
            </div>
            <div className="metric">
              <b>{metrics.scheduler.avg_run_ms.toFixed(1)}ms</b>
              <span>平均耗时</span>
            </div>
          </div>
        </Card>
      ) : null}

      <Card
        title="已加载插件"
        hint={`${plugins.length} 个`}
        actions={
          <button
            type="button"
            className="button button-ghost button-small"
            onClick={() => void load()}
          >
            刷新
          </button>
        }
      >
        {loading ? <Loading /> : null}
        {plugins.length === 0 && !loading ? (
          <Empty>工作区里没有可加载的插件。</Empty>
        ) : null}
        <div className="plugin-list">
          {plugins.map((plugin) => (
            <div key={plugin.plugin_id} className="plugin-row">
              <div className="plugin-row-head">
                <span className="plugin-name mono">{plugin.display_name}</span>
                <Badge
                  tone={
                    plugin.state === 'active'
                      ? 'ok'
                      : plugin.state === 'failed'
                        ? 'bad'
                        : plugin.state === 'disabled'
                          ? 'neutral'
                          : 'warn'
                  }
                >
                  {plugin.state}
                </Badge>
                <span className="plugin-version mono">
                  {plugin.version ?? 'local'}
                </span>
                <span className="card-spacer" />
                <button
                  type="button"
                  className="toggle"
                  role="switch"
                  aria-checked={plugin.enabled}
                  aria-label={`启用 ${plugin.display_name}`}
                  disabled={pendingId === plugin.plugin_id}
                  onClick={() => void toggle(plugin, !plugin.enabled)}
                />
              </div>
              <div className="plugin-meta mono">
                {plugin.module_id} · {plugin.isolation} · 调用{' '}
                {plugin.metrics.invocations} / 失败 {plugin.metrics.failures}
              </div>
              {plugin.capabilities.length > 0 ? (
                <div className="chip-row">
                  {plugin.capabilities.map((capability) => (
                    <span
                      key={capability.capability_id}
                      className="chip mono"
                      title={capability.summary}
                    >
                      {capability.capability_id}
                    </span>
                  ))}
                </div>
              ) : null}
              {plugin.diagnostics.length > 0 ? (
                <div className="plugin-diagnostics">
                  {plugin.diagnostics.map((diagnostic) => (
                    <div
                      key={diagnostic.code}
                      className={`plugin-diagnostic severity-${diagnostic.severity}`}
                    >
                      <span className="mono">{diagnostic.code}</span>
                      <span>{diagnostic.message}</span>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          ))}
        </div>
      </Card>
    </>
  )
}

/* ============================ MCP ============================ */

const EMPTY_MCP_FORM = {
  display_name: 'filesystem',
  command: 'npx',
  args: '-y @modelcontextprotocol/server-filesystem .',
  timeout: '20000'
}

function McpSection(): ReactElement {
  const [servers, setServers] = useState<McpServerSnapshot[]>([])
  const [calls, setCalls] = useState<McpCallRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [form, setForm] = useState(EMPTY_MCP_FORM)
  const [activeTool, setActiveTool] = useState<{
    server_id: string
    tool_name: string
  } | null>(null)
  const [toolArgs, setToolArgs] = useState('{}')
  const [callResult, setCallResult] = useState<McpCallRecord | null>(null)

  const load = useCallback(async (): Promise<void> => {
    setLoading(true)
    setError(null)
    try {
      const [list, audit] = await Promise.all([
        request('mcp.server.list', {}),
        request('mcp.calls.list', { server_id: null, limit: 40 })
      ])
      setServers(list.servers)
      setCalls(audit.calls)
    } catch (caught) {
      setError(describeError(caught))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const handleUpsert = async (): Promise<void> => {
    setError(null)
    try {
      const config: McpServerConfig = {
        server_id: form.display_name
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9_-]+/g, '-'),
        display_name: form.display_name.trim() || 'mcp-server',
        transport: 'stdio',
        command: form.command.trim(),
        args: form.args.trim().length > 0 ? form.args.trim().split(/\s+/) : [],
        env: {},
        cwd: null,
        enabled: true,
        auto_discover_tools: true,
        request_timeout_ms: Number(form.timeout) || 20000
      }
      await request('mcp.server.upsert', { config })
      await load()
    } catch (caught) {
      setError(describeError(caught))
    }
  }

  const handleConnect = async (
    server: McpServerSnapshot,
    connect: boolean
  ): Promise<void> => {
    setBusyId(server.config.server_id)
    setError(null)
    try {
      await request(
        connect ? 'mcp.server.connect' : 'mcp.server.disconnect',
        { server_id: server.config.server_id }
      )
      await load()
    } catch (caught) {
      setError(describeError(caught))
    } finally {
      setBusyId(null)
    }
  }

  const handleRemove = async (serverId: string): Promise<void> => {
    setBusyId(serverId)
    setError(null)
    try {
      await request('mcp.server.remove', { server_id: serverId })
      await load()
    } catch (caught) {
      setError(describeError(caught))
    } finally {
      setBusyId(null)
    }
  }

  const handleCall = async (): Promise<void> => {
    if (!activeTool) {
      return
    }
    setError(null)
    try {
      const parsed = JSON.parse(toolArgs) as Record<string, unknown>
      const record = await request('mcp.tool.call', {
        server_id: activeTool.server_id,
        tool_name: activeTool.tool_name,
        arguments: parsed as JsonObject,
        task_id: null,
        timeout_ms: null
      })
      setCallResult(record)
      await load()
    } catch (caught) {
      setError(describeError(caught))
    }
  }

  return (
    <>
      <SectionHead
        title="MCP"
        desc="以 stdio 子进程接入 Model Context Protocol Server：拉起、握手、工具发现、工具调用与审计全链路都在 Core 侧完成。"
        rpc="mcp.server.* / mcp.tool.*"
      />
      {error ? <ErrorLine message={error} /> : null}

      <Card
        title="新增 Server"
        hint="命令与参数按空格切分；环境变量默认不透传"
        actions={
          <button
            type="button"
            className="button button-primary button-small"
            onClick={() => void handleUpsert()}
          >
            保存配置
          </button>
        }
      >
        <div className="form-grid">
          <label className="field">
            <span>显示名 / server_id</span>
            <input
              className="inp"
              value={form.display_name}
              onChange={(event) =>
                setForm({ ...form, display_name: event.target.value })
              }
            />
          </label>
          <label className="field">
            <span>command</span>
            <input
              className="inp"
              value={form.command}
              onChange={(event) =>
                setForm({ ...form, command: event.target.value })
              }
            />
          </label>
          <label className="field field-wide">
            <span>args</span>
            <input
              className="inp"
              value={form.args}
              onChange={(event) => setForm({ ...form, args: event.target.value })}
            />
          </label>
          <label className="field">
            <span>timeout ms</span>
            <input
              className="inp"
              value={form.timeout}
              onChange={(event) =>
                setForm({ ...form, timeout: event.target.value })
              }
            />
          </label>
        </div>
        <p className="note">
          示例：<code>npx -y @modelcontextprotocol/server-filesystem .</code>{' '}
          需要本机具备 Node 与网络；连接失败时下方会给出对端 stderr 尾部。
        </p>
      </Card>

      <Card
        title="Server 列表"
        hint={`${servers.length} 个`}
        actions={
          <button
            type="button"
            className="button button-ghost button-small"
            onClick={() => void load()}
          >
            刷新
          </button>
        }
      >
        {loading ? <Loading /> : null}
        {servers.length === 0 && !loading ? (
          <Empty hud>还没有配置 MCP Server。</Empty>
        ) : null}
        <div className="mcp-list">
          {servers.map((server) => (
            <div key={server.config.server_id} className="mcp-card">
              <div className="mcp-card-head">
                <span className="mcp-name mono">
                  {server.config.display_name}
                </span>
                <Badge
                  tone={
                    server.status === 'ready'
                      ? 'ok'
                      : server.status === 'error'
                        ? 'bad'
                        : server.status === 'starting'
                          ? 'warn'
                          : 'neutral'
                  }
                >
                  {server.status}
                </Badge>
                <span className="mcp-cmd mono">
                  {server.config.command} {server.config.args.join(' ')}
                </span>
                <span className="card-spacer" />
                {/* 连接/断开是真实在飞的请求，用线框指示器标出来 */}
                {busyId === server.config.server_id ? (
                  <WireframeLoader
                    size={18}
                    speed={1.6}
                    className="wf-loader-sm"
                  />
                ) : null}
                <button
                  type="button"
                  className="button button-ghost button-small"
                  disabled={busyId === server.config.server_id}
                  onClick={() =>
                    void handleConnect(server, server.status !== 'ready')
                  }
                >
                  {server.status === 'ready' ? '断开' : '连接'}
                </button>
                <button
                  type="button"
                  className="button button-danger button-small"
                  disabled={busyId === server.config.server_id}
                  onClick={() => void handleRemove(server.config.server_id)}
                >
                  删除
                </button>
              </div>
              <div className="mcp-card-meta mono">
                {server.protocol_version
                  ? `protocol ${server.protocol_version} · ${server.server_info?.name ?? '?'} ${server.server_info?.version ?? ''}`
                  : '未握手'}
                {' · '}
                调用 {server.stats.calls} / 失败 {server.stats.failures}
                {server.stats.avg_latency_ms !== null
                  ? ` · 平均 ${server.stats.avg_latency_ms.toFixed(0)}ms`
                  : ''}
              </div>

              {server.last_error ? (
                <div className="mcp-error">
                  <span className="mono">{server.last_error.code}</span>
                  <span>{server.last_error.message}</span>
                </div>
              ) : null}

              {server.tools.length > 0 ? (
                <div className="mcp-tools">
                  {server.tools.map((tool) => (
                    <button
                      key={tool.name}
                      type="button"
                      className={`mcp-tool ${
                        activeTool?.server_id === server.config.server_id &&
                        activeTool.tool_name === tool.name
                          ? 'mcp-tool-active'
                          : ''
                      }`}
                      onClick={() => {
                        setActiveTool({
                          server_id: server.config.server_id,
                          tool_name: tool.name
                        })
                        setToolArgs(
                          defaultArgsFromSchema(tool.input_schema)
                        )
                      }}
                    >
                      <span className="mono">{tool.name}</span>
                      <span className="mcp-tool-desc">
                        {tool.description ?? '无描述'}
                      </span>
                    </button>
                  ))}
                </div>
              ) : null}

              {server.stderr_tail.length > 0 ? (
                <pre className="mcp-stderr mono">
                  {server.stderr_tail.join('\n')}
                </pre>
              ) : null}
            </div>
          ))}
        </div>
      </Card>

      <Card
        title="调用工具"
        hint={
          activeTool
            ? `${activeTool.server_id} / ${activeTool.tool_name}`
            : '先在列表里点一个工具'
        }
        actions={
          <button
            type="button"
            className="button button-primary button-small"
            disabled={!activeTool}
            onClick={() => void handleCall()}
          >
            执行
          </button>
        }
      >
        <textarea
          className="inp mono"
          rows={5}
          value={toolArgs}
          onChange={(event) => setToolArgs(event.target.value)}
          aria-label="工具参数 JSON"
        />
        {callResult ? (
          <div className="mcp-result">
            <div className="mcp-result-head mono">
              {callResult.status} · {callResult.latency_ms}ms ·{' '}
              {callResult.is_error ? 'tool error' : 'ok'}
            </div>
            <pre className="mono">{callResult.result_preview ?? '无输出'}</pre>
          </div>
        ) : null}
      </Card>

      <Card title="调用审计" hint={`最近 ${calls.length} 条`}>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>时间</th>
                <th>Server</th>
                <th>工具</th>
                <th>状态</th>
                <th className="num">耗时</th>
                <th>错误</th>
              </tr>
            </thead>
            <tbody>
              {calls.map((call) => (
                <tr key={call.call_id}>
                  <td className="mono">{formatClock(call.started_at)}</td>
                  <td className="mono">{call.server_id}</td>
                  <td className="mono">{call.tool_name}</td>
                  <td>
                    <Badge tone={call.status === 'completed' ? 'ok' : 'bad'}>
                      {call.status}
                    </Badge>
                  </td>
                  <td className="mono num">{call.latency_ms}ms</td>
                  <td className="mono">{call.error?.code ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {calls.length === 0 ? <Empty>还没有调用记录。</Empty> : null}
        </div>
      </Card>
    </>
  )
}

function defaultArgsFromSchema(schema: unknown): string {
  if (!schema || typeof schema !== 'object') {
    return '{}'
  }
  const record = schema as {
    properties?: Record<string, { type?: string; default?: unknown }>
    required?: string[]
  }
  const properties = record.properties ?? {}
  const draft: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(properties)) {
    if (value && typeof value === 'object' && 'default' in value) {
      draft[key] = value.default
    } else if (value?.type === 'string') {
      draft[key] = ''
    } else if (value?.type === 'number' || value?.type === 'integer') {
      draft[key] = 0
    } else if (value?.type === 'boolean') {
      draft[key] = false
    }
  }
  return JSON.stringify(draft, null, 2)
}

/* ============================ Arena ============================ */

function ArenaSection({
  config
}: {
  config: ModelRouterConfig | null
}): ReactElement {
  const [status, setStatus] = useState<ArenaStatus | null>(null)
  const [runs, setRuns] = useState<ArenaRunResult[]>([])
  const [selected, setSelected] = useState<string[]>([])
  const [prompt, setPrompt] = useState(
    '用三句话说明「写前快照」为什么能保证 Agent 可回溯。'
  )
  const [running, setRunning] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<ArenaRunResult | null>(null)
  /** 本轮真实起点。计时器只读它，不做「假装在算」的累加。 */
  const [startedAt, setStartedAt] = useState<number | null>(null)
  const [elapsed, setElapsed] = useState(0)

  const load = useCallback(async (): Promise<void> => {
    setError(null)
    try {
      const [next, history] = await Promise.all([
        request('arena.status', {}),
        request('arena.runs.list', { limit: 20 })
      ])
      setStatus(next)
      setRuns(history.runs)
      setSelected((current) => {
        if (current.length > 0) {
          return current
        }
        const readyRoutes = next.routes
          .filter((route) => route.ready)
          .slice(0, 2)
          .map((route) => route.route_id)
        return readyRoutes
      })
    } catch (caught) {
      setError(describeError(caught))
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const toggleRoute = (routeId: string): void => {
    setSelected((current) =>
      current.includes(routeId)
        ? current.filter((item) => item !== routeId)
        : [...current, routeId]
    )
  }

  const handleRun = async (): Promise<void> => {
    setRunning(true)
    setError(null)
    setResult(null)
    setStartedAt(Date.now())
    setElapsed(0)
    try {
      const next = await request('arena.run', {
        prompt,
        route_ids: selected,
        judge_route_id: null,
        max_output_tokens: 512,
        temperature: 0.3,
        task_id: null
      })
      setResult(next)
      await load()
    } catch (caught) {
      setError(describeError(caught))
    } finally {
      setRunning(false)
      setStartedAt(null)
    }
  }

  // 运行中每秒刷新一次已用时。没有起点就不启动定时器——
  // 这样读数永远对应真实起点，不会出现「关掉再开从头算」。
  useEffect(() => {
    if (startedAt === null) {
      return
    }
    const tick = (): void => setElapsed(Math.floor((Date.now() - startedAt) / 1000))
    tick()
    const timer = window.setInterval(tick, 1000)
    return () => window.clearInterval(timer)
  }, [startedAt])

  // 结束后用后端给的起止时间算总耗时，而不是用本地读数（可能含排队）
  const finishedSeconds = result
    ? Math.max(
        0,
        Math.round(
          (new Date(result.completed_at).getTime() -
            new Date(result.started_at).getTime()) /
            1000
        )
      )
    : 0

  // 轨道条的参照系：本轮最慢的那条为 100%，这样各条之间的相对快慢
  // 一眼可比。用 max 而不是理论值，避免慢请求把其他条压成一条线。
  const maxLatency = result
    ? Math.max(1, ...result.contestants.map((item) => item.latency_ms))
    : 1

  const routes = status?.routes ?? []

  return (
    <>
      <SectionHead
        title="Arena"
        desc="同一 prompt 并行打到多条路由，逐条记录延迟、用量与费用。真实 Provider 需要已配置密钥；Mock Provider 走本地模拟。"
        rpc="arena.status / run / runs.list"
      />
      {error ? <ErrorLine message={error} /> : null}

      <Card
        title="参赛路由"
        hint={
          status
            ? `共 ${routes.length} 条 · ${routes.filter((r) => r.ready).length} 条就绪`
            : '读取中'
        }
        actions={
          <button
            type="button"
            className="button button-ghost button-small"
            onClick={() => void load()}
          >
            刷新
          </button>
        }
      >
        <div className="arena-routes">
          {routes.map((route) => (
            <button
              key={route.route_id}
              type="button"
              className={`arena-route ${
                selected.includes(route.route_id) ? 'arena-route-on' : ''
              } ${route.ready ? '' : 'arena-route-off'}`}
              disabled={!route.ready}
              onClick={() => toggleRoute(route.route_id)}
              title={route.reason ?? `${route.provider_id} / ${route.model_id}`}
            >
              <span className="arena-route-id mono">{route.route_id}</span>
              <span className="arena-route-model mono">
                {route.provider_id} / {route.model_id}
              </span>
              <span className="arena-route-state">
                {route.ready ? route.provider_kind : (route.reason ?? '不可用')}
              </span>
            </button>
          ))}
        </div>
        {status && status.routes.length === 0 ? (
          <Empty hud>
            {config
              ? '模型配置里还没有路由，请先在「模型」页配置 Provider 与路由。'
              : '等待模型配置加载。'}
          </Empty>
        ) : null}
      </Card>

      <Card
        title="发起对比"
        hint="并行执行；失败选手不影响其他选手"
        actions={
          <button
            type="button"
            className="button button-primary button-small"
            disabled={running || selected.length === 0 || prompt.trim().length === 0}
            onClick={() => void handleRun()}
          >
            {running ? '并行执行中…' : `运行 ${selected.length} 条`}
          </button>
        }
      >
        <textarea
          className="inp"
          rows={4}
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          aria-label="Arena prompt"
        />
        {running ? (
          <div className="arena-run-live">
            <WireframeLoader size={38} label="Multi-route run" />
            <span className="arena-run-live-split" />
            <SegmentDisplay
              seconds={elapsed}
              label="Elapsed"
              warnAt={120}
              size="sm"
            />
          </div>
        ) : null}
      </Card>

      {result ? (
        <Card title="本次结果" hint={`run ${result.run_id}`}>
          <div className="arena-summary">
            <SegmentDisplay seconds={finishedSeconds} label="Total" size="sm" />
            <span className="arena-summary-note mono">
              {result.contestants.length} 条参赛 · 胜出{' '}
              {result.winner_route_id ?? '无'}
            </span>
          </div>
          <div className="arena-results">
            {result.contestants.map((contestant) => (
              <div
                key={contestant.route_id}
                data-failed={
                  contestant.status === 'failed' ? 'true' : undefined
                }
                className={`arena-result ${
                  result.winner_route_id === contestant.route_id
                    ? 'arena-result-win'
                    : ''
                }`}
              >
                <div className="arena-result-head">
                  <span className="mono">{contestant.route_id}</span>
                  <Badge
                    tone={contestant.status === 'completed' ? 'ok' : 'bad'}
                  >
                    {contestant.status}
                  </Badge>
                  <span className="card-spacer" />
                  <span className="mono">
                    {contestant.latency_ms}ms
                    {contestant.usage
                      ? ` · ${contestant.usage.total_tokens} tok`
                      : ''}
                    {contestant.cost_usd !== null
                      ? ` · $${contestant.cost_usd.toFixed(4)}`
                      : ''}
                  </span>
                </div>
                <div className="arena-result-body">
                  {contestant.error
                    ? `${contestant.error.code}：${contestant.error.message}`
                    : contestant.text}
                </div>
                {/* 轨道条：以本轮最慢为满格，直接读出相对快慢 */}
                <div className="arena-rail">
                  <span className="arena-rail-track">
                    <span
                      className="arena-rail-fill"
                      style={{
                        transform: `scaleX(${
                          Math.max(
                            6,
                            (contestant.latency_ms / maxLatency) * 100
                          ) / 100
                        })`
                      }}
                    />
                  </span>
                  <span className="arena-rail-val mono">
                    延迟 {(contestant.latency_ms / 1000).toFixed(2)}s
                  </span>
                </div>
              </div>
            ))}
          </div>
          {result.winner_route_id ? (
            <p className="note">
              胜出：<b className="mono">{result.winner_route_id}</b>
              {result.judge_note ? ` · 依据 ${result.judge_note}` : ''}
            </p>
          ) : null}
        </Card>
      ) : null}

      <Card title="历史运行" hint={`${runs.length} 条`}>
        {runs.length === 0 ? (
          <Empty>还没有 Arena 运行记录。</Empty>
        ) : (
          <div className="arena-history">
            {runs.map((run) => (
              <div key={run.run_id} className="arena-history-row">
                <span className="mono">{run.run_id}</span>
                <span className="arena-history-prompt">{run.prompt}</span>
                <span className="mono">
                  {run.contestants.length} 条 · 胜出{' '}
                  {run.winner_route_id ?? '—'}
                </span>
                <span className="mono">
                  {formatRelativeTime(run.completed_at)}
                </span>
              </div>
            ))}
          </div>
        )}
      </Card>
    </>
  )
}

/* ============================ 运行时 ============================ */

function RuntimeSection(props: SettingsViewProps): ReactElement {
  const status = props.runtimeStatus
  const providers = props.providers

  const recentErrors = useMemo(
    () => props.logs.filter((entry) => entry.level === 'error').slice(-8),
    [props.logs]
  )

  return (
    <>
      <SectionHead
        title="运行时"
        desc="Core 进程、协议版本、Provider 调度器与近期错误。这里的数值全部来自 runtime.status 与 provider.changed，不做本地推断。"
        rpc="runtime.status / provider.list"
      />

      <Card title="Core">
        {status ? (
          <>
            <DataRow
              label="状态"
              value={
                <Badge tone={status.state === 'ready' ? 'ok' : 'warn'}>
                  {status.state}
                </Badge>
              }
            />
            <DataRow label="引擎" value={status.engine} />
            <DataRow label="协议版本" value={status.protocol_version} />
            <DataRow label="Core 版本" value={status.core_version} />
            <DataRow
              label="运行时长"
              value={`${(status.uptime_ms / 1000 / 60).toFixed(1)} 分钟`}
            />
            <DataRow
              label="活动任务"
              value={status.active_task_ids.join(', ') || '无'}
            />
            <DataRow label="排队任务" value={String(status.queued_tasks)} />
            <DataRow
              label="工作区"
              value={props.workspaceRoot ?? '未握手'}
            />
            <DataRow
              label="最近错误"
              value={
                status.last_error
                  ? `${status.last_error.code}：${status.last_error.message}`
                  : '无'
              }
            />
          </>
        ) : (
          <Loading />
        )}
      </Card>

      <Card title="Provider 调度器" hint={providers ? providers.generated_at : '—'}>
        {providers ? (
          <>
            <div className="metric-grid">
              <div className="metric">
                <b>{providers.metrics.running}</b>
                <span>运行中</span>
              </div>
              <div className="metric">
                <b>{providers.metrics.queued}</b>
                <span>排队</span>
              </div>
              <div className="metric">
                <b>{providers.metrics.completed}</b>
                <span>完成</span>
              </div>
              <div className="metric">
                <b>{providers.metrics.failed}</b>
                <span>失败</span>
              </div>
              <div className="metric">
                <b>{providers.metrics.p95_run_ms}ms</b>
                <span>P95 耗时</span>
              </div>
            </div>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Provider</th>
                    <th>健康</th>
                    <th className="num">并发</th>
                    <th className="num">成功率</th>
                    <th className="num">P95</th>
                  </tr>
                </thead>
                <tbody>
                  {providers.providers.map((provider) => (
                    <tr key={provider.provider_id}>
                      <td className="mono">{provider.display_name}</td>
                      <td>
                        <Badge
                          tone={provider.health === 'healthy' ? 'ok' : 'warn'}
                        >
                          {provider.health}
                        </Badge>
                      </td>
                      <td className="mono num">
                        {provider.inflight}/{provider.max_concurrency}
                      </td>
                      <td className="mono num">
                        {provider.attempts === 0
                          ? '—'
                          : `${Math.round(
                              (provider.successes / provider.attempts) * 100
                            )}%`}
                      </td>
                      <td className="mono num">{provider.p95_latency_ms}ms</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <Empty>当前没有 Provider 调度器（Mock 引擎不启动调度器）。</Empty>
        )}
      </Card>

      <Card
        title="近期错误"
        hint={`共 ${props.logs.length} 条日志`}
        actions={
          <button
            type="button"
            className="button button-ghost button-small"
            onClick={props.onOpenLogs}
          >
            打开完整日志
          </button>
        }
      >
        {recentErrors.length === 0 ? (
          <Empty>没有 error 级日志。</Empty>
        ) : (
          <div className="error-list">
            {recentErrors.map((entry) => (
              <div key={entry.log_id} className="error-row">
                <span className="mono">{formatClock(entry.timestamp)}</span>
                <span className="mono">{entry.scope ?? 'core'}</span>
                <span>{entry.message}</span>
              </div>
            ))}
          </div>
        )}
      </Card>
    </>
  )
}

/* ============================ 界面 / 外观 ============================ */

interface PreferenceOption<T extends string> {
  value: T
  label: string
  note: string
}

/**
 * 一组单选偏好。用原生 radio + 视觉隐藏，而不是自绘 div 按钮：
 * 方向键切换、读屏播报「2 of 3」、表单语义都是浏览器白送的能力，
 * 自绘版要自己补一套，且极容易漏掉 aria-checked 这类细节。
 */
function PreferenceRow<T extends string>({
  legend,
  hint,
  name,
  value,
  options,
  onChange
}: {
  legend: string
  hint: string
  name: string
  value: T
  options: Array<PreferenceOption<T>>
  onChange: (next: T) => void
}): ReactElement {
  return (
    <fieldset className="pref-row">
      <legend className="pref-legend">{legend}</legend>
      <div className="pref-choices">
        {options.map((option) => (
          <label key={option.value} className="pref-choice">
            <input
              type="radio"
              name={name}
              className="pref-input"
              value={option.value}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
            />
            <span className="pref-choice-title">{option.label}</span>
            <span className="pref-choice-note">{option.note}</span>
          </label>
        ))}
      </div>
      <p className="pref-hint">{hint}</p>
    </fieldset>
  )
}

function AppearanceSection(props: SettingsViewProps): ReactElement {
  return (
    <>
      <SectionHead
        title="界面"
        desc="字号、动效与主题只影响这台机器上的显示：写 localStorage，不进任务数据，换机器互不影响。"
        rpc="localStorage"
      />

      <Card
        title="外观"
        hint="改动即时生效，并记住到下次启动"
      >
        <PreferenceRow
          legend="主题"
          hint="深色是基准配色（HUD 绿），浅色按同一组语义变量映射，用于长时间读文档。"
          name="pref-theme"
          value={props.theme}
          onChange={(next) => props.onThemeChange(next)}
          options={[
            { value: 'dark', label: '深色', note: '默认 · 低亮度终端' },
            { value: 'light', label: '浅色', note: '高亮度环境' }
          ]}
        />

        <PreferenceRow
          legend="字号"
          hint="整页 UI 文字抬一档（正文 14 → 15），标题不跟着放大，避免顶破容器。1080p + 125% 缩放下建议选「大」。"
          name="pref-scale"
          value={props.uiScale}
          onChange={(next) => props.onUiScaleChange(next)}
          options={[
            { value: 'standard', label: '标准', note: '11–15px 六档' },
            { value: 'large', label: '大', note: '12–16px，更耐读' }
          ]}
        />

        <PreferenceRow
          legend="动效"
          hint="「减弱」会关掉入场、扫描线与弹簧过渡。系统已开「减少动态效果」时自动生效，无需在这里再选。"
          name="pref-motion"
          value={props.motion}
          onChange={(next) => props.onMotionChange(next)}
          options={[
            { value: 'system', label: '跟随系统', note: '默认' },
            { value: 'reduced', label: '减弱', note: '关动效' }
          ]}
        />
      </Card>

      <Card title="键盘" hint="全局生效，输入框内不抢占">
        <div className="shortcut-list">
          <div className="shortcut-row">
            <kbd className="kbd mono">Ctrl</kbd>
            <span className="shortcut-plus">+</span>
            <kbd className="kbd mono">,</kbd>
            <span className="shortcut-desc">打开 / 关闭设置</span>
          </div>
          <div className="shortcut-row">
            <kbd className="kbd mono">Ctrl</kbd>
            <span className="shortcut-plus">+</span>
            <kbd className="kbd mono">B</kbd>
            <span className="shortcut-desc">收起 / 展开侧栏</span>
          </div>
          <div className="shortcut-row">
            <kbd className="kbd mono">Ctrl</kbd>
            <span className="shortcut-plus">+</span>
            <kbd className="kbd mono">J</kbd>
            <span className="shortcut-desc">开合变更与运行时面板</span>
          </div>
          <div className="shortcut-row">
            <kbd className="kbd mono">Esc</kbd>
            <span className="shortcut-desc">逐层退回：抽屉 → 设置 → 面板</span>
          </div>
        </div>
      </Card>

      <Card
        title="诊断"
        hint="崩溃或白屏时先看这里"
        actions={
          <button
            type="button"
            className="button button-ghost button-small"
            onClick={props.onOpenLogs}
          >
            打开运行时日志
          </button>
        }
      >
        <DataRow label="引擎" value={props.engine} />
        <DataRow label="工作区" value={props.workspaceRoot ?? '未握手'} />
        <DataRow label="日志条数" value={String(props.logs.length)} />
        <p className="pref-hint">
          渲染层未捕获异常会落到整屏「界面崩了」兜底页，并把组件栈一起显示；
          这个页面本身不依赖 Core，Core 挂了也能打开。
        </p>
      </Card>
    </>
  )
}
