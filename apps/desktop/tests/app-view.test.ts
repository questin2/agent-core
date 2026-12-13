import { describe, expect, it } from 'vitest'
import {
  buildLiveMetrics,
  buildStages,
  filterTasks,
  formatElapsed,
  groupLabel,
  groupThreads,
  searchThreads,
  sortTasks,
  threadCountLabel,
  toMessage,
  type MetricsSource
} from '../src/lib/app-view'

describe('buildStages', () => {
  it('已完成任务四段全绿', () => {
    expect(buildStages('completed', 0).map((stage) => stage.state)).toEqual([
      'done',
      'done',
      'done',
      'done'
    ])
  })

  it('失败任务在「执行」段报错，审批段不提前点亮', () => {
    expect(buildStages('failed', 0).map((stage) => stage.state)).toEqual([
      'done',
      'error',
      'pending',
      'pending'
    ])
  })

  it('执行中任务停在「审批」段之前', () => {
    expect(buildStages('running', 0).map((stage) => stage.state)).toEqual([
      'done',
      'active',
      'pending',
      'pending'
    ])
  })

  it('排队任务只有第一段是进行中', () => {
    expect(buildStages('queued', 0).map((stage) => stage.state)).toEqual([
      'active',
      'pending',
      'pending',
      'pending'
    ])
  })

  it('待审批数量挂到「审批」段标签上', () => {
    const stages = buildStages('waiting_approval', 3)
    expect(stages[2]?.label).toBe('审批 3')
    expect(stages[2]?.state).toBe('active')
  })

  it('没有待审批时不追加数字', () => {
    expect(buildStages('waiting_approval', 0)[2]?.label).toBe('审批')
  })
})

describe('groupLabel', () => {
  const now = new Date(2026, 11, 12, 10, 0, 0)

  it('今天', () => {
    expect(groupLabel(new Date(2026, 11, 12, 9, 30, 0).toISOString(), now)).toBe(
      '今天'
    )
  })

  it('昨天', () => {
    expect(groupLabel(new Date(2026, 11, 11, 9, 0, 0).toISOString(), now)).toBe(
      '昨天'
    )
  })

  it('更早', () => {
    expect(groupLabel(new Date(2026, 11, 9, 9, 0, 0).toISOString(), now)).toBe(
      '更早'
    )
  })

  it('无法解析的时间落进「更早」，不抛错', () => {
    expect(groupLabel('not-a-date', now)).toBe('更早')
  })
})

describe('groupThreads', () => {
  const now = new Date(2026, 11, 12, 10, 0, 0)

  it('按首次出现顺序分组，不重排', () => {
    const threads = [
      { id: 'a', last_message_at: new Date(2026, 11, 12, 9, 0).toISOString() },
      { id: 'b', last_message_at: new Date(2026, 11, 10, 9, 0).toISOString() },
      { id: 'c', last_message_at: new Date(2026, 11, 12, 8, 0).toISOString() }
    ]
    const groups = groupThreads(threads, now)
    expect(groups.map((group) => group.label)).toEqual(['今天', '更早'])
    expect(groups[0]?.items.map((item) => item.id)).toEqual(['a', 'c'])
  })

  it('空列表得到空分组', () => {
    expect(groupThreads([], now)).toEqual([])
  })
})

describe('formatElapsed', () => {
  it('毫秒 / 秒 / 分 / 小时四档', () => {
    expect(formatElapsed(0)).toBe('0ms')
    expect(formatElapsed(999)).toBe('999ms')
    expect(formatElapsed(1_500)).toBe('1s')
    expect(formatElapsed(65_000)).toBe('1m 05s')
    expect(formatElapsed(3_930_000)).toBe('1h 05m')
  })
})

describe('sortTasks', () => {
  it('按更新时间倒序且不修改原数组', () => {
    const list = [
      { id: 'old', updated_at: '2026-12-01T00:00:00.000Z' },
      { id: 'new', updated_at: '2026-12-12T00:00:00.000Z' }
    ]
    const sorted = sortTasks(list)
    expect(sorted.map((item) => item.id)).toEqual(['new', 'old'])
    expect(list.map((item) => item.id)).toEqual(['old', 'new'])
  })
})

describe('filterTasks', () => {
  const tasks = [
    { status: 'running' as const },
    { status: 'waiting_approval' as const },
    { status: 'completed' as const },
    { status: 'cancelled' as const }
  ]

  it('全部不过滤', () => {
    expect(filterTasks(tasks, 'all')).toHaveLength(4)
  })

  it('进行中含 paused', () => {
    const withPaused = [...tasks, { status: 'paused' as const }]
    expect(filterTasks(withPaused, 'active').map((task) => task.status)).toEqual([
      'running',
      'paused'
    ])
  })

  it('待审批只认 waiting_approval', () => {
    expect(
      filterTasks(tasks, 'waiting').map((task) => task.status)
    ).toEqual(['waiting_approval'])
  })

  it('已结束含失败与取消', () => {
    expect(filterTasks(tasks, 'done').map((task) => task.status)).toEqual([
      'completed',
      'cancelled'
    ])
  })
})

describe('searchThreads', () => {
  const threads = [
    { title: '重构 App.tsx', preview: '把视图拆出去' },
    { title: '修复审批卡', preview: null }
  ]

  it('空关键词返回全部', () => {
    expect(searchThreads(threads, '   ')).toHaveLength(2)
  })

  it('标题命中（忽略大小写）', () => {
    expect(searchThreads(threads, 'app.tsx')).toHaveLength(1)
  })

  it('摘要命中，null 摘要不炸', () => {
    expect(searchThreads(threads, '视图')).toHaveLength(1)
    expect(searchThreads(threads, '审批')).toHaveLength(1)
  })

  it('无命中返回空数组', () => {
    expect(searchThreads(threads, 'zzz')).toEqual([])
  })
})

describe('buildLiveMetrics', () => {
  const source: MetricsSource = {
    task: {
      status: 'running',
      created_at: '2026-12-12T10:00:00.000Z',
      updated_at: '2026-12-12T10:00:05.000Z',
      badges: { pending_approvals: 2 }
    },
    step_tree: {
      steps: {
        s1: { status: 'completed' },
        s2: { status: 'completed' },
        s3: { status: 'running' },
        s4: { status: 'pending' }
      }
    },
    topology: {
      nodes: [
        { status: 'completed', node_type: 'plan' },
        { status: 'running', node_type: 'tool' },
        { status: 'running', node_type: 'sub_agent' },
        { status: 'pending', node_type: 'tool' }
      ]
    }
  }

  it('汇总步骤进度、运行节点与工具调用数', () => {
    const metrics = buildLiveMetrics(source, Date.parse('2026-12-12T10:00:30.000Z'))
    expect(metrics.stepDone).toBe(2)
    expect(metrics.stepTotal).toBe(4)
    expect(metrics.stepPercent).toBe(50)
    expect(metrics.runningNodes).toBe(2)
    expect(metrics.toolCalls).toBe(2)
    expect(metrics.pending).toBe(2)
    expect(metrics.nodeTotal).toBe(4)
  })

  it('未结束任务用注入的 now 计算耗时', () => {
    const metrics = buildLiveMetrics(source, Date.parse('2026-12-12T10:00:30.000Z'))
    expect(metrics.elapsed).toBe('30s')
  })

  it('已结束任务用 updated_at，不再随时间漂移', () => {
    const finished: MetricsSource = {
      ...source,
      task: { ...source.task, status: 'completed' }
    }
    const early = buildLiveMetrics(finished, Date.parse('2026-12-12T10:00:05.000Z'))
    const late = buildLiveMetrics(finished, Date.parse('2026-12-20T10:00:05.000Z'))
    expect(early.elapsed).toBe('5s')
    expect(late.elapsed).toBe('5s')
  })

  it('没有步骤时进度为 0，不出现 NaN', () => {
    const empty: MetricsSource = {
      ...source,
      step_tree: { steps: {} },
      topology: { nodes: [] }
    }
    const metrics = buildLiveMetrics(empty, Date.parse('2026-12-12T10:00:30.000Z'))
    expect(metrics.stepPercent).toBe(0)
    expect(metrics.nodeTotal).toBe(0)
  })

  it('时间戳不可解析时耗时显示占位符', () => {
    const broken: MetricsSource = {
      ...source,
      task: { ...source.task, created_at: 'not-a-date' }
    }
    expect(buildLiveMetrics(broken, Date.now()).elapsed).toBe('—')
  })
})

describe('threadCountLabel', () => {
  it('优先用线程总数', () => {
    expect(threadCountLabel(2, [{}, {}] as never, [{}] as never)).toBe('2 / 2 条')
  })

  it('没有线程时回落到内核任务数', () => {
    expect(threadCountLabel(0, [], [{}, {}, {}] as never)).toBe('0 / 3 条')
  })
})

describe('toMessage', () => {
  it('Error 取 message，其余类型直接转字符串', () => {
    expect(toMessage(new Error('boom'))).toBe('boom')
    expect(toMessage('plain')).toBe('plain')
    expect(toMessage(42)).toBe('42')
  })
})
