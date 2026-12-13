/**
 * BootReadout · 连接期自检读数
 *
 * 思路来自 GitSquared/edex-ui 的开机画面（GPL-3.0）：居左下、等宽字体、
 * 逐行点线对齐的自检表。因许可不兼容，**未复制任何代码**，这里按原理
 * 重写，并且刻意只显示**真实可达**的握手事实——不做定时器逐条点亮，
 * 也不伪造「检查中→通过」的进度，拿不到值就显示未就绪。
 *
 * 数据来源：Main 进程的握手结果与桥接状态，都是已经存在的状态。
 */

import type { ReactElement } from 'react'

interface BootReadoutProps {
  /** 桥接状态字符串，来自 agentApi.status */
  linkState: string
  /** 握手版本号，未握手为 null */
  coreVersion: string | null
  /** 工作区根目录，未握手为 null */
  workspaceRoot: string | null
  /** 引擎标识，未握手为 null */
  engine: string | null
  /** 最近一条运行时日志，用于占据最后一行 */
  lastLog: string | null
}

interface Row {
  key: string
  label: string
  value: string | null
}

/** 路径太长会撑破读数行，保留尾部 */
function tailPath(value: string, keep = 34): string {
  if (value.length <= keep) {
    return value
  }
  return `…${value.slice(-keep)}`
}

export function BootReadout({
  linkState,
  coreVersion,
  workspaceRoot,
  engine,
  lastLog
}: BootReadoutProps): ReactElement {
  const ready = linkState === 'ready'
  const rows: Row[] = [
    { key: 'link', label: 'LINK', value: linkState },
    { key: 'core', label: 'CORE', value: coreVersion },
    { key: 'ws', label: 'WORKSPACE', value: workspaceRoot },
    { key: 'engine', label: 'ENGINE', value: engine }
  ]

  return (
    <div className="boot-readout mono" role="status" aria-live="polite">
      <span className="boot-head">
        SELF-CHECK
        <span className="boot-head-state" data-ready={ready ? 'true' : 'false'}>
          {ready ? 'PASS' : 'RESOLVING'}
        </span>
      </span>
      {rows.map((row) => (
        <span className="boot-row" key={row.key}>
          <span className="boot-key">{row.label}</span>
          <span className="boot-dots" aria-hidden="true" />
          <span className="boot-val" data-set={row.value ? 'true' : 'false'}>
            {row.value ? (row.key === 'ws' ? tailPath(row.value) : row.value) : '未就绪'}
          </span>
        </span>
      ))}
      {lastLog ? (
        <span className="boot-tail">
          <span className="boot-caret" aria-hidden="true" />
          {lastLog}
        </span>
      ) : null}
    </div>
  )
}
