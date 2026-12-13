export interface Migration {
  version: number
  name: string
  sql: string
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'init_core_schema',
    sql: `
      CREATE TABLE IF NOT EXISTS tasks (
        task_id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        status TEXT NOT NULL,
        workspace_root TEXT NOT NULL,
        permission_policy TEXT NOT NULL,
        active_branch_id TEXT NOT NULL,
        active_step_id TEXT NOT NULL,
        root_step_id TEXT NOT NULL,
        active_model_json TEXT,
        engine TEXT NOT NULL,
        mock_options_json TEXT NOT NULL,
        snapshot_revision INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_tasks_updated_at ON tasks(updated_at DESC);

      CREATE TABLE IF NOT EXISTS task_branches (
        branch_id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(task_id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        parent_branch_id TEXT,
        forked_from_step_id TEXT,
        parallel_group_id TEXT,
        head_step_id TEXT NOT NULL,
        status TEXT NOT NULL,
        created_reason TEXT NOT NULL,
        note TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_task_branches_task_id ON task_branches(task_id);

      CREATE TABLE IF NOT EXISTS steps (
        step_id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(task_id) ON DELETE CASCADE,
        parent_step_id TEXT,
        branch_id TEXT NOT NULL,
        fork_from_step_id TEXT,
        topology_node_id TEXT,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        status TEXT NOT NULL,
        state_snapshot_hash TEXT,
        messages_json TEXT NOT NULL,
        context_json TEXT NOT NULL,
        model_json TEXT,
        error_json TEXT,
        metrics_json TEXT,
        topology_snapshot_json TEXT,
        step_artifacts_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        started_at TEXT,
        completed_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_steps_task_id ON steps(task_id);
      CREATE INDEX IF NOT EXISTS idx_steps_parent_step_id ON steps(parent_step_id);
      CREATE INDEX IF NOT EXISTS idx_steps_branch_id ON steps(branch_id);

      CREATE TABLE IF NOT EXISTS topology_nodes (
        node_id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(task_id) ON DELETE CASCADE,
        branch_id TEXT NOT NULL,
        step_id TEXT NOT NULL,
        parent_node_id TEXT,
        node_type TEXT NOT NULL,
        status TEXT NOT NULL,
        title TEXT NOT NULL,
        summary TEXT,
        progress_json TEXT,
        pause_json TEXT,
        error_json TEXT,
        artifact_ids_json TEXT NOT NULL,
        agent_json TEXT,
        plan_json TEXT,
        tool_call_json TEXT,
        review_json TEXT,
        hook_json TEXT,
        model_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        started_at TEXT,
        completed_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_topology_nodes_task_branch
        ON topology_nodes(task_id, branch_id);

      CREATE TABLE IF NOT EXISTS topology_edges (
        edge_id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(task_id) ON DELETE CASCADE,
        from_node_id TEXT NOT NULL,
        to_node_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        label TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_topology_edges_task_id ON topology_edges(task_id);

      CREATE TABLE IF NOT EXISTS topology_events (
        event_id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(task_id) ON DELETE CASCADE,
        sequence INTEGER NOT NULL,
        branch_id TEXT NOT NULL,
        step_id TEXT NOT NULL,
        node_id TEXT NOT NULL,
        parent_node_id TEXT,
        node_type TEXT NOT NULL,
        status TEXT NOT NULL,
        kind TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        timestamp TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_topology_events_task_sequence
        ON topology_events(task_id, sequence);

      CREATE TABLE IF NOT EXISTS artifacts (
        artifact_id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(task_id) ON DELETE CASCADE,
        branch_id TEXT NOT NULL,
        step_id TEXT NOT NULL,
        node_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        file_path TEXT,
        language TEXT,
        origin TEXT NOT NULL,
        review_status TEXT NOT NULL,
        current_revision_id TEXT NOT NULL,
        revision_ids_json TEXT NOT NULL,
        tags_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_artifacts_task_branch ON artifacts(task_id, branch_id);

      CREATE TABLE IF NOT EXISTS artifact_revisions (
        revision_id TEXT PRIMARY KEY,
        artifact_id TEXT NOT NULL REFERENCES artifacts(artifact_id) ON DELETE CASCADE,
        revision_number INTEGER NOT NULL,
        parent_revision_id TEXT,
        created_by_step_id TEXT NOT NULL,
        title TEXT,
        summary TEXT,
        body_json TEXT NOT NULL,
        review_json TEXT NOT NULL,
        model_json TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_artifact_revisions_artifact_id
        ON artifact_revisions(artifact_id);

      CREATE TABLE IF NOT EXISTS review_comments (
        comment_id TEXT PRIMARY KEY,
        artifact_id TEXT NOT NULL REFERENCES artifacts(artifact_id) ON DELETE CASCADE,
        revision_id TEXT NOT NULL REFERENCES artifact_revisions(revision_id) ON DELETE CASCADE,
        anchor_json TEXT NOT NULL,
        body TEXT NOT NULL,
        author_json TEXT NOT NULL,
        status TEXT NOT NULL,
        severity TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_review_comments_artifact_revision
        ON review_comments(artifact_id, revision_id);

      CREATE TABLE IF NOT EXISTS review_replies (
        reply_id TEXT PRIMARY KEY,
        comment_id TEXT NOT NULL REFERENCES review_comments(comment_id) ON DELETE CASCADE,
        body TEXT NOT NULL,
        author_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_review_replies_comment_id ON review_replies(comment_id);

      CREATE TABLE IF NOT EXISTS artifact_submissions (
        submission_id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(task_id) ON DELETE CASCADE,
        artifact_id TEXT NOT NULL REFERENCES artifacts(artifact_id) ON DELETE CASCADE,
        revision_id TEXT NOT NULL,
        intent TEXT NOT NULL,
        comment_ids_json TEXT NOT NULL,
        comments_json TEXT NOT NULL,
        instruction TEXT,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        resulting_step_id TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_artifact_submissions_task_id
        ON artifact_submissions(task_id);

      CREATE TABLE IF NOT EXISTS pending_permissions (
        approval_id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(task_id) ON DELETE CASCADE,
        step_id TEXT NOT NULL,
        node_id TEXT NOT NULL,
        pause_id TEXT NOT NULL,
        action_json TEXT NOT NULL,
        policy TEXT NOT NULL,
        proposed_verdict TEXT NOT NULL,
        reason TEXT NOT NULL,
        preview_json TEXT,
        requested_at TEXT NOT NULL,
        expires_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_pending_permissions_task_id
        ON pending_permissions(task_id);

      CREATE TABLE IF NOT EXISTS approval_history (
        approval_id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(task_id) ON DELETE CASCADE,
        step_id TEXT NOT NULL,
        node_id TEXT NOT NULL,
        action_json TEXT NOT NULL,
        policy TEXT NOT NULL,
        verdict TEXT NOT NULL,
        decided_by TEXT NOT NULL,
        decided_at TEXT NOT NULL,
        modified_action_json TEXT,
        note TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_approval_history_task_id ON approval_history(task_id);

      CREATE TABLE IF NOT EXISTS breakpoints (
        breakpoint_id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(task_id) ON DELETE CASCADE,
        enabled INTEGER NOT NULL,
        target_json TEXT NOT NULL,
        note TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_breakpoints_task_id ON breakpoints(task_id);

      CREATE TABLE IF NOT EXISTS state_snapshots (
        snapshot_hash TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(task_id) ON DELETE CASCADE,
        step_id TEXT NOT NULL,
        branch_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        workspace_root TEXT NOT NULL,
        strategy TEXT NOT NULL,
        file_count INTEGER NOT NULL,
        total_bytes INTEGER NOT NULL,
        files_json TEXT NOT NULL,
        artifact_ids_json TEXT NOT NULL,
        note TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_state_snapshots_task_id ON state_snapshots(task_id);

      CREATE TABLE IF NOT EXISTS model_router_config (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        revision INTEGER NOT NULL,
        config_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS permission_config (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        config_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `
  },
  {
    version: 2,
    name: 'add_model_invocations',
    sql: `
      CREATE TABLE IF NOT EXISTS model_invocations (
        invocation_id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(task_id) ON DELETE CASCADE,
        step_id TEXT NOT NULL,
        node_id TEXT NOT NULL,
        route_id TEXT NOT NULL,
        provider_id TEXT NOT NULL,
        model_id TEXT NOT NULL,
        status TEXT NOT NULL,
        started_at TEXT NOT NULL,
        completed_at TEXT,
        usage_json TEXT,
        error_json TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_model_invocations_task_started
        ON model_invocations(task_id, started_at);
    `
  },
  {
    version: 3,
    name: 'add_file_approvals',
    sql: `
      CREATE TABLE IF NOT EXISTS file_approvals (
        approval_id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        file_path TEXT NOT NULL,
        artifact_id TEXT,
        revision_id TEXT,
        diff_stats_json TEXT,
        action_type TEXT NOT NULL,
        risk TEXT NOT NULL,
        reason TEXT NOT NULL,
        status TEXT NOT NULL,
        requested_by TEXT NOT NULL,
        requested_at TEXT NOT NULL,
        decided_at TEXT,
        decided_by TEXT,
        decision_note TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_file_approvals_task_file
        ON file_approvals(task_id, file_path);
      CREATE INDEX IF NOT EXISTS idx_file_approvals_status
        ON file_approvals(status, requested_at DESC);
    `
  },
  {
    version: 4,
    name: 'add_agent_session_id',
    sql: `
      ALTER TABLE tasks ADD COLUMN agent_session_id TEXT;
    `
  },
  {
    // MCP Server 配置、调用审计与 Arena 运行记录。
    // 三张表都以 JSON 列存主体，避免为协议演进反复改列；
    // 索引用在「按 Server / 按时间」两个真实查询路径上。
    version: 5,
    name: 'add_mcp_and_arena',
    sql: `
      CREATE TABLE IF NOT EXISTS mcp_servers (
        server_id TEXT PRIMARY KEY,
        config_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS mcp_calls (
        call_id TEXT PRIMARY KEY,
        server_id TEXT NOT NULL,
        tool_name TEXT NOT NULL,
        status TEXT NOT NULL,
        task_id TEXT,
        started_at TEXT NOT NULL,
        completed_at TEXT NOT NULL,
        latency_ms INTEGER NOT NULL,
        record_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_mcp_calls_server_started
        ON mcp_calls(server_id, started_at DESC);
      CREATE INDEX IF NOT EXISTS idx_mcp_calls_started
        ON mcp_calls(started_at DESC);

      CREATE TABLE IF NOT EXISTS arena_runs (
        run_id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        run_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_arena_runs_created
        ON arena_runs(created_at DESC);
    `
  }
]
