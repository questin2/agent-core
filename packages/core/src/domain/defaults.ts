import type { MockEngineOptions } from '@agent-demo/protocol'

export const DEFAULT_MOCK_OPTIONS: MockEngineOptions = {
  seed: null,
  step_delay_ms: 450,
  approval_mode: 'ask_all_writes',
  failure_rate: 0,
  parallel_branch_count: 2
}
