import { useEffect, useState, type ReactElement } from 'react'
import type {
  StepMessage,
  StepMessageContent,
  StepNode,
  StepStatePreview,
  TaskDetail
} from '@agent-demo/protocol'
import {
  branchColor,
  branchName,
  formatClock,
  statusLabel,
  stepKindLabel
} from '../lib/view-model'

interface StepInspectorProps {
  task: TaskDetail
  preview: StepStatePreview | null
  busy: boolean
  onFork: (stepId: string, overridePrompt: string | null) => Promise<void>
  onBackToLive: () => void
}

export function StepInspector({
  task,
  preview,
  busy,
  onFork,
  onBackToLive
}: StepInspectorProps): ReactElement {
  const step =
    preview?.step ??
    task.step_tree.steps[task.step_tree.active_step_id] ??
    task.step_tree.steps[task.step_tree.root_step_id] ??
    null

  const [forkPrompt, setForkPrompt] = useState('')

  useEffect(() => {
    setForkPrompt('')
  }, [step?.step_id])

  if (!step) {
    return (
      <div className="empty-state">
        选择左侧任意 Step 后，这里会显示消息、上下文与状态快照。
      </div>
    )
  }

  const isHistorical = preview?.is_historical ?? false
  const snapshot = preview?.snapshot ?? null
  const artifacts = preview?.artifacts ?? task.artifacts

  return (
    <div className="inspector">
      <div className="inspector-head">
        <div>
          <div className="inspector-kicker">
            <span
              className="branch-dot"
              style={{ background: branchColor(step.branch_id) }}
            />
            {branchName(task.step_tree, step.branch_id)}
            <span className="inspector-sep">/</span>
            {stepKindLabel(step.kind)}
          </div>
          <div className="inspector-title">{step.title}</div>
        </div>
        <div className="inspector-head-meta">
          <span className={`status-chip status-${step.status}`}>
            {statusLabel(step.status)}
          </span>
          {isHistorical ? (
            <button
              type="button"
              className="button button-ghost button-small"
              onClick={onBackToLive}
            >
              回到实时
            </button>
          ) : (
            <span className="chip chip-live">实时</span>
          )}
        </div>
      </div>

      {isHistorical ? (
        <div className="history-note">
          正在查看历史 Step 的只读快照。历史 Step 不会被改写；如需重试，请从下方分叉。
        </div>
      ) : null}

      <div className="inspector-scroll">
        <div className="inspector-meta-grid">
          <span>Step</span>
          <span className="mono">{step.step_id}</span>
          <span>开始</span>
          <span>{formatClock(step.started_at)}</span>
          <span>结束</span>
          <span>{formatClock(step.completed_at)}</span>
          <span>模型</span>
          <span>
            {step.model
              ? `${step.model.provider_name} · ${step.model.model_name}`
              : '—'}
          </span>
        </div>

        <section className="inspector-section">
          <div className="inspector-section-title">
            消息
            <span className="section-count">{step.messages.length}</span>
          </div>
          {step.messages.length === 0 ? (
            <div className="empty-state compact">该 Step 暂无消息。</div>
          ) : (
            <div className="message-list">
              {step.messages.map((message) => (
                <MessageCard key={message.message_id} message={message} />
              ))}
            </div>
          )}
        </section>

        {step.context.length > 0 ? (
          <section className="inspector-section">
            <div className="inspector-section-title">
              注入上下文
              <span className="section-count">{step.context.length}</span>
            </div>
            <div className="context-chips">
              {step.context.map((context) => (
                <span key={context.context_id} className="chip chip-context">
                  {context.source} · {context.label}
                </span>
              ))}
            </div>
          </section>
        ) : null}

        {step.error ? (
          <section className="inspector-section">
            <div className="inspector-section-title">错误</div>
            <div className="node-error">
              <span className="node-error-code">{step.error.code}</span>
              <span className="node-error-message">{step.error.message}</span>
            </div>
          </section>
        ) : null}

        <section className="inspector-section">
          <div className="inspector-section-title">
            状态快照
            {snapshot ? (
              <span className="section-count">{snapshot.file_count} files</span>
            ) : null}
          </div>
          {snapshot ? (
            <div className="snapshot-box">
              <div className="snapshot-meta mono">
                {snapshot.snapshot_hash.slice(0, 20)} · {snapshot.strategy}
              </div>
              <div className="snapshot-files">
                {snapshot.files.map((file) => (
                  <div key={file.path} className="snapshot-file">
                    <span className="snapshot-path mono">{file.path}</span>
                    <span className={`snapshot-change change-${file.change}`}>
                      {file.change}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="empty-state compact">
              该 Step 尚未完成，没有独立快照。
            </div>
          )}
        </section>

        <section className="inspector-section">
          <div className="inspector-section-title">
            可见产物
            <span className="section-count">{artifacts.length}</span>
          </div>
          {artifacts.length === 0 ? (
            <div className="empty-state compact">暂无产物。</div>
          ) : (
            <div className="artifact-list">
              {artifacts.map((artifact) => (
                <div key={artifact.artifact_id} className="artifact-row">
                  <span className="artifact-row-title">{artifact.title}</span>
                  <span className="artifact-row-meta mono">
                    {artifact.file_path ?? artifact.kind}
                  </span>
                  <span className={`status-chip status-${artifact.review_status}`}>
                    {artifact.review_status}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="inspector-section fork-section">
          <div className="inspector-section-title">从此处分叉</div>
          <div className="fork-hint">
            分叉会创建新分支并重新执行，历史 Step 保持不变。
          </div>
          <textarea
            className="textarea"
            rows={3}
            placeholder="可选：覆盖 Prompt 后重试"
            value={forkPrompt}
            onChange={(event) => setForkPrompt(event.target.value)}
          />
          <div className="button-row">
            <button
              type="button"
              className="button button-primary"
              disabled={busy || !(preview?.can_fork ?? true)}
              onClick={() =>
                void onFork(step.step_id, forkPrompt.trim() || null)
              }
            >
              从此处分叉重试
            </button>
          </div>
        </section>
      </div>
    </div>
  )
}

function MessageCard({ message }: { message: StepMessage }): ReactElement {
  return (
    <div className={`message message-role-${message.role}`}>
      <div className="message-head">
        <span className="message-role">{message.role}</span>
        <span className="message-time">{formatClock(message.created_at)}</span>
        {message.model ? (
          <span className="message-model">{message.model.model_name}</span>
        ) : null}
      </div>
      <div className="message-body">
        {message.content.map((part, index) => (
          <MessagePart key={index} part={part} />
        ))}
      </div>
    </div>
  )
}

function MessagePart({ part }: { part: StepMessageContent }): ReactElement {
  switch (part.type) {
    case 'text':
      return <p className="message-text">{part.text}</p>
    case 'image':
      return <span className="chip chip-context">图片 · {part.mime_type}</span>
    case 'context_ref':
      return <span className="chip chip-context">上下文 · {part.label}</span>
    case 'tool_call':
      return (
        <div className="message-tool">
          <span className="mono">
            {part.tool_name}({JSON.stringify(part.arguments)})
          </span>
        </div>
      )
    case 'tool_result':
      return (
        <div
          className={`message-tool ${part.ok ? 'tool-ok' : 'tool-failed'}`}
        >
          <span className="mono">
            {part.ok ? '工具成功' : '工具失败'} ·{' '}
            {JSON.stringify(part.output ?? part.error)}
          </span>
        </div>
      )
    case 'artifact_ref':
      return (
        <span className="chip chip-artifact">
          产物 · {part.artifact_id.slice(0, 12)}
        </span>
      )
  }
}
