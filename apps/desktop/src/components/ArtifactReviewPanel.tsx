import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactElement
} from 'react'
import type {
  Artifact,
  ArtifactRevision,
  ReviewComment,
  ReviewCommentSeverity,
  TaskDetail,
  UnifiedDiff
} from '@agent-demo/protocol'
import {
  buildDiffHunks,
  buildDiffSelection,
  buildDocumentSelection,
  commentAnchorLabel,
  diffCommentMarkers,
  documentCommentLines,
  documentLines,
  selectionLabel,
  toReviewAnchor,
  type DiffLineRef,
  type LineSelection
} from '../lib/artifacts'
import {
  foldDiffHunks,
  selectionHiddenByCollapse,
  summarizeFold,
  toggleAllHunks
} from '../lib/diff-fold'
import { formatRelativeTime } from '../lib/view-model'
import { request } from '../lib/rpc'
import { Icon } from './icons'

interface ArtifactReviewPanelProps {
  task: TaskDetail
  onTaskChanged: () => Promise<void>
}

interface ArtifactDetail {
  artifact: Artifact
  revision: ArtifactRevision
  comments: ReviewComment[]
}

function pickPreferredArtifact(artifacts: Artifact[]): Artifact | null {
  const codeDiffs = artifacts
    .filter((artifact) => artifact.kind === 'code_diff')
    .sort((left, right) => right.updated_at.localeCompare(left.updated_at))
  if (codeDiffs[0]) {
    return codeDiffs[0]
  }
  return (
    [...artifacts].sort((left, right) =>
      right.updated_at.localeCompare(left.updated_at)
    )[0] ?? null
  )
}

export function ArtifactReviewPanel({
  task,
  onTaskChanged
}: ArtifactReviewPanelProps): ReactElement {
  const artifacts = task.artifacts
  const [selectedArtifactId, setSelectedArtifactId] = useState<string | null>(
    artifacts[0]?.artifact_id ?? null
  )
  const [revisionId, setRevisionId] = useState<string | null>(null)
  const [detail, setDetail] = useState<ArtifactDetail | null>(null)
  const [selection, setSelection] = useState<LineSelection | null>(null)
  const [commentBody, setCommentBody] = useState('')
  const [severity, setSeverity] = useState<ReviewCommentSeverity>('issue')
  const [selectedCommentIds, setSelectedCommentIds] = useState<Set<string>>(
    new Set()
  )
  const [instruction, setInstruction] = useState('')
  const [refreshNonce, setRefreshNonce] = useState(0)
  const [mutating, setMutating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [focusedCommentId, setFocusedCommentId] = useState<string | null>(null)
  const [view, setView] = useState<'preview' | 'comments'>('preview')
  const loadedKeyRef = useRef<string | null>(null)
  const manualSelectionRef = useRef(false)

  const selectedArtifact =
    artifacts.find((artifact) => artifact.artifact_id === selectedArtifactId) ??
    null
  const artifactStamp = selectedArtifact?.updated_at ?? ''

  useEffect(() => {
    manualSelectionRef.current = false
    loadedKeyRef.current = null
    setFocusedCommentId(null)
    // 切换任务时清掉上一个任务的提示与视图，避免状态串场。
    setNotice(null)
    setError(null)
    setView('preview')
  }, [task.task.task_id])

  useEffect(() => {
    const preferred = pickPreferredArtifact(artifacts)
    if (!preferred) {
      setSelectedArtifactId(null)
      setDetail(null)
      return
    }

    if (
      !selectedArtifactId ||
      !artifacts.some((artifact) => artifact.artifact_id === selectedArtifactId)
    ) {
      manualSelectionRef.current = false
      setSelectedArtifactId(preferred.artifact_id)
      setRevisionId(null)
      return
    }

    if (
      !manualSelectionRef.current &&
      preferred.artifact_id !== selectedArtifactId
    ) {
      setSelectedArtifactId(preferred.artifact_id)
      setRevisionId(null)
    }
  }, [artifacts, selectedArtifactId])

  useEffect(() => {
    if (!selectedArtifactId) {
      setDetail(null)
      return
    }

    let cancelled = false
    void (async () => {
      try {
        const view = await request('artifact.get', {
          artifact_id: selectedArtifactId,
          revision_id: revisionId
        })
        if (!cancelled) {
          setDetail(view)
        }
      } catch (caught) {
        if (!cancelled) {
          setError(toMessage(caught))
        }
      }
    })()

    return () => {
      cancelled = true
    }
  }, [selectedArtifactId, revisionId, refreshNonce, artifactStamp])

  useEffect(() => {
    setSelection(null)
    setFocusedCommentId(null)
  }, [revisionId, selectedArtifactId])

  useEffect(() => {
    if (!detail) {
      return
    }
    const key = `${detail.artifact.artifact_id}:${detail.revision.revision_id}`
    if (loadedKeyRef.current === key) {
      return
    }
    loadedKeyRef.current = key
    setSelectedCommentIds(
      new Set(
        detail.comments
          .filter((comment) => comment.status === 'open')
          .map((comment) => comment.comment_id)
      )
    )
  }, [detail])

  const mutate = async (
    work: () => Promise<void>,
    successMessage?: string
  ): Promise<void> => {
    setMutating(true)
    setError(null)
    setNotice(null)
    try {
      await work()
      setRefreshNonce((value) => value + 1)
      await onTaskChanged()
      if (successMessage) {
        setNotice(successMessage)
      }
    } catch (caught) {
      setError(toMessage(caught))
    } finally {
      setMutating(false)
    }
  }

  const handleCreateComment = (): Promise<void> =>
    mutate(async () => {
      if (!detail || !selection) {
        return
      }
      if (!commentBody.trim()) {
        throw new Error('请输入评论内容')
      }
      const comment = await request('artifact.comment.create', {
        artifact_id: detail.artifact.artifact_id,
        revision_id: detail.revision.revision_id,
        anchor: toReviewAnchor(
          selection,
          detail.revision,
          detail.artifact.file_path
        ),
        body: commentBody.trim(),
        severity
      })
      setSelectedCommentIds((current) => new Set(current).add(comment.comment_id))
      setSelection(null)
      setCommentBody('')
    }, '评论已添加')

  const handleReply = (commentId: string, body: string): Promise<void> =>
    mutate(async () => {
      await request('artifact.comment.reply', {
        comment_id: commentId,
        body
      })
    })

  const handleResolve = (commentId: string): Promise<void> =>
    mutate(async () => {
      await request('artifact.comment.update', {
        comment_id: commentId,
        status: 'resolved'
      })
      setSelectedCommentIds((current) => {
        const next = new Set(current)
        next.delete(commentId)
        return next
      })
    }, '评论已解决')

  const handleDelete = (commentId: string): Promise<void> =>
    mutate(async () => {
      await request('artifact.comment.delete', {
        comment_id: commentId
      })
      setSelectedCommentIds((current) => {
        const next = new Set(current)
        next.delete(commentId)
        return next
      })
    }, '评论已删除')

  const handleDecide = (decision: 'approve' | 'reject'): Promise<void> =>
    mutate(async () => {
      if (!detail) {
        return
      }
      await request('artifact.review.decide', {
        artifact_id: detail.artifact.artifact_id,
        revision_id: detail.revision.revision_id,
        decision,
        note: null
      })
    }, decision === 'approve' ? '已批准该产物' : '已拒绝该产物')

  const handleSubmitReview = (): Promise<void> =>
    mutate(async () => {
      if (!detail) {
        return
      }
      const commentIds = [...selectedCommentIds]
      const result = await request('artifact.review.submit', {
        task_id: task.task.task_id,
        artifact_id: detail.artifact.artifact_id,
        revision_id: detail.revision.revision_id,
        comment_ids: commentIds.length > 0 ? commentIds : null,
        instruction: instruction.trim() || null,
        intent: 'revise'
      })
      setInstruction('')
      setSelectedCommentIds(new Set())
      setRevisionId(null)
      setNotice(`已打包评论并排队修订 Step：${result.queued_step_id}`)
    })

  const toggleCommentSelected = (commentId: string): void => {
    setSelectedCommentIds((current) => {
      const next = new Set(current)
      if (next.has(commentId)) {
        next.delete(commentId)
      } else {
        next.add(commentId)
      }
      return next
    })
  }

  if (artifacts.length === 0) {
    return (
      <div className="artifact-review">
        <div className="artifact-review-scroll">
          <div className="empty-state">
            <span className="empty-title">还没有可审查的产物</span>
            <span className="empty-hint">
              任务通过审批并生成 Diff 后，这里会出现可逐行评论、预览与批准的产物。
            </span>
          </div>
        </div>
      </div>
    )
  }

  const currentRevisionIndex = selectedArtifact
    ? selectedArtifact.revision_ids.indexOf(selectedArtifact.current_revision_id)
    : -1
  const isCurrentRevision =
    !selectedArtifact ||
    !detail ||
    detail.revision.revision_id === selectedArtifact.current_revision_id
  const openComments =
    detail?.comments.filter((comment) => comment.status === 'open') ?? []
  const focusedComment =
    detail?.comments.find(
      (comment) => comment.comment_id === focusedCommentId
    ) ?? null

  const handleFocusComment = (comment: ReviewComment): void => {
    setFocusedCommentId(comment.comment_id)
    const anchor = comment.anchor
    if (anchor.target === 'diff' && anchor.line_ids[0]) {
      const lineId = anchor.line_ids[0]
      window.requestAnimationFrame(() => {
        document
          .getElementById(`diff-line-${lineId}`)
          ?.scrollIntoView({ block: 'center', behavior: 'smooth' })
      })
      return
    }
    if (anchor.target === 'document') {
      const startLine = anchor.start_line
      window.requestAnimationFrame(() => {
        document
          .getElementById(`doc-line-${startLine}`)
          ?.scrollIntoView({ block: 'center', behavior: 'smooth' })
      })
    }
  }

  return (
    <div className="artifact-review">
      <section className="artifact-list-card" aria-label="运行产物">
        <header className="artifact-list-head">
          <span className="artifact-list-title">
            <Icon name="layers" size={12} />
            运行产物
          </span>
          <span className="section-count">{artifacts.length}</span>
        </header>
        <div className="artifact-list-scroll">
          {artifacts.map((artifact) => (
            <button
              key={artifact.artifact_id}
              type="button"
              className={`artifact-row ${
                artifact.artifact_id === selectedArtifactId
                  ? 'artifact-row-active'
                  : ''
              }`}
              onClick={() => {
                manualSelectionRef.current = true
                setSelectedArtifactId(artifact.artifact_id)
                setRevisionId(null)
                setView('preview')
              }}
            >
              <span className="artifact-row-icon">
                <Icon name="file" size={12} />
              </span>
              <span className="artifact-row-main">
                <span className="artifact-row-name mono">
                  {artifact.file_path ?? artifact.title}
                </span>
                <span className="artifact-row-sub mono">
                  {artifact.kind} · r{artifact.revision_ids.length} ·{' '}
                  {formatRelativeTime(artifact.updated_at)}
                </span>
              </span>
              <span className={`status-chip status-${artifact.review_status}`}>
                {artifact.review_status}
              </span>
            </button>
          ))}
        </div>
      </section>

      <div className="preview-tabs" role="tablist" aria-label="产物预览视图">
        <button
          type="button"
          role="tab"
          aria-selected={view === 'preview'}
          className={`preview-tab ${
            view === 'preview' ? 'preview-tab-active' : ''
          }`}
          onClick={() => setView('preview')}
        >
          <Icon name="file" size={12} />
          文件预览
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={view === 'comments'}
          className={`preview-tab ${
            view === 'comments' ? 'preview-tab-active' : ''
          }`}
          onClick={() => setView('comments')}
        >
          <Icon name="spark" size={12} />
          评论
          <span className="preview-tab-count">
            {detail?.comments.length ?? 0}
          </span>
        </button>
      </div>

      <div className="artifact-review-scroll">
        {error ? <div className="inline-error">{error}</div> : null}
        {notice ? <div className="inline-notice">{notice}</div> : null}

        {selectedArtifact && detail ? (
          <>
            <div className="artifact-detail-head">
              <div className="artifact-detail-title">
                {detail.artifact.title}
              </div>
              <div className="artifact-detail-meta mono">
                {detail.artifact.title !== detail.artifact.file_path &&
                detail.artifact.file_path
                  ? `${detail.artifact.file_path} · `
                  : ''}
                r{detail.revision.revision_number} · {detail.artifact.kind}
              </div>
              <div className="artifact-detail-actions">
                <label className="artifact-revision-select">
                  <span>版本</span>
                  <select
                    value={revisionId ?? ''}
                    onChange={(event) => {
                      setRevisionId(event.target.value || null)
                      setSelection(null)
                    }}
                  >
                    <option value="">
                      当前 r{currentRevisionIndex + 1}
                    </option>
                    {selectedArtifact.revision_ids.map((id, index) =>
                      id === selectedArtifact.current_revision_id ? null : (
                        <option key={id} value={id}>
                          r{index + 1}
                        </option>
                      )
                    )}
                  </select>
                </label>
                <span
                  className={`status-chip status-${detail.revision.review.status}`}
                >
                  {detail.revision.review.status}
                </span>
              </div>
            </div>

            {view === 'preview' ? (
              <>
                {detail.revision.body.representation === 'diff' ? (
                  <DiffViewer
                    diff={detail.revision.body.diff}
                    selection={selection}
                    comments={detail.comments}
                    focusedComment={focusedComment}
                    onSelect={setSelection}
                  />
                ) : detail.revision.body.representation === 'document' ? (
                  <DocumentViewer
                    revision={detail.revision}
                    selection={selection}
                    comments={detail.comments}
                    focusedComment={focusedComment}
                    onSelect={setSelection}
                  />
                ) : (
                  <div className="empty-state compact">
                    二进制 Artifact 暂不支持行级评论。
                  </div>
                )}

                {selection ? (
                  <div className="comment-composer">
                    <div className="comment-composer-head">
                      <span className="comment-anchor">
                        已选择 {selectionLabel(selection)}
                      </span>
                      <button
                        type="button"
                        className="button button-ghost button-small"
                        onClick={() => setSelection(null)}
                      >
                        取消选择
                      </button>
                    </div>
                    <textarea
                      className="textarea"
                      rows={3}
                      placeholder="描述问题或修改建议…"
                      value={commentBody}
                      onChange={(event) => setCommentBody(event.target.value)}
                    />
                    <div className="comment-composer-actions">
                      <select
                        value={severity}
                        onChange={(event) =>
                          setSeverity(
                            event.target.value as ReviewCommentSeverity
                          )
                        }
                      >
                        <option value="note">note</option>
                        <option value="issue">issue</option>
                        <option value="blocker">blocker</option>
                      </select>
                      <button
                        type="button"
                        className="button button-primary button-small"
                        disabled={mutating || commentBody.trim().length === 0}
                        onClick={() => void handleCreateComment()}
                      >
                        添加评论
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="selection-hint">
                    点击 Diff 行选择评论范围，Shift + 点击可跨行选择。
                  </div>
                )}
              </>
            ) : null}

            {view === 'comments' ? (
              <>
                <div className="comments-section">
                  <div className="comments-head">
                    <span>评论</span>
                    <span className="section-count">
                      {detail.comments.length}
                    </span>
                  </div>
                  {detail.comments.length === 0 ? (
                    <div className="empty-state compact">
                      还没有评论。切换到 Diff 视图，选择行范围后添加第一条批注。
                    </div>
                  ) : (
                    <div className="comment-list">
                      {detail.comments.map((comment) => (
                        <CommentThread
                          key={comment.comment_id}
                          comment={comment}
                          busy={mutating}
                          selected={selectedCommentIds.has(comment.comment_id)}
                          focused={focusedCommentId === comment.comment_id}
                          onToggleSelected={() =>
                            toggleCommentSelected(comment.comment_id)
                          }
                          onFocus={() => handleFocusComment(comment)}
                          onReply={handleReply}
                          onResolve={handleResolve}
                          onDelete={handleDelete}
                        />
                      ))}
                    </div>
                  )}
                </div>

                {openComments.length > 0 ? (
                  <div className="review-package">
                    <div className="comments-head">
                      <span>打包发回 Agent</span>
                      <span className="section-count">
                        {selectedCommentIds.size} / {openComments.length}
                      </span>
                    </div>
                    <textarea
                      className="textarea"
                      rows={3}
                      placeholder="可选：补充修订指令"
                      value={instruction}
                      onChange={(event) => setInstruction(event.target.value)}
                    />
                    <button
                      type="button"
                      className="button button-ghost"
                      disabled={mutating || selectedCommentIds.size === 0}
                      onClick={() => void handleSubmitReview()}
                    >
                      打包 {selectedCommentIds.size} 条评论并发起修订
                    </button>
                  </div>
                ) : null}
              </>
            ) : null}
          </>
        ) : (
          <div className="empty-state compact">正在加载 Artifact…</div>
        )}
      </div>

      {detail ? (
        <div className="review-decision">
          <span
            className={`status-chip status-${detail.revision.review.status}`}
          >
            {detail.revision.review.status}
          </span>
          {!isCurrentRevision ? (
            <span className="decision-hint">历史版本只读</span>
          ) : null}
          <span className="review-decision-spacer" />
          <button
            type="button"
            className="button button-danger button-small"
            disabled={mutating || !isCurrentRevision}
            onClick={() => void handleDecide('reject')}
          >
            拒绝
          </button>
          <button
            type="button"
            className="button button-primary button-small"
            disabled={mutating || !isCurrentRevision}
            onClick={() => void handleDecide('approve')}
          >
            批准产物
          </button>
        </div>
      ) : null}
    </div>
  )
}

/**
 * 行级 Diff 视图：产物面板与右侧独立 Diff 面板共用同一实现，
 * 保证「折叠范围、行选中、评论标记」三处行为完全一致。
 */
export function DiffViewer({
  diff,
  selection,
  comments,
  focusedComment,
  onSelect
}: {
  diff: UnifiedDiff
  selection: LineSelection | null
  comments: ReviewComment[]
  focusedComment: ReviewComment | null
  onSelect: (selection: LineSelection | null) => void
}): ReactElement {
  const hunks = useMemo(() => buildDiffHunks(diff), [diff])
  const [expandedHunkIds, setExpandedHunkIds] = useState<Set<string>>(new Set())

  // 切换文件或 revision 时回到默认折叠态，避免沿用上一个 Diff 的展开集合。
  useEffect(() => {
    setExpandedHunkIds(new Set())
  }, [diff.file_path, diff.hunks.length])

  const foldedHunks = useMemo(
    () => foldDiffHunks(hunks, expandedHunkIds),
    [hunks, expandedHunkIds]
  )
  const foldSummary = useMemo(() => summarizeFold(foldedHunks), [foldedHunks])

  const toggleHunk = (hunkId: string): void => {
    const next = new Set(expandedHunkIds)
    if (next.has(hunkId)) {
      next.delete(hunkId)
    } else {
      next.add(hunkId)
    }

    const target = foldDiffHunks(hunks, next).find(
      (hunk) => hunk.hunkId === hunkId
    )
    if (
      target &&
      selection?.target === 'diff' &&
      selection.hunkId === hunkId &&
      selectionHiddenByCollapse(selection.lineIds, target)
    ) {
      anchorRef.current = null
      onSelect(null)
    }
    setExpandedHunkIds(next)
  }

  const toggleAllFolds = (): void => {
    const next = toggleAllHunks(foldedHunks)
    if (next.size === 0 && selection?.target === 'diff') {
      anchorRef.current = null
      onSelect(null)
    }
    setExpandedHunkIds(next)
  }

  // 定位到某条评论时，先展开它所在的 hunk，再滚动到目标行。
  useEffect(() => {
    if (!focusedComment || focusedComment.anchor.target !== 'diff') {
      return
    }
    const hunkId = focusedComment.anchor.hunk_id
    if (hunkId) {
      setExpandedHunkIds((current) => {
        if (current.has(hunkId)) {
          return current
        }
        const next = new Set(current)
        next.add(hunkId)
        return next
      })
    }
    const lineId = focusedComment.anchor.line_ids[0]
    if (!lineId) {
      return
    }
    const raf = window.requestAnimationFrame(() => {
      document
        .getElementById(`diff-line-${lineId}`)
        ?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    })
    return () => window.cancelAnimationFrame(raf)
  }, [focusedComment, expandedHunkIds])
  const markers = useMemo(() => diffCommentMarkers(comments), [comments])
  const anchorRef = useRef<{ hunkId: string; index: number } | null>(null)
  const selectedIds = useMemo(
    () =>
      new Set(
        selection?.target === 'diff' ? selection.lineIds : []
      ),
    [selection]
  )
  const focusedIds = useMemo(
    () =>
      new Set(
        focusedComment?.anchor.target === 'diff'
          ? focusedComment.anchor.line_ids
          : []
      ),
    [focusedComment]
  )

  const handleLineClick = (
    hunkId: string,
    index: number,
    line: DiffLineRef,
    event: MouseEvent<HTMLButtonElement>
  ): void => {
    const hunk = hunks.find((item) => item.hunkId === hunkId)
    if (!hunk) {
      return
    }

    if (
      event.shiftKey &&
      anchorRef.current &&
      anchorRef.current.hunkId === hunkId
    ) {
      const start = Math.min(anchorRef.current.index, index)
      const end = Math.max(anchorRef.current.index, index)
      onSelect(buildDiffSelection(hunkId, hunk.lines.slice(start, end + 1)))
      return
    }

    anchorRef.current = { hunkId, index }
    onSelect(buildDiffSelection(hunkId, [line]))
  }

  return (
    <div className="diff-viewer">
      <div className="diff-viewer-head">
        <span className="mono">{diff.file_path}</span>
        <span className="diff-head-right">
          <span className="diff-stats">
            <span className="diff-add">+{diff.stats.additions}</span>
            <span className="diff-del">-{diff.stats.deletions}</span>
          </span>
          {foldSummary.collapsibleHunks > 0 ? (
            <span className="diff-fold-actions">
              <span className="diff-fold-count">
                {foldSummary.totalHidden > 0
                  ? `已折叠 ${foldSummary.totalHidden} 行`
                  : '已全部展开'}
              </span>
              <button
                type="button"
                className="button button-ghost button-small"
                onClick={toggleAllFolds}
              >
                {foldSummary.allExpanded ? '收起全部' : '展开全部'}
              </button>
            </span>
          ) : null}
        </span>
      </div>
      {foldedHunks.map((hunk) => (
        <div key={hunk.hunkId} className="diff-hunk">
          <div className="diff-hunk-header mono">
            <span>{hunk.header}</span>
            {hunk.hiddenCount > 0 ? (
              <span className="diff-fold-badge">-{hunk.hiddenCount} 行</span>
            ) : null}
          </div>
          {hunk.lines.map((line, index) => {
            const marker = markers.get(line.lineId)
            return (
              <button
                key={line.lineId}
                id={`diff-line-${line.lineId}`}
                type="button"
                className={`diff-line-row diff-${line.kind} ${
                  selectedIds.has(line.lineId) ? 'diff-line-selected' : ''
                } ${marker ? `diff-line-commented sev-${marker}` : ''} ${
                  focusedIds.has(line.lineId) ? 'diff-line-focused' : ''
                }`}
                onClick={(event) =>
                  handleLineClick(hunk.hunkId, index, line, event)
                }
              >
                <span className="diff-gutter">{line.oldNumber ?? ''}</span>
                <span className="diff-gutter">{line.newNumber ?? ''}</span>
                <span className="diff-line-mark">
                  {line.kind === 'addition'
                    ? '+'
                    : line.kind === 'deletion'
                      ? '-'
                      : ' '}
                </span>
                <span className="diff-line-code">{line.content}</span>
              </button>
            )
          })}
          {hunk.collapsible ? (
            <button
              type="button"
              className={`diff-fold-row ${hunk.expanded ? 'diff-fold-row-open' : ''}`}
              aria-expanded={hunk.expanded}
              onClick={() => toggleHunk(hunk.hunkId)}
            >
              <span>
                {hunk.expanded
                  ? '收起该段'
                  : `展开剩余 ${hunk.hiddenCount} 行`}
              </span>
              <span className="diff-fold-caret">▾</span>
            </button>
          ) : null}
        </div>
      ))}
    </div>
  )
}

function DocumentViewer({
  revision,
  selection,
  comments,
  focusedComment,
  onSelect
}: {
  revision: ArtifactRevision
  selection: LineSelection | null
  comments: ReviewComment[]
  focusedComment: ReviewComment | null
  onSelect: (selection: LineSelection | null) => void
}): ReactElement {
  const lines = useMemo(() => documentLines(revision), [revision])
  const markers = useMemo(() => documentCommentLines(comments), [comments])
  const anchorRef = useRef<number | null>(null)
  const selectedNumbers = useMemo(() => {
    if (selection?.target !== 'document') {
      return new Set<number>()
    }
    const numbers = new Set<number>()
    for (let line = selection.startLine; line <= selection.endLine; line += 1) {
      numbers.add(line)
    }
    return numbers
  }, [selection])
  const focusedNumbers = useMemo(() => {
    if (focusedComment?.anchor.target !== 'document') {
      return new Set<number>()
    }
    const numbers = new Set<number>()
    for (
      let line = focusedComment.anchor.start_line;
      line <= focusedComment.anchor.end_line;
      line += 1
    ) {
      numbers.add(line)
    }
    return numbers
  }, [focusedComment])

  const handleLineClick = (
    lineNumber: number,
    event: MouseEvent<HTMLButtonElement>
  ): void => {
    if (event.shiftKey && anchorRef.current !== null) {
      const start = Math.min(anchorRef.current, lineNumber)
      const end = Math.max(anchorRef.current, lineNumber)
      const range = lines.filter(
        (line) => line.number >= start && line.number <= end
      )
      onSelect(buildDocumentSelection(range))
      return
    }
    anchorRef.current = lineNumber
    const line = lines.find((item) => item.number === lineNumber)
    onSelect(line ? buildDocumentSelection([line]) : null)
  }

  return (
    <div className="doc-viewer">
      {lines.map((line) => {
        const marker = markers.get(line.number)
        return (
          <button
            key={line.number}
            id={`doc-line-${line.number}`}
            type="button"
            className={`doc-line-row ${
              selectedNumbers.has(line.number) ? 'doc-line-selected' : ''
            } ${marker ? `diff-line-commented sev-${marker}` : ''} ${
              focusedNumbers.has(line.number) ? 'diff-line-focused' : ''
            }`}
            onClick={(event) => handleLineClick(line.number, event)}
          >
            <span className="diff-gutter">{line.number}</span>
            <span className="doc-line-text">{line.text || ' '}</span>
          </button>
        )
      })}
    </div>
  )
}

function CommentThread({
  comment,
  busy,
  selected,
  focused,
  onToggleSelected,
  onFocus,
  onReply,
  onResolve,
  onDelete
}: {
  comment: ReviewComment
  busy: boolean
  selected: boolean
  focused: boolean
  onToggleSelected: () => void
  onFocus: () => void
  onReply: (commentId: string, body: string) => Promise<void>
  onResolve: (commentId: string) => Promise<void>
  onDelete: (commentId: string) => Promise<void>
}): ReactElement {
  const [replyOpen, setReplyOpen] = useState(false)
  const [replyDraft, setReplyDraft] = useState('')

  return (
    <div
      className={`comment-thread severity-${comment.severity} ${
        focused ? 'comment-thread-focused' : ''
      }`}
    >
      <div className="comment-head">
        {comment.status === 'open' ? (
          <input
            type="checkbox"
            checked={selected}
            onChange={onToggleSelected}
            title="打包该评论"
          />
        ) : (
          <span className="comment-status-dot" />
        )}
        <span className="comment-severity">{comment.severity}</span>
        <span
          className="comment-anchor mono"
          title="点击定位到对应代码行"
          role="button"
          tabIndex={0}
          onClick={onFocus}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              onFocus()
            }
          }}
        >
          {commentAnchorLabel(comment.anchor)}
        </span>
        <span className={`comment-status status-${comment.status}`}>
          {comment.status}
        </span>
      </div>

      <div
        className="comment-body"
        title="点击定位到对应代码行"
        onClick={onFocus}
      >
        {comment.body}
      </div>

      {comment.replies.length > 0 ? (
        <div className="comment-replies">
          {comment.replies.map((reply) => (
            <div key={reply.reply_id} className="comment-reply">
              <span className="comment-reply-author">
                {reply.author.display_name}
              </span>
              <span className="comment-reply-body">{reply.body}</span>
            </div>
          ))}
        </div>
      ) : null}

      <div className="comment-actions">
        <button
          type="button"
          className="button button-ghost button-small"
          disabled={busy}
          onClick={() => setReplyOpen((open) => !open)}
        >
          回复
        </button>
        {comment.status === 'open' ? (
          <button
            type="button"
            className="button button-ghost button-small"
            disabled={busy}
            onClick={() => void onResolve(comment.comment_id)}
          >
            解决
          </button>
        ) : null}
        <button
          type="button"
          className="button button-ghost button-small comment-delete"
          disabled={busy}
          onClick={() => void onDelete(comment.comment_id)}
        >
          删除
        </button>
      </div>

      {replyOpen ? (
        <div className="comment-reply-box">
          <textarea
            className="textarea"
            rows={2}
            value={replyDraft}
            onChange={(event) => setReplyDraft(event.target.value)}
            placeholder="回复该评论…"
          />
          <button
            type="button"
            className="button button-primary button-small"
            disabled={busy || replyDraft.trim().length === 0}
            onClick={() => {
              const body = replyDraft.trim()
              if (!body) {
                return
              }
              void onReply(comment.comment_id, body).then(() => {
                setReplyDraft('')
                setReplyOpen(false)
              })
            }}
          >
            发送回复
          </button>
        </div>
      ) : null}
    </div>
  )
}

function toMessage(caught: unknown): string {
  if (caught instanceof Error) {
    return caught.message
  }
  return String(caught)
}
