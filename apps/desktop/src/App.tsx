import { lazy, Suspense, type ReactElement } from 'react'
import { ProviderStrip } from './components/ProviderStrip'
import { RuntimeLogDrawer } from './components/RuntimeLogDrawer'
import { Sidebar } from './components/Sidebar'
import { StatusBar } from './components/StatusBar'
import { TaskHead } from './components/TaskHead'
import { ThreadConversation } from './components/ThreadConversation'
import { TopBar } from './components/TopBar'
import { FlowView } from './components/FlowView'
import { Icon } from './components/icons'
import { useAgentSession } from './session/use-agent-session'
import { useLayoutState } from './session/use-layout-state'

/**
 * 右栏与设置页按需加载：这两块加起来占了渲染层近一半体积，而首屏
 * 只有主线程对话在手，用户可能一整天都不打开 Diff。静态 import 会
 * 把它们钉进首屏 chunk，等于每次启动都付一遍解析/编译成本。
 * 拆出去之后首屏只留对话 + 侧栏，打开面板时再补一次本地文件读取（毫秒级）。
 */
const RightPanel = lazy(() =>
  import('./components/RightPanel').then((module) => ({
    default: module.RightPanel
  }))
)

const SettingsView = lazy(() =>
  import('./components/SettingsView').then((module) => ({
    default: module.SettingsView
  }))
)

/** 懒加载占位：保持面板宽度与底色，避免内容到位时整列横向跳一帧。 */
function PanelSkeleton(): ReactElement {
  return (
    <div
      className="right-panel right-panel-skeleton"
      aria-busy="true"
      aria-label="正在加载变更面板"
    >
      <span className="skeleton-line skeleton-line-wide" />
      <span className="skeleton-line" />
      <span className="skeleton-line skeleton-line-short" />
    </div>
  )
}

function SettingsSkeleton(): ReactElement {
  return (
    <div className="settings-view settings-skeleton" aria-busy="true" aria-label="正在加载设置">
      <span className="skeleton-line skeleton-line-short" />
      <span className="skeleton-line skeleton-line-wide" />
      <span className="skeleton-line" />
    </div>
  )
}

/**
 * 工作台外壳：只做两件事——把两层状态接起来，把各区域摆到位置上。
 *
 * 布局态（视图切换 / 面板 / 主题 / 抽屉）在 useLayoutState，
 * 会话数据与全部 RPC 动作在 useAgentSession，纯派生逻辑在 lib/app-view。
 * 这个文件不再持有 state、不发起请求、不写列表 JSX，改一处不必读两千行。
 */
export default function App(): ReactElement {
  const layout = useLayoutState()
  const session = useAgentSession(layout)

  const {
    status,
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
    selectedStepId,
    preview,
    collapsedNodes,
    rightTab,
    setRightTab,
    prompt,
    setPrompt,
    permissionPolicy,
    setPermissionPolicy,
    busy,
    error,
    dismissError,
    toast,
    notify,
    currentHandshake,
    viewTopology,
    isHistorical,
    taskTerminal,
    modelOptions,
    enabledBreakpoints,
    liveMetrics,
    stages,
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
  } = session

  return (
    <div
      className="app"
      data-panel={layout.panelOpen ? 'open' : 'closed'}
      data-sidebar={layout.sidebarCollapsed ? 'collapsed' : 'open'}
      aria-busy={busy}
    >
      <a className="skip-link" href="#main-column">
        跳到主内容
      </a>

      <TopBar
        status={status}
        handshake={currentHandshake}
        lastPing={lastPing}
        busy={busy}
        logCount={logs.length}
        theme={layout.theme}
        settingsOpen={layout.centerMode === 'settings'}
        panelOpen={layout.panelOpen}
        onToggleSidebar={() => layout.setSidebarCollapsed((current) => !current)}
        onPing={ping}
        onToggleLogs={toggleLogDrawer}
        onToggleTheme={layout.toggleTheme}
        onToggleSettings={() =>
          layout.setCenterMode((current) =>
            current === 'settings' ? 'chat' : 'settings'
          )
        }
        onTogglePanel={() => layout.setPanelOpen((current) => !current)}
      />

      {error ? (
        <div className="error-banner" role="alert">
          <span className="error-text">{error}</span>
          <button
            type="button"
            className="error-dismiss"
            aria-label="关闭错误提示"
            onClick={dismissError}
          >
            ×
          </button>
        </div>
      ) : null}

      {status && status.state !== 'ready' ? (
        <div
          className={`connection-banner connection-${status.state}`}
          role="status"
        >
          {status.state === 'crashed'
            ? 'Core 已断开，请点击右上角 Restart Core 重新启动。'
            : status.state === 'restarting'
              ? 'Core 正在重启，操作已暂停；恢复后会自动重新同步当前任务。'
              : status.state === 'stopped'
                ? 'Core 已停止，等待重新启动。'
                : '正在连接 Core…'}
          <button
            type="button"
            className="button button-ghost button-small"
            disabled={busy}
            onClick={restartCore}
          >
            Restart Core
          </button>
        </div>
      ) : null}

      <div className="workspace">
        <Sidebar
          threads={threads}
          tasks={tasks}
          task={task}
          metrics={liveMetrics}
          selectedStepId={selectedStepId}
          timelineLoading={timelineLoading}
          busy={busy}
          onNewThread={newThread}
          onOpenTask={openTask}
          onSelectStep={selectStep}
          onRenameTask={renameTask}
          onDeleteTask={deleteTask}
        />

        <main className="main" id="main-column">
          {layout.centerMode === 'settings' ? (
            <Suspense fallback={<SettingsSkeleton />}>
              <SettingsView
                workspaceRoot={currentHandshake?.workspace_root ?? null}
                engine={thread?.thread.engine ?? currentHandshake?.engine ?? 'mock'}
                modelConfig={modelConfig}
                onModelConfigChange={(next) => setModelConfig(next)}
                permissionPolicy={permissionPolicy}
                onPermissionPolicyChange={setPermissionPolicy}
                taskId={task?.task.task_id ?? null}
                runtimeStatus={runtime}
                providers={providers}
                logs={logs}
                pluginRevision={pluginRevision}
                notify={notify}
                theme={layout.theme}
                onThemeChange={layout.setTheme}
                uiScale={layout.uiScale}
                onUiScaleChange={layout.setUiScale}
                motion={layout.motionPreference}
                onMotionChange={layout.setMotionPreference}
                onOpenLogs={() => {
                  if (!layout.logDrawerOpen) {
                    toggleLogDrawer()
                  }
                }}
              />
            </Suspense>
          ) : (
            <>
              <TaskHead
                view={layout.centerView}
                thread={thread}
                task={task}
                preview={preview}
                isHistorical={isHistorical}
                taskTerminal={taskTerminal}
                enabledBreakpoints={enabledBreakpoints}
                busy={busy}
                onViewChange={layout.setCenterView}
                onToggleBreakpoint={toggleBreakpoint}
                onBackToLive={backToLive}
                onStart={startTask}
                onCancel={cancelTask}
                onRefresh={refreshTaskState}
              />

              <ProviderStrip snapshot={providers} />

              {layout.centerView === 'thread' ? (
                <ThreadConversation
                  detail={thread}
                  stream={liveStream}
                  busy={busy || status?.state !== 'ready'}
                  link={{
                    state: status?.state ?? 'connecting',
                    coreVersion: currentHandshake?.core_version ?? null,
                    workspaceRoot: currentHandshake?.workspace_root ?? null,
                    engine: currentHandshake?.engine ?? null,
                    lastLog: logs.at(-1)?.message ?? null
                  }}
                  draft={prompt}
                  onDraftChange={setPrompt}
                  onSubmit={sendMessage}
                  onInterrupt={interruptThread}
                  permissionPolicy={permissionPolicy}
                  onPermissionPolicyChange={setPermissionPolicy}
                  engine={thread?.thread.engine ?? currentHandshake?.engine ?? 'mock'}
                  modelOptions={modelOptions}
                  modelRouteId={modelRouteId}
                  onModelRouteChange={changeModelRoute}
                  onApprove={approveThreadItem}
                  onOpenArtifact={openArtifact}
                  onOpenDiff={() => {
                    layout.setPanelOpen(true)
                    setRightTab('diff')
                  }}
                />
              ) : (
                <FlowView
                  task={task}
                  topology={viewTopology}
                  stages={stages}
                  metrics={liveMetrics}
                  isHistorical={isHistorical}
                  busy={busy}
                  collapsedNodeIds={collapsedNodes}
                  stream={liveStream}
                  onToggleNode={toggleNode}
                  onToggleBreakpoint={toggleBreakpoint}
                  onResume={resumeNode}
                  onInspectNode={inspectNode}
                />
              )}
            </>
          )}
        </main>

        {layout.panelOpen ? (
          <Suspense fallback={<PanelSkeleton />}>
            <RightPanel
              task={task}
              tab={rightTab}
              onTabChange={setRightTab}
              busy={busy}
              preview={preview}
              logs={logs}
              stream={liveStream}
              running={
                task?.task.status === 'running' || task?.task.status === 'planning'
              }
              onFork={forkStep}
              onBackToLive={backToLive}
              onTaskChanged={taskChanged}
              onExpandLogs={() => {
                if (!layout.logDrawerOpen) {
                  toggleLogDrawer()
                }
              }}
              onClearLogs={() => setLogs([])}
              onClose={() => layout.setPanelOpen(false)}
              width={layout.panelWidth}
              onWidthChange={layout.setPanelWidth}
              onWidthCommit={layout.commitPanelWidth}
            />
          </Suspense>
        ) : (
          <button
            type="button"
            className="panel-rail"
            onClick={() => layout.setPanelOpen(true)}
            title="打开变更面板（Ctrl+J）"
            aria-label="打开变更面板"
          >
            <span aria-hidden="true">◧</span>
            <span className="panel-rail-label mono">变更</span>
          </button>
        )}
      </div>

      <StatusBar
        status={status}
        task={task}
        modelRouteId={modelRouteId}
        permissionPolicy={permissionPolicy}
        busy={busy}
        workspaceRoot={currentHandshake?.workspace_root ?? null}
        coreVersion={currentHandshake?.core_version ?? null}
      />

      {toast ? (
        <div
          key={toast.id}
          className={`toast toast-${toast.kind}${toast.leaving ? ' toast-leaving' : ''}`}
          role="status"
        >
          <Icon name={toast.kind === 'error' ? 'alert' : 'check'} size={13} />
          <span>{toast.text}</span>
        </div>
      ) : null}

      <RuntimeLogDrawer
        open={layout.logDrawerOpen}
        logs={logs}
        level={layout.logLevel}
        onLevelChange={layout.setLogLevel}
        invocations={invocations}
        invocationScope={layout.invocationScope}
        invocationLoading={invocationLoading}
        onInvocationScopeChange={layout.setInvocationScope}
        task={task}
        onClose={() => layout.setLogDrawerOpen(false)}
        onClear={() => setLogs([])}
      />
    </div>
  )
}
