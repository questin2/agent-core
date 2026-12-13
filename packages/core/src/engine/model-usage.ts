import type {
  ModelInvocationRecord,
  ModelUsageGroupBy,
  ModelUsageRow,
  ModelUsageSummary,
  ModelUsageTotals
} from '@agent-demo/protocol'
import { nowIso } from '../utils/id'

export interface ModelUsageQuery {
  task_id: string | null
  group_by: ModelUsageGroupBy
  from: string | null
  to: string | null
  limit: number | null
}

export type ModelUsageLabelResolver = (
  groupBy: ModelUsageGroupBy,
  key: string
) => string | null

const DEFAULT_ROW_LIMIT = 50

function emptyTotals(): ModelUsageTotals {
  return {
    invocation_count: 0,
    failed_invocation_count: 0,
    input_tokens: 0,
    output_tokens: 0,
    cached_input_tokens: 0,
    total_tokens: 0,
    cost_usd: 0,
    priced_invocation_count: 0,
    unpriced_invocation_count: 0
  }
}

function accumulate(target: ModelUsageTotals, record: ModelInvocationRecord): void {
  target.invocation_count += 1
  if (record.status === 'failed') {
    target.failed_invocation_count += 1
  }

  const usage = record.usage
  if (usage) {
    target.input_tokens += usage.input_tokens
    target.output_tokens += usage.output_tokens
    target.cached_input_tokens += usage.cached_input_tokens ?? 0
    target.total_tokens +=
      usage.total_tokens ?? usage.input_tokens + usage.output_tokens
  }

  if (usage && typeof usage.cost_usd === 'number') {
    target.cost_usd = Number((target.cost_usd + usage.cost_usd).toFixed(6))
    target.priced_invocation_count += 1
  } else {
    // 没有定价不等于零费用，单独计数交给前端提示“部分记录无定价”。
    target.unpriced_invocation_count += 1
  }
}

function groupKeyOf(record: ModelInvocationRecord, groupBy: ModelUsageGroupBy): string {
  switch (groupBy) {
    case 'task':
      return record.task_id
    case 'model':
      return record.model_id
    case 'provider':
      return record.provider_id
    case 'route':
      return record.route_id
    case 'day':
      return record.started_at.slice(0, 10)
  }
}

function isInWindow(record: ModelInvocationRecord, from: string | null, to: string | null): boolean {
  if (from && record.started_at < from) {
    return false
  }
  if (to && record.started_at > to) {
    return false
  }
  return true
}

/**
 * 把调用记录聚合成设置页需要的用量/费用视图。
 * 纯函数实现，调用方负责按 task_id 预筛数据集。
 */
export function summarizeModelUsage(
  invocations: ModelInvocationRecord[],
  query: ModelUsageQuery,
  labelFor: ModelUsageLabelResolver = () => null
): ModelUsageSummary {
  const totals = emptyTotals()
  const groups = new Map<string, ModelUsageRow>()

  for (const record of invocations) {
    if (query.task_id && record.task_id !== query.task_id) {
      continue
    }
    if (!isInWindow(record, query.from, query.to)) {
      continue
    }

    accumulate(totals, record)

    const key = groupKeyOf(record, query.group_by)
    let row = groups.get(key)
    if (!row) {
      row = {
        ...emptyTotals(),
        key,
        label: labelFor(query.group_by, key) ?? key,
        first_invoked_at: null,
        last_invoked_at: null
      }
      groups.set(key, row)
    }
    accumulate(row, record)

    if (!row.first_invoked_at || record.started_at < row.first_invoked_at) {
      row.first_invoked_at = record.started_at
    }
    if (!row.last_invoked_at || record.started_at > row.last_invoked_at) {
      row.last_invoked_at = record.started_at
    }
  }

  const sorted = [...groups.values()].sort((left, right) => {
    if (right.cost_usd !== left.cost_usd) {
      return right.cost_usd - left.cost_usd
    }
    if (right.total_tokens !== left.total_tokens) {
      return right.total_tokens - left.total_tokens
    }
    return left.key.localeCompare(right.key)
  })
  const limit = query.limit && query.limit > 0 ? query.limit : DEFAULT_ROW_LIMIT

  return {
    group_by: query.group_by,
    totals,
    rows: sorted.slice(0, limit),
    generated_at: nowIso()
  }
}
