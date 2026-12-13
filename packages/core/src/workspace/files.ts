import { promises as fs } from 'node:fs'
import path from 'node:path'
import type {
  WorkspaceFileResult,
  WorkspaceInfo,
  WorkspaceTreeEntry,
  WorkspaceTreeResult
} from '@agent-demo/protocol'

/** 命中该名单的目录不展开，仅以 ignored=true 的条目返回。 */
const IGNORED_DIRECTORIES = new Set([
  'node_modules',
  '.git',
  '.hg',
  '.svn',
  'dist',
  'build',
  'out',
  'coverage',
  '.next',
  '.nuxt',
  '.turbo',
  '.cache',
  '.venv',
  '__pycache__',
  'target'
])

const DEFAULT_MAX_BYTES = 512 * 1024
const DEFAULT_TREE_DEPTH = 2
const DEFAULT_TREE_LIMIT = 2000

const LANGUAGE_BY_EXTENSION: Record<string, string> = {
  '.ts': 'typescript',
  '.tsx': 'typescriptreact',
  '.js': 'javascript',
  '.jsx': 'javascriptreact',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.json': 'json',
  '.md': 'markdown',
  '.yml': 'yaml',
  '.yaml': 'yaml',
  '.css': 'css',
  '.scss': 'scss',
  '.html': 'html',
  '.py': 'python',
  '.rs': 'rust',
  '.go': 'go',
  '.java': 'java',
  '.sql': 'sql',
  '.sh': 'shellscript',
  '.toml': 'toml'
}

/** 不允许访问工作区之外的路径时抛出，由引擎映射为 invalidParams。 */
export class WorkspacePathError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WorkspacePathError'
  }
}

/** 把外部传入的相对路径归一化，拒绝绝对路径与 `..` 越界。 */
export function normalizeRelativePath(input: string): string {
  const normalized = input.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '')
  if (normalized === '') {
    return ''
  }
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) {
    throw new WorkspacePathError('只接受相对工作区根目录的路径')
  }
  const segments = normalized.split('/')
  if (segments.includes('..')) {
    throw new WorkspacePathError('不允许访问工作区根目录之外的路径')
  }
  return segments.filter((segment) => segment !== '.' && segment !== '').join('/')
}

/**
 * 解析并校验真实路径：先用 realpath 消解符号链接，再确认仍位于工作区根目录内，
 * 避免通过 symlink 绕过路径检查。
 */
async function resolveInsideWorkspace(root: string, relative: string): Promise<string> {
  const realRoot = await fs.realpath(root).catch(() => path.resolve(root))
  const safeRelative = normalizeRelativePath(relative)
  const target = path.resolve(realRoot, safeRelative)
  const realTarget = await fs.realpath(target)
  const rootPrefix = realRoot.endsWith(path.sep) ? realRoot : realRoot + path.sep
  if (realTarget !== realRoot && !realTarget.startsWith(rootPrefix)) {
    throw new WorkspacePathError('不允许访问工作区根目录之外的路径')
  }
  return realTarget
}

async function readGitBranch(realRoot: string): Promise<string | null> {
  try {
    const head = await fs.readFile(path.join(realRoot, '.git', 'HEAD'), 'utf8')
    const match = head.match(/^ref:\s*refs\/heads\/(.+)$/m)
    return match?.[1]?.trim() ?? null
  } catch {
    return null
  }
}

export async function describeWorkspace(root: string): Promise<WorkspaceInfo> {
  const exists = await fs
    .stat(root)
    .then((stat) => stat.isDirectory())
    .catch(() => false)
  const realRoot = exists ? await fs.realpath(root).catch(() => path.resolve(root)) : root
  const gitBranch = exists ? await readGitBranch(realRoot) : null
  return {
    root: exists ? realRoot : root,
    name: path.basename(realRoot),
    exists,
    is_git_repo: gitBranch !== null,
    git_branch: gitBranch,
    captured_at: new Date().toISOString()
  }
}

export interface ReadTreeOptions {
  path: string | null
  depth: number | null
  limit: number | null
  includeFiles: boolean
}

/** 广度优先遍历文件树，受 depth 与 limit 双重约束，忽略目录不展开。 */
export async function readWorkspaceTree(
  root: string,
  options: ReadTreeOptions
): Promise<WorkspaceTreeResult> {
  const maxDepth = options.depth ?? DEFAULT_TREE_DEPTH
  const limit = options.limit ?? DEFAULT_TREE_LIMIT
  const startAbsolute = await resolveInsideWorkspace(root, options.path ?? '')
  const startRelative = normalizeRelativePath(options.path ?? '')

  const entries: WorkspaceTreeEntry[] = []
  const queue: Array<{ absolute: string; relative: string; depth: number }> = [
    { absolute: startAbsolute, relative: startRelative, depth: 1 }
  ]
  let scanned = 0
  let truncated = false

  while (queue.length > 0) {
    const current = queue.shift()
    if (!current) {
      break
    }
    let dirents
    try {
      dirents = await fs.readdir(current.absolute, { withFileTypes: true })
    } catch {
      continue
    }
    scanned += dirents.length
    const sorted = [...dirents].sort((left, right) => {
      if (left.isDirectory() !== right.isDirectory()) {
        return left.isDirectory() ? -1 : 1
      }
      return left.name.localeCompare(right.name)
    })

    for (const dirent of sorted) {
      if (entries.length >= limit) {
        truncated = true
        break
      }
      const relative = current.relative
        ? `${current.relative}/${dirent.name}`
        : dirent.name
      const isDirectory = dirent.isDirectory()
      if (!isDirectory && !options.includeFiles) {
        continue
      }
      const ignored = isDirectory && IGNORED_DIRECTORIES.has(dirent.name)
      const absolute = path.join(current.absolute, dirent.name)
      let size: number | null = null
      if (!isDirectory) {
        size = await fs.stat(absolute).then((stat) => stat.size).catch(() => null)
      }

      entries.push({
        path: relative,
        name: dirent.name,
        kind: isDirectory ? 'directory' : 'file',
        depth: current.depth,
        size,
        child_count: null,
        ignored
      })

      if (isDirectory && !ignored && current.depth < maxDepth) {
        queue.push({ absolute, relative, depth: current.depth + 1 })
      }
    }

    if (truncated) {
      break
    }
  }

  // 目录的子项数量按已收集条目回填，避免二次遍历。
  const childCounts = new Map<string, number>()
  for (const entry of entries) {
    const slash = entry.path.lastIndexOf('/')
    if (slash > 0) {
      const parent = entry.path.slice(0, slash)
      childCounts.set(parent, (childCounts.get(parent) ?? 0) + 1)
    }
  }
  for (const entry of entries) {
    if (entry.kind === 'directory') {
      entry.child_count = childCounts.get(entry.path) ?? 0
    }
  }

  return { root, entries, truncated, scanned }
}

function detectLanguage(filePath: string): string | null {
  const extension = path.extname(filePath).toLowerCase()
  return LANGUAGE_BY_EXTENSION[extension] ?? null
}

/** 判断是否为二进制：采样前 8KB，出现 NUL 即视为二进制。 */
function looksBinary(buffer: Buffer): boolean {
  const sample = buffer.subarray(0, 8192)
  return sample.includes(0)
}

export async function readWorkspaceFile(
  root: string,
  relativePath: string,
  maxBytes: number | null
): Promise<WorkspaceFileResult> {
  const absolute = await resolveInsideWorkspace(root, relativePath)
  const stat = await fs.stat(absolute)
  if (!stat.isFile()) {
    throw new WorkspacePathError('目标路径不是文件')
  }

  const budget = maxBytes ?? DEFAULT_MAX_BYTES
  const truncated = stat.size > budget
  const handle = await fs.open(absolute, 'r')
  let buffer: Buffer
  try {
    const length = Math.min(stat.size, budget)
    buffer = Buffer.alloc(length)
    await handle.read(buffer, 0, length, 0)
  } finally {
    await handle.close()
  }

  const binary = looksBinary(buffer)
  const safeRelative = normalizeRelativePath(relativePath)
  return {
    root,
    path: safeRelative,
    size: stat.size,
    encoding: binary ? 'binary' : 'utf8',
    language: detectLanguage(safeRelative),
    content: binary ? null : buffer.toString('utf8'),
    truncated,
    modified_at: stat.mtime.toISOString()
  }
}
