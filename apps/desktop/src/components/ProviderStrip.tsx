import type { ReactElement } from 'react'
import type { ProviderSchedulerSnapshot } from '@agent-demo/protocol'

interface ProviderStripProps {
  snapshot: ProviderSchedulerSnapshot | null
}

const HEALTH_LABEL: Record<string, string> = {
  unknown: '待探测',
  healthy: '健康',
  degraded: '降级',
  unhealthy: '不可用'
}

/**
 * Provider 节点监控条：数据全部来自 provider.list / provider.changed，
 * 不推断、不补写节点状态。没有节点时整条隐藏。
 */
export function ProviderStrip({ snapshot }: ProviderStripProps): ReactElement | null {
  if (!snapshot || snapshot.providers.length === 0) {
    return null
  }

  return (
    <div className="provider-strip" aria-label="Provider 调度状态">
      <span className="provider-strip-label">Provider</span>
      {snapshot.providers.map((provider) => (
        <span
          key={provider.provider_id}
          className="provider-chip"
          title={`${provider.display_name} · ${HEALTH_LABEL[provider.health] ?? provider.health}${
            provider.last_error ? ` · ${provider.last_error.message}` : ''
          }`}
        >
          <span className={`provider-dot provider-dot-${provider.health}`} />
          <span className="provider-name">{provider.display_name}</span>
          <span className="provider-load mono">
            {provider.inflight}/{provider.max_concurrency}
          </span>
          <span className="provider-latency mono">
            {provider.avg_latency_ms > 0 ? `${provider.avg_latency_ms}ms` : '—'}
          </span>
          {provider.failures > 0 ? (
            <span className="provider-fail mono">失败 {provider.failures}</span>
          ) : null}
        </span>
      ))}
      <span className="provider-strip-metrics mono">
        排队 {snapshot.metrics.queued} · 执行 {snapshot.metrics.running} · 转移{' '}
        {snapshot.metrics.failed_over}
      </span>
    </div>
  )
}
