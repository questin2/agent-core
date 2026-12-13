import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import type {
  CoreHandshake,
  ModelInvocationRecord,
  ModelRouterConfig,
  NodeResumeAction,
  PermissionPolicy,
  ProviderSchedulerSnapshot,
  RuntimeLogEntry,
  RuntimeStatus,
  StepStatePreview,
  TaskDetail,
  TaskSummary,
  ThreadApprovalItem,
  ThreadDetail,
  ThreadSummary,
  TopologyNode,
  TopologyNodeType
} from '@agent-demo/protocol'
import type { CoreBridgeStatus } from '../../shared/ipc'
import { buildLiveMetrics, buildStages, sortTasks, toMessage } from '../lib/app-view'
import { applyStreamDelta, type LiveStreamState } from '../lib/live-stream'
import { RefreshScheduler } from '../lib/refresh-scheduler'
import { request } from '../lib/rpc'
import type { RightTab } from '../components/RightPanel'
import type { ThreadModelOption } from '../components/ThreadConversation'
import type { LayoutState } from './use-layout-state'

export type PermissionOption = PermissionPolicy

/**
 * 会话层：Core 连接、线程与任务数据、全部 RPC 动作，以及由数据派生的指标。
 *
 * 之所以独立成 hook 而不是散在 App 里，是因为 App 之前同时承担了
 * 「持有 24 份状态 / 发起 25 个动作 / 渲染整页 JSX」三件事，
 * 任何一处改动都要在两千行里做上下文重建。现在职责按层切开：
 * 布局态在 useLayoutState，数据与动作在这里，App 只剩编排与渲染。
 *
 * 与布局层的关系是单向的：本 hook 接收 layout 并在需要跳转时调用它的
 * setter（打开任务展开右栏、打开产物切回对话），布局层不知道会话存在。
 */
export function useAgentSession(layout: LayoutState) {
  const { setCenterView, setPanelOpen, setCenterMode, setLogDrawerOpen } = layout
  const logDrawerOpen = layout.logDrawerOpen
  const invocationScope = layout.invocationScope

  const [status, setStatus] = useState<CoreBridgeStatus | null>(null)
  const [handshake, setHandshake] = useState<CoreHandshake | null>(null)
  const [tasks, setTasks] = useState<TaskSummary[]>([])
  const [threads, setThreads] = useState<ThreadSummary[]>([])
  const [thread, setThread] = useState<ThreadDetail | null>(null)
  const [modelConfig, setModelConfig] = useState<ModelRouterConfig | null>(null)
  const [modelRouteId, setModelRouteId] = useState<string | null>(null)
  const [providers, setProviders] = useState<ProviderSchedulerSnapshot | null>(
    null
  )
  // 插件注册表变更计数：收到 plugin.changed 就 +1，驱动设置页重拉。
  const [pluginRevision, setPluginRevision] = useState(0)
  const [task, setTask] = useState<TaskDetail | null>(null)
  const [selectedStepId, setSelectedStepId] = useState<string | null>(null)
  const [preview, setPreview] = useState<StepStatePreview | null>(null)
  const [collapsedNodes, setCollapsedNodes] = useState<Set<string>>(new Set())
  const [rightTab, setRightTab] = useState<RightTab>('diff')
  const [prompt, setPrompt] = useState(
    '修改 greet 函数，使返回值大写并提取中间变量'
  )
  const [permissionPolicy, setPermissionPolicy] =
    useState<PermissionOption>('ask')
  const [lastPing, setLastPing] = useState<string | null>(null)
  const [logs, setLogs] = useState<RuntimeLogEntry[]>([])
  const [runtime, setRuntime] = useState<RuntimeStatus | null>(null)
  const [invocations, setInvocations] = useState<ModelInvocationRecord[]>([])
  const [invocationLoading, setInvocationLoading] = useState(false)
  const [timelineLoading, setTimelineLoading] = useState(false)
  const [liveStream, setLiveStream] = useState<LiveStreamState | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [toast, setToast] = useState<{
    id: number
    text: string
    kind: 'ok' | 'error'
    /** true 表示已到停留时限、正在播放退场动画，动画结束才真正卸载。 */
    leaving: boolean
  } | null>(null)

  const taskIdRef = useRef<string | null>(null)
  const workspaceRef = useRef<string | null>(null)
  const openSeqRef = useRef(0)
  const streamSeenRef = useRef<Set<string>>(new Set())
  const toastTimerRef = useRef<number | null>(null)

  useEffect(() => {
    let disposed = false

    const requestTaskList = async (): Promise<TaskSummary[]> => {
      const result = await request('task.list', {
        workspace_root: workspaceRef.current,
        status: null,
        limit: 50,
        cursor: null
      })
      return result.tasks
    }

    const refreshThreadList = async (): Promise<void> => {
      try {
        const result = await request('thread.list', {
          workspace_root: workspaceRef.current,
          limit: 50
        })
        if (!disposed) {
          setThreads(result.threads)
        }
      } catch {
        // 线程列表失败不打断主视图；任务列表仍可继续工作。
      }
    }

    const refreshList = async (): Promise<void> => {
      try {
        const list = await requestTaskList()
        if (!disposed) {
          setTasks(sortTasks(list))
        }
      } catch {
        // 列表刷新失败不打断主视图。
      }
      await refreshThreadList()
    }

    const refreshActiveTask = async (): Promise<void> => {
      const taskId = taskIdRef.current
      if (!taskId) {
        return
      }
      try {
        const detail = await request('task.get', {
          task_id: taskId
        })
        const threadDetail = await request('thread.get', {
          thread_id: taskId
        })
        if (disposed || taskIdRef.current !== taskId) {
          return
        }
        setTask(detail)
        setThread(threadDetail)
        const list = await requestTaskList()
        if (!disposed) {
          setTasks(sortTasks(list))
        }
        await refreshThreadList()
      } catch {
        // Core 可能正在重启，忽略瞬时失败。
      }
    }

    const refreshModelConfig = async (): Promise<void> => {
      try {
        const config = await request('model.config.get', {})
        if (disposed) {
          return
        }
        setModelConfig(config)
        setModelRouteId(
          (current) =>
            current ?? config.role_route_ids.code ?? config.default_route_id
        )
      } catch {
        // 模型配置读取失败不影响对话主流程。
      }
    }

    const refreshProviders = async (): Promise<void> => {
      try {
        const snapshot = await request('provider.list', {})
        if (!disposed) {
          setProviders(snapshot)
        }
      } catch {
        // Provider 监控失败不影响主视图。
      }
    }

    // 右侧常驻控制台需要历史日志：启动与 Core 就绪时补齐一次，实时事件再追加。
    const refreshLogs = async (): Promise<void> => {
      try {
        const result = await request('runtime.logs.list', {
          limit: 120,
          level: null
        })
        if (disposed) {
          return
        }
        setLogs((current) => {
          const seen = new Set(result.logs.map((entry) => entry.log_id))
          return [
            ...result.logs,
            ...current.filter((entry) => !seen.has(entry.log_id))
          ].slice(-500)
        })
      } catch {
        // 日志读取失败不阻断主视图。
      }
    }

    // 设置页的运行时区块直接读 runtime.status，避免用本地推断冒充内核状态。
    const refreshRuntime = async (): Promise<void> => {
      try {
        const snapshot = await request('runtime.status', {})
        if (!disposed) {
          setRuntime(snapshot)
        }
      } catch {
        // 运行时状态读取失败不阻断主视图。
      }
    }

    // 高频事件合并：debounce 120ms，但最多等 420ms，避免流式输出期间不刷新。
    const scheduler = new RefreshScheduler(
      () => {
        void refreshActiveTask()
      },
      { debounceMs: 120, maxWaitMs: 420 }
    )
    const scheduleRefresh = (): void => scheduler.schedule()

    // 线程列表的 run_state / preview 只需跟随状态变化，单独做更长的合并窗口。
    const threadScheduler = new RefreshScheduler(
      () => {
        void refreshThreadList()
      },
      { debounceMs: 500, maxWaitMs: 1500 }
    )

    // Provider 的 inflight / 排队数变化频繁，用更长的合并窗口避免刷爆 IPC。
    const providerScheduler = new RefreshScheduler(
      () => {
        void refreshProviders()
      },
      { debounceMs: 800, maxWaitMs: 2000 }
    )

    void (async () => {
      try {
        const next = await window.agentApi.getCoreStatus()
        if (disposed) {
          return
        }
        setStatus(next)
        if (next?.handshake) {
          setHandshake(next.handshake)
          workspaceRef.current = next.handshake.workspace_root
          await refreshList()
          await refreshLogs()
          await refreshModelConfig()
          await refreshRuntime()
        }
      } catch {
        // 初始状态读取失败时保持 connecting 状态。
      }
    })()

    const offStatus = window.agentApi.onCoreStatus((next) => {
      setStatus(next)
      if (next.handshake) {
        setHandshake(next.handshake)
        workspaceRef.current = next.handshake.workspace_root
      }
      if (next.state === 'ready') {
        void refreshList()
        void refreshLogs()
        void refreshModelConfig()
        void refreshProviders()
        void refreshRuntime()
        // Core 重启后主动重拉当前任务，避免界面停在旧状态。
        void refreshActiveTask()
      }
    })

    const offNotification = window.agentApi.onNotification((notification) => {
      switch (notification.method) {
        case 'core.ready': {
          setHandshake(notification.params)
          workspaceRef.current = notification.params.workspace_root
          void refreshList()
          void refreshLogs()
          void refreshModelConfig()
          void refreshProviders()
          void refreshRuntime()
          break
        }
        case 'runtime.status.changed': {
          setRuntime(notification.params)
          break
        }
        case 'provider.changed': {
          setProviders(notification.params)
          break
        }
        case 'plugin.changed': {
          // 插件注册表是进程内状态，Core 侧任何挂载/卸载/启停都会推一次；
          // 这里只递增 revision，设置页据此重拉 plugin.list + plugin.metrics。
          setPluginRevision((current) => current + 1)
          break
        }
        case 'task.changed': {
          const summary = notification.params
          setTasks((current) => {
            const index = current.findIndex(
              (item) => item.task_id === summary.task_id
            )
            if (index === -1) {
              return sortTasks([summary, ...current])
            }
            const next = [...current]
            next[index] = summary
            return sortTasks(next)
          })
          if (summary.task_id === taskIdRef.current) {
            scheduleRefresh()
          }
          void threadScheduler.schedule()
          void providerScheduler.schedule()
          break
        }
        case 'event.topology': {
          const event = notification.params
          if (event.task_id !== taskIdRef.current) {
            break
          }
          if (event.kind === 'node.output.delta') {
            const payload = event.payload as {
              delta?: string
              message_id?: string | null
              chunk_index?: number
              done?: boolean
            }
            const messageId = payload.message_id ?? null
            const chunkIndex =
              typeof payload.chunk_index === 'number'
                ? payload.chunk_index
                : null
            // 去重必须发生在 setState 更新函数之外：StrictMode 会重复调用
            // updater，若在 updater 内写 seen 集合，第二次会把正常分片误判为重复。
            const dedupeKey =
              messageId && chunkIndex !== null
                ? `${messageId}:${chunkIndex}`
                : null
            if (dedupeKey) {
              if (streamSeenRef.current.has(dedupeKey)) {
                break
              }
              streamSeenRef.current.add(dedupeKey)
            }
            setLiveStream(
              (current) =>
                applyStreamDelta(
                  current,
                  {
                    nodeId: event.node_id,
                    messageId,
                    chunkIndex,
                    delta: payload.delta ?? '',
                    done: payload.done === true
                  },
                  new Set()
                ).state
            )
          }
          scheduleRefresh()
          break
        }
        case 'runtime.log': {
          const entry = notification.params
          setLogs((current) => [...current, entry].slice(-500))
          break
        }
        default:
          break
      }
    })

    return () => {
      disposed = true
      offStatus()
      offNotification()
      scheduler.cancel()
      threadScheduler.cancel()
      providerScheduler.cancel()
    }
  }, [])

  useEffect(
    () => () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current)
      }
    },
    []
  )

  // 操作成功后的统一轻量反馈；错误仍由顶部横幅承载。
  const notify = useCallback(
    (text: string, kind: 'ok' | 'error' = 'ok'): void => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current)
      }
      setToast({ id: Date.now(), text, kind, leaving: false })
      // 停留 → 标记退场 → 180ms 后卸载：给 toast 一个收尾，而不是凭空消失。
      toastTimerRef.current = window.setTimeout(() => {
        setToast((current) => (current ? { ...current, leaving: true } : current))
        toastTimerRef.current = window.setTimeout(() => {
          setToast(null)
          toastTimerRef.current = null
        }, 180)
      }, 2400)
    },
    []
  )

  /**
   * 统一动作包装：置忙、清错、兜住异常。
   * 返回是否成功——需要「失败就别改本地状态」的调用方（如重命名输入框）
   * 才能在这里判断，而不是把错误再抛一遍。
   */
  const run = useCallback(
    async (action: () => Promise<void>): Promise<boolean> => {
      setBusy(true)
      setError(null)
      try {
        await action()
        return true
      } catch (caught) {
        setError(toMessage(caught))
        return false
      } finally {
        setBusy(false)
      }
    },
    []
  )

  const dismissError = useCallback((): void => setError(null), [])

  const loadTasks = useCallback(async (): Promise<void> => {
    const [result, threadList] = await Promise.all([
      request('task.list', {
        workspace_root: workspaceRef.current,
        status: null,
        limit: 50,
        cursor: null
      }),
      request('thread.list', {
        workspace_root: workspaceRef.current,
        limit: 50
      })
    ])
    setTasks(sortTasks(result.tasks))
    setThreads(threadList.threads)
  }, [])

  const refreshThread = useCallback(
    async (threadId: string): Promise<ThreadDetail> => {
      const detail = await request('thread.get', { thread_id: threadId })
      if (taskIdRef.current === threadId) {
        setThread(detail)
      }
      return detail
    },
    []
  )

  const refreshTask = useCallback(async (taskId: string): Promise<TaskDetail> => {
    const detail = await request('task.get', { task_id: taskId })
    if (taskIdRef.current === taskId) {
      setTask(detail)
    }
    return detail
  }, [])

  const openTask = useCallback(
    (taskId: string): void => {
      // 快速连点不同任务时，只采纳最后一次请求的响应，避免旧响应覆盖新任务。
      const seq = openSeqRef.current + 1
      openSeqRef.current = seq
      void run(async () => {
        setTimelineLoading(true)
        try {
          const [detail, threadDetail] = await Promise.all([
            request('task.get', { task_id: taskId }),
            request('thread.get', { thread_id: taskId })
          ])
          if (seq !== openSeqRef.current) {
            return
          }
          taskIdRef.current = taskId
          setTask(detail)
          setThread(threadDetail)
          streamSeenRef.current = new Set()
          setLiveStream(null)
          setSelectedStepId(null)
          setPreview(null)
          setCollapsedNodes(new Set())
          setRightTab('diff')
          setPanelOpen(true)
        } finally {
          if (seq === openSeqRef.current) {
            setTimelineLoading(false)
          }
        }
      })
    },
    [run, setPanelOpen]
  )

  const selectStep = useCallback(
    (stepId: string): void => {
      if (!task) {
        return
      }
      if (stepId === task.step_tree.active_step_id) {
        setSelectedStepId(null)
        setPreview(null)
        return
      }

      void run(async () => {
        const next = await request('step.state.get', {
          task_id: task.task.task_id,
          step_id: stepId
        })
        setSelectedStepId(stepId)
        setPreview(next)
        setRightTab('step')
      })
    },
    [task, run]
  )

  const backToLive = useCallback((): void => {
    setSelectedStepId(null)
    setPreview(null)
  }, [])

  // 执行流节点 → 右侧 Step 详情联动。
  const inspectNode = useCallback(
    (node: TopologyNode): void => {
      const current = task
      if (!current) {
        return
      }
      void run(async () => {
        const next = await request('step.state.get', {
          task_id: current.task.task_id,
          step_id: node.step_id
        })
        setSelectedStepId(node.step_id)
        setPreview(next)
        setRightTab('step')
      })
    },
    [task, run]
  )

  /**
   * 底部 composer 的唯一提交入口：
   * - 已选中线程 → thread.send，续接同一个 Reasoner 会话；
   * - 未选中线程 → thread.create，新开一条线程。
   */
  const sendMessage = useCallback((): void => {
    const text = prompt.trim()
    if (!text) {
      return
    }

    void run(async () => {
      setTimelineLoading(true)
      try {
        const currentThreadId = thread?.thread.thread_id ?? taskIdRef.current
        if (currentThreadId) {
          await request('thread.send', {
            thread_id: currentThreadId,
            text,
            permission_policy: permissionPolicy
          })
          await refreshTask(currentThreadId)
          await refreshThread(currentThreadId)
          setPrompt('')
          await loadTasks()
          notify('消息已发送')
          return
        }

        const workspaceRoot =
          workspaceRef.current ?? handshake?.workspace_root ?? null
        if (!workspaceRoot) {
          throw new Error('Core 尚未握手完成，请稍后重试')
        }

        const detail = await request('thread.create', {
          title: null,
          prompt: text,
          workspace_root: workspaceRoot,
          permission_policy: permissionPolicy,
          context: null,
          auto_start: true
        })

        taskIdRef.current = detail.thread.thread_id
        setThread(detail)
        await refreshTask(detail.thread.thread_id)
        setPrompt('')
        streamSeenRef.current = new Set()
        setLiveStream(null)
        setSelectedStepId(null)
        setPreview(null)
        setCollapsedNodes(new Set())
        setRightTab('diff')
        setPanelOpen(true)
        await loadTasks()
        notify('会话已创建并开始执行')
      } finally {
        setTimelineLoading(false)
      }
    })
  }, [
    handshake,
    loadTasks,
    notify,
    permissionPolicy,
    prompt,
    refreshTask,
    refreshThread,
    run,
    thread,
    setPanelOpen
  ])

  const newThread = useCallback((): void => {
    taskIdRef.current = null
    setThread(null)
    setTask(null)
    setPreview(null)
    setSelectedStepId(null)
    setLiveStream(null)
    streamSeenRef.current = new Set()
    setCenterView('thread')
  }, [setCenterView])

  const interruptThread = useCallback((): void => {
    const threadId = thread?.thread.thread_id ?? taskIdRef.current
    if (!threadId) {
      return
    }
    void run(async () => {
      const result = await request('thread.interrupt', {
        thread_id: threadId,
        reason: '用户在对话界面停止'
      })
      await refreshTask(threadId)
      await refreshThread(threadId)
      await loadTasks()
      notify(result.interrupted ? '已中断当前轮次' : '线程已空闲，无需中断')
    })
  }, [loadTasks, notify, refreshTask, refreshThread, run, thread])

  const approveThreadItem = useCallback(
    (item: ThreadApprovalItem, decision: 'approve' | 'reject'): void => {
      const threadId = thread?.thread.thread_id ?? taskIdRef.current
      if (!threadId) {
        return
      }
      void run(async () => {
        await request('rpc.resume_node', {
          task_id: threadId,
          node_id: item.node_id,
          pause_id: item.pause_id,
          action:
            decision === 'approve'
              ? { type: 'approve', remember: null }
              : { type: 'reject', reason: '用户在对话中拒绝该操作' }
        })
        await refreshTask(threadId)
        await refreshThread(threadId)
        await loadTasks()
        notify(decision === 'approve' ? '已批准该操作' : '已拒绝该操作')
      })
    },
    [loadTasks, notify, refreshTask, refreshThread, run, thread]
  )

  const changeModelRoute = useCallback(
    (routeId: string): void => {
      if (!modelConfig || !routeId) {
        return
      }
      void run(async () => {
        const next = await request('model.config.update', {
          config: {
            ...modelConfig,
            role_route_ids: { ...modelConfig.role_route_ids, code: routeId }
          },
          expected_revision: modelConfig.revision
        })
        setModelConfig(next)
        setModelRouteId(routeId)
        notify('模型路由已更新')
      })
    },
    [modelConfig, notify, run]
  )

  const openArtifact = useCallback((): void => {
    setRightTab('artifacts')
    setPanelOpen(true)
    setCenterMode('chat')
  }, [setCenterMode, setPanelOpen])

  const startTask = useCallback((): void => {
    void run(async () => {
      if (!task) {
        return
      }
      await request('task.start', {
        task_id: task.task.task_id
      })
      await refreshTask(task.task.task_id)
      await loadTasks()
      notify('任务已启动')
    })
  }, [loadTasks, notify, refreshTask, run, task])

  const cancelTask = useCallback((): void => {
    void run(async () => {
      if (!task) {
        return
      }
      await request('task.cancel', {
        task_id: task.task.task_id,
        reason: '用户在 UI 取消任务'
      })
      await refreshTask(task.task.task_id)
      await loadTasks()
      notify('已请求取消任务')
    })
  }, [loadTasks, notify, refreshTask, run, task])

  const refreshTaskState = useCallback((): void => {
    void run(async () => {
      if (!task) {
        return
      }
      await refreshTask(task.task.task_id)
      await loadTasks()
      notify('已刷新任务状态')
    })
  }, [loadTasks, notify, refreshTask, run, task])

  const taskChanged = useCallback(async (): Promise<void> => {
    const taskId = taskIdRef.current
    if (!taskId) {
      return
    }
    await refreshTask(taskId)
    await loadTasks()
  }, [loadTasks, refreshTask])

  const toggleBreakpoint = useCallback(
    async (nodeType: TopologyNodeType): Promise<void> => {
      if (!task) {
        return
      }
      await run(async () => {
        const existing = task.breakpoints.find(
          (breakpoint) =>
            breakpoint.enabled &&
            breakpoint.target.type === 'node_type' &&
            breakpoint.target.node_type === nodeType
        )
        await request('breakpoint.set', {
          task_id: task.task.task_id,
          target: {
            type: 'node_type',
            node_id: null,
            node_type: nodeType,
            step_id: null
          },
          enabled: !existing,
          note: existing ? null : `在 ${nodeType} 类型节点暂停`
        })
        await refreshTask(task.task.task_id)
        await loadTasks()
        notify(existing ? '断点已取消' : `已开启 ${nodeType} 断点`)
      })
    },
    [loadTasks, notify, refreshTask, run, task]
  )

  const loadInvocations = useCallback(async (): Promise<void> => {
    const taskId = taskIdRef.current
    if (invocationScope === 'task' && !taskId) {
      setInvocations([])
      return
    }
    setInvocationLoading(true)
    try {
      const result = await request('model.invocations.list', {
        task_id: invocationScope === 'task' ? taskId : null,
        limit: 500
      })
      setInvocations(result.invocations)
    } catch {
      // 调用记录加载失败不阻断主视图。
    } finally {
      setInvocationLoading(false)
    }
  }, [invocationScope])

  const toggleLogDrawer = useCallback((): void => {
    setLogDrawerOpen((open) => {
      const next = !open
      if (next) {
        void (async () => {
          try {
            const result = await request('runtime.logs.list', {
              limit: null,
              level: null
            })
            setLogs((current) => {
              const seen = new Set(result.logs.map((entry) => entry.log_id))
              return [
                ...result.logs,
                ...current.filter((entry) => !seen.has(entry.log_id))
              ].slice(-500)
            })
          } catch {
            // 日志加载失败不阻断主视图。
          }
        })()
        void loadInvocations()
      }
      return next
    })
  }, [loadInvocations, setLogDrawerOpen])

  useEffect(() => {
    if (!logDrawerOpen) {
      return
    }
    const timer = window.setTimeout(() => {
      void loadInvocations()
    }, 250)
    return () => window.clearTimeout(timer)
  }, [loadInvocations, logDrawerOpen, task?.task.updated_at, task?.task.task_id])

  /** 侧栏发起重命名：返回是否成功，由 Sidebar 决定是否收起输入框。 */
  const renameTask = useCallback(
    (taskId: string, title: string): Promise<boolean> =>
      run(async () => {
        await request('task.rename', { task_id: taskId, title })
        await loadTasks()
        if (taskIdRef.current === taskId) {
          await refreshTask(taskId)
        }
        notify('任务已重命名')
      }),
    [loadTasks, notify, refreshTask, run]
  )

  /** 侧栏已做二次确认，这里只负责真正删除并清理当前选中。 */
  const deleteTask = useCallback(
    async (taskId: string): Promise<void> => {
      await run(async () => {
        await request('task.delete', { task_id: taskId })
        if (taskIdRef.current === taskId) {
          taskIdRef.current = null
          setTask(null)
          setSelectedStepId(null)
          setPreview(null)
        }
        await loadTasks()
        notify('任务已删除')
      })
    },
    [loadTasks, notify, run]
  )

  const resumeNode = useCallback(
    async (node: TopologyNode, action: NodeResumeAction): Promise<void> => {
      if (!task) {
        return
      }
      if (!node.pause) {
        throw new Error('节点没有活动的暂停信息')
      }

      await run(async () => {
        await request('rpc.resume_node', {
          task_id: task.task.task_id,
          node_id: node.node_id,
          pause_id: node.pause?.pause_id ?? '',
          action
        })
        await refreshTask(task.task.task_id)
        await loadTasks()
        notify('审批结果已提交')
      })
    },
    [loadTasks, notify, refreshTask, run, task]
  )

  const forkStep = useCallback(
    async (stepId: string, overridePrompt: string | null): Promise<void> => {
      if (!task) {
        return
      }

      await run(async () => {
        await request('step.fork', {
          task_id: task.task.task_id,
          from_step_id: stepId,
          mode: 'retry',
          branch_name: null,
          parallel_branch_count: null,
          override_prompt: overridePrompt,
          override_context: null,
          override_model_route_id: null,
          note: 'UI 从此处分叉重试'
        })
        const detail = await request('task.get', {
          task_id: task.task.task_id
        })
        setTask(detail)
        setSelectedStepId(null)
        setPreview(null)
        setCollapsedNodes(new Set())
        setRightTab('diff')
        await loadTasks()
        notify('已创建分叉并排队')
      })
    },
    [loadTasks, notify, run, task]
  )

  const ping = useCallback((): void => {
    void run(async () => {
      const result = await request('runtime.ping', {})
      setLastPing(
        `${result.engine} · core ${result.core_version} · ${new Date(
          result.now
        ).toLocaleTimeString('zh-CN', { hour12: false })}`
      )
      notify(`Ping 成功 · ${result.engine}`)
    })
  }, [notify, run])

  const restartCore = useCallback((): void => {
    void run(async () => {
      const next = await window.agentApi.restartCore()
      setStatus(next)
      setHandshake(null)
      setTasks([])
      setTask(null)
      taskIdRef.current = null
      setSelectedStepId(null)
      setPreview(null)
      setCollapsedNodes(new Set())
      setLastPing(null)
      workspaceRef.current = null
    })
  }, [run])

  const toggleNode = useCallback((nodeId: string): void => {
    setCollapsedNodes((current) => {
      const next = new Set(current)
      if (next.has(nodeId)) {
        next.delete(nodeId)
      } else {
        next.add(nodeId)
      }
      return next
    })
  }, [])

  const currentHandshake = handshake ?? status?.handshake ?? null
  const viewTopology = preview?.topology ?? task?.topology ?? null
  const isHistorical = preview?.is_historical ?? false
  const taskTerminal =
    task !== null &&
    (task.task.status === 'completed' ||
      task.task.status === 'failed' ||
      task.task.status === 'cancelled')

  const modelOptions = useMemo<ThreadModelOption[]>(() => {
    if (!modelConfig) {
      return []
    }
    return modelConfig.routes
      .filter((route) => route.enabled)
      .map((route) => ({
        route_id: route.route_id,
        label: `${route.display_name} · ${route.model_id}`
      }))
  }, [modelConfig])

  const enabledBreakpoints =
    task?.breakpoints.filter((breakpoint) => breakpoint.enabled).length ?? 0

  const liveMetrics = useMemo(
    () => (task ? buildLiveMetrics(task, Date.now()) : null),
    [task]
  )

  // 阶段链：与任务卡片上的分段进度共用同一套映射，保证全界面状态一致。
  const stages = useMemo(
    () =>
      task
        ? buildStages(task.task.status, task.task.badges.pending_approvals)
        : [],
    [task]
  )

  return {
    // 数据
    status,
    handshake,
    tasks,
    threads,
    thread,
    task,
    modelConfig,
    setModelConfig,
    modelRouteId,
    providers,
    pluginRevision,
    logs,
    setLogs,
    runtime,
    invocations,
    invocationLoading,
    timelineLoading,
    liveStream,
    lastPing,
    // 选中与右栏
    selectedStepId,
    preview,
    collapsedNodes,
    rightTab,
    setRightTab,
    // 输入与策略
    prompt,
    setPrompt,
    permissionPolicy,
    setPermissionPolicy,
    // 反馈
    busy,
    error,
    dismissError,
    toast,
    notify,
    // 派生
    currentHandshake,
    viewTopology,
    isHistorical,
    taskTerminal,
    modelOptions,
    enabledBreakpoints,
    liveMetrics,
    stages,
    // 动作
    openTask,
    selectStep,
    backToLive,
    inspectNode,
    sendMessage,
    newThread,
    interruptThread,
    approveThreadItem,
    changeModelRoute,
    openArtifact,
    startTask,
    cancelTask,
    refreshTaskState,
    taskChanged,
    toggleBreakpoint,
    toggleLogDrawer,
    renameTask,
    deleteTask,
    resumeNode,
    forkStep,
    ping,
    restartCore,
    toggleNode
  }
}

export type AgentSession = ReturnType<typeof useAgentSession>
