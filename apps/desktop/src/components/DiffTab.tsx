import { useCallback, useEffect, useMemo, useState, type ReactElement } from 'react'
import type {
  Artifact,
  ArtifactRevision,
  ReviewComment,
  ReviewCommentSeverity,
  TaskDetail
} from '@agent-demo/protocol'
import {
  commentAnchorLabel,
  selectionLabel,
  toReviewAnchor,
  type LineSelection
} from '../lib/artifacts'
import { describeError, request } from '../lib/rpc'
import { formatRelativeTime } from '../lib/view-model'
import { DiffViewer } from './ArtifactReviewPanel'
import { Icon } from './icons'

interface DiffTabProps {
  task: TaskDetail | null
  onTaskChanged: () => Promise<void>
  onOpenArtifacts: () => void
}

interface DiffDetail {
  artifact: Artifact
  revision: ArtifactRevision
  comments: ReviewComment[]
}

const SEVERITY_LABEL: Record<ReviewCommentSeverity, string> = {
  note: '备注',
  issue: '问题',
  blocker: '阻断'
}

/** 取最新的 diff 产物；没有 code_diff 时退回最近更新的任意产物。 */
function pickDiffArtifact(artifacts: Artifact[]): Artifact | null {
  const diffs = artifacts
    .filter((artifact) => artifact.kind === 'code_diff')
    .sort((left, right) => right.updated_at.localeCompare(left.updated_at))
  return diffs[0] ?? null
}

/**
 * 右栏独立 Diff 面板：只做「看 diff + 落行级评论」，产物级的审查决策仍在产物面板。
 * 这样右栏可以常驻代码改动，而不必在产物列表里来回切换。
 */
export function DiffTab({
  task,
  onTaskChanged,
  onOpenArtifacts
}: DiffTabProps): ReactElement {
  const [detail, setDetail] = useState<DiffDetail | null>(null)
  const [selection, setSelection] = useState<LineSelection | null>(null)
  const [body, setBody] = useState('')
  const [severity, setSeverity] =
    useState<ReviewCommentSeverity>('issue')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [openCommentId, setOpenCommentId] = useState<string | null>(null)

  const diffArtifact = useMemo(
    () => (task ? pickDiffArtifact(task.artifacts) : null),
    [task]
  )

  const load = useCallback(async (): Promise<void> => {
    if (!diffArtifact) {
      setDetail(null)
      return
    }
    setLoading(true)
    setError(null)
    try {
      const next = await request('artifact.get', {
        artifact_id: diffArtifact.artifact_id,
        revision_id: null
      })
      setDetail({
        artifact: next.artifact,
        revision: next.revision,
        comments: next.comments
      })
    } catch (caught) {
      setError(describeError(caught))
    } finally {
      setLoading(false)
    }
  }, [diffArtifact])

  useEffect(() => {
    setSelection(null)
    setOpenCommentId(null)
    void load()
  }, [load])

  const handleAddComment = useCallback(async (): Promise<void> => {
    if (!detail || !selection || body.trim().length === 0) {
      return
    }
    setLoading(true)
    setError(null)
    try {
      await request('artifact.comment.create', {
        artifact_id: detail.artifact.artifact_id,
        revision_id: detail.revision.revision_id,
        anchor: toReviewAnchor(
          selection,
          detail.revision,
          detail.artifact.file_path
        ),
        body: body.trim(),
        severity
      })
      setBody('')
      setSelection(null)
      await load()
      await onTaskChanged()
    } catch (caught) {
      setError(describeError(caught))
    } finally {
      setLoading(false)
    }
  }, [body, detail, load, onTaskChanged, selection, severity])

  if (!task) {
    return (
      <div className="empty-state">
        <span className="empty-title">还没有选中线程</span>
        <span className="empty-hint">
          选中一条会话后，这里会跟随任务显示最新的代码改动与行级评论。
        </span>
      </div>
    )
  }

  if (!diffArtifact) {
    return (
      <div className="empty-state">
        <span className="empty-title">当前任务还没有 Diff 产物</span>
        <span className="empty-hint">
          Agent 执行写入类工具后会生成 code_diff 产物，届时这里会直接展示改动。
        </span>
        <button
          type="button"
          className="button button-ghost button-small"
          onClick={onOpenArtifacts}
        >
          打开产物审查
        </button>
      </div>
    )
  }

  const diff =
    detail && detail.revision.body.representation === 'diff'
      ? detail.revision.body.diff
      : null
  const comments = detail?.comments ?? []
  const openComments = comments.filter((comment) => comment.status === 'open')

  return (
    <div className="diff-tab">
      <div className="diff-tab-head">
        <span className="diff-tab-file mono">
          {diff?.file_path ?? diffArtifact.file_path ?? diffArtifact.title}
        </span>
        <span className="diff-tab-meta mono">
          rev {detail?.revision.revision_number ?? '—'} ·{' '}
          {openComments.length} 条未解决
        </span>
      </div>

      {error ? (
        <div className="inline-error" role="alert">
          {error}
        </div>
      ) : null}

      {diff ? (
        <div className="diff-tab-scroll">
          <DiffViewer
            diff={diff}
            selection={selection}
            comments={comments}
            focusedComment={
              comments.find((comment) => comment.comment_id === openCommentId) ??
              null
            }
            onSelect={setSelection}
          />
        </div>
      ) : (
        <div className="empty-state compact">
          {loading ? '正在读取 Diff…' : '该产物不是 Diff 形态，请在产物面板查看。'}
        </div>
      )}

      {selection ? (
        <div className="diff-composer">
          <div className="diff-composer-head">
            <span className="mono">{selectionLabel(selection)}</span>
            <span className="diff-composer-spacer" />
            <div className="seg" role="group" aria-label="评论级别">
              {(['note', 'issue', 'blocker'] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={severity === value}
                  onClick={() => setSeverity(value)}
                >
                  {SEVERITY_LABEL[value]}
                </button>
              ))}
            </div>
          </div>
          <textarea
            className="inp"
            rows={3}
            value={body}
            placeholder="针对选中行写评论，提交后 Agent 修订时会带上这段上下文"
            onChange={(event) => setBody(event.target.value)}
          />
          <div className="diff-composer-actions">
            <button
              type="button"
              className="button button-ghost button-small"
              onClick={() => setSelection(null)}
            >
              取消
            </button>
            <button
              type="button"
              className="button button-primary button-small"
              disabled={loading || body.trim().length === 0}
              onClick={() => void handleAddComment()}
            >
              添加评论
            </button>
          </div>
        </div>
      ) : null}

      {openComments.length > 0 ? (
        <div className="diff-comment-list">
          {openComments.map((comment) => (
            <button
              key={comment.comment_id}
              type="button"
              className={`diff-comment severity-${comment.severity} ${
                openCommentId === comment.comment_id ? 'diff-comment-active' : ''
              }`}
              onClick={() =>
                setOpenCommentId(
                  openCommentId === comment.comment_id
                    ? null
                    : comment.comment_id
                )
              }
            >
              <span className="diff-comment-head">
                <Icon name="alert" size={11} />
                <span className="mono">
                  {commentAnchorLabel(comment.anchor)}
                </span>
                <span className="diff-comment-time mono">
                  {formatRelativeTime(comment.created_at)}
                </span>
              </span>
              <span className="diff-comment-body">{comment.body}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}
