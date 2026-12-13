import type {
  ArtifactRevision,
  DiffLine,
  ReviewAnchor,
  ReviewComment,
  ReviewCommentSeverity,
  UnifiedDiff
} from '@agent-demo/protocol'

export interface DiffLineRef {
  lineId: string
  hunkId: string
  kind: DiffLine['kind']
  oldNumber: number | null
  newNumber: number | null
  content: string
}

export interface DiffHunkView {
  hunkId: string
  header: string
  lines: DiffLineRef[]
}

export interface DocumentLine {
  number: number
  text: string
}

export type LineSelection =
  | {
      target: 'diff'
      hunkId: string
      lineIds: string[]
      side: 'old' | 'new'
      startLine: number
      endLine: number
      text: string
    }
  | {
      target: 'document'
      lineIds: string[]
      startLine: number
      endLine: number
      text: string
    }

export function buildDiffHunks(diff: UnifiedDiff): DiffHunkView[] {
  return diff.hunks.map((hunk) => ({
    hunkId: hunk.hunk_id,
    header: hunk.header,
    lines: hunk.lines.map((line) => ({
      lineId: line.line_id,
      hunkId: hunk.hunk_id,
      kind: line.kind,
      oldNumber: line.old_line_number,
      newNumber: line.new_line_number,
      content: line.content
    }))
  }))
}

export function buildDiffSelection(
  hunkId: string,
  range: DiffLineRef[]
): LineSelection | null {
  if (range.length === 0) {
    return null
  }

  const useNewSide = range.some((line) => line.newNumber !== null)
  const side: 'old' | 'new' = useNewSide ? 'new' : 'old'
  const numbers = range
    .map((line) => (useNewSide ? line.newNumber : line.oldNumber))
    .filter((value): value is number => value !== null)

  if (numbers.length === 0) {
    return null
  }

  return {
    target: 'diff',
    hunkId,
    lineIds: range.map((line) => line.lineId),
    side,
    startLine: Math.min(...numbers),
    endLine: Math.max(...numbers),
    text: range.map((line) => line.content).join('\n')
  }
}

export function buildDocumentSelection(
  lines: DocumentLine[]
): LineSelection | null {
  if (lines.length === 0) {
    return null
  }
  return {
    target: 'document',
    lineIds: lines.map((line) => `doc:${line.number}`),
    startLine: Math.min(...lines.map((line) => line.number)),
    endLine: Math.max(...lines.map((line) => line.number)),
    text: lines.map((line) => line.text).join('\n')
  }
}

export function toReviewAnchor(
  selection: LineSelection,
  revision: ArtifactRevision,
  filePath: string | null
): ReviewAnchor {
  if (selection.target === 'diff') {
    const file =
      revision.body.representation === 'diff'
        ? revision.body.diff.file_path
        : (filePath ?? '')
    return {
      target: 'diff',
      file_path: file,
      hunk_id: selection.hunkId,
      side: selection.side,
      start_line: selection.startLine,
      end_line: selection.endLine,
      selected_text: selection.text,
      line_ids: selection.lineIds
    }
  }

  return {
    target: 'document',
    file_path: filePath,
    start_line: selection.startLine,
    end_line: selection.endLine,
    selected_text: selection.text
  }
}

export function selectionLabel(selection: LineSelection): string {
  return selection.target === 'diff'
    ? `第 ${selection.startLine}-${selection.endLine} 行 · ${selection.side}`
    : `第 ${selection.startLine}-${selection.endLine} 行`
}

export function commentAnchorLabel(anchor: ReviewAnchor): string {
  if (anchor.target === 'diff') {
    return `${anchor.file_path}:${anchor.start_line}-${anchor.end_line}`
  }
  if (anchor.target === 'document') {
    return `第 ${anchor.start_line}-${anchor.end_line} 行`
  }
  return anchor.file_path ?? '整个文件'
}

export function documentLines(revision: ArtifactRevision): DocumentLine[] {
  if (revision.body.representation !== 'document') {
    return []
  }
  return revision.body.content.text.split('\n').map((text, index) => ({
    number: index + 1,
    text
  }))
}

export function diffCommentMarkers(
  comments: ReviewComment[]
): Map<string, ReviewCommentSeverity> {
  const markers = new Map<string, ReviewCommentSeverity>()
  for (const comment of comments) {
    if (comment.anchor.target !== 'diff') {
      continue
    }
    for (const lineId of comment.anchor.line_ids) {
      markers.set(lineId, comment.severity)
    }
  }
  return markers
}

export function documentCommentLines(
  comments: ReviewComment[]
): Map<number, ReviewCommentSeverity> {
  const markers = new Map<number, ReviewCommentSeverity>()
  for (const comment of comments) {
    if (comment.anchor.target !== 'document') {
      continue
    }
    for (
      let line = comment.anchor.start_line;
      line <= comment.anchor.end_line;
      line += 1
    ) {
      markers.set(line, comment.severity)
    }
  }
  return markers
}
