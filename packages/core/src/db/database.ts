import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import type { DatabaseSync as DatabaseSyncInstance } from 'node:sqlite'
import { MIGRATIONS } from './migrations'

// tsup/esbuild 会把静态 node:sqlite 导入重写为 sqlite，导致 Node 解析失败。
// 通过 createRequire + 变量模块名保留真实的 node:sqlite 说明符。
const nodeRequire = createRequire(import.meta.url)
const SQLITE_MODULE = 'node:sqlite'
const { DatabaseSync } = nodeRequire(SQLITE_MODULE) as typeof import('node:sqlite')

const MIGRATION_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at TEXT NOT NULL
  );
`

/**
 * node:sqlite 的薄封装：
 * - 自动建目录、开启外键与 WAL；
 * - 按版本执行不可变迁移；
 * - 提供显式事务。
 */
export class AppDatabase {
  readonly raw: DatabaseSyncInstance

  constructor(databasePath: string) {
    if (databasePath !== ':memory:') {
      mkdirSync(dirname(resolve(databasePath)), { recursive: true })
    }

    this.raw = new DatabaseSync(databasePath)
    this.raw.exec('PRAGMA foreign_keys = ON;')
    this.raw.exec('PRAGMA busy_timeout = 5000;')
    this.raw.exec('PRAGMA journal_mode = WAL;')
    this.migrate()
  }

  getSchemaVersion(): number {
    const row = this.raw
      .prepare('SELECT COALESCE(MAX(version), 0) AS version FROM schema_migrations')
      .get() as { version?: number } | undefined
    return row?.version ?? 0
  }

  transaction<T>(run: () => T): T {
    this.raw.exec('BEGIN IMMEDIATE;')
    try {
      const result = run()
      this.raw.exec('COMMIT;')
      return result
    } catch (error) {
      this.raw.exec('ROLLBACK;')
      throw error
    }
  }

  close(): void {
    this.raw.close()
  }

  private migrate(): void {
    this.raw.exec(MIGRATION_TABLE_SQL)
    const currentVersion = this.getSchemaVersion()

    for (const migration of MIGRATIONS) {
      if (migration.version <= currentVersion) {
        continue
      }

      this.transaction(() => {
        this.raw.exec(migration.sql)
        this.raw
          .prepare(
            'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)'
          )
          .run(migration.version, migration.name, new Date().toISOString())
      })

      process.stderr.write(
        `[core:db] applied migration ${migration.version} · ${migration.name}\n`
      )
    }
  }
}
