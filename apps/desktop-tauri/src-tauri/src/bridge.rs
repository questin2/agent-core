//! Core 子进程桥。
//!
//! 与 Electron 版 `electron/core-bridge.ts` 对齐的三件事：
//! 1. 用 `Content-Length: N\r\n\r\n` 分帧的 JSON-RPC 2.0（vscode-jsonrpc 的线上格式）；
//! 2. `core.ready` 通知到达后，用本地 Bearer Token 调 `auth.authenticate`，成功才算 ready；
//! 3. 对渲染层只暴露 `{ ok, result } | { ok: false, error }` 信封，不透传底层错误。
//!
//! 差异（spike 范围）：
//! - 密钥仓库走「unavailable」占位，不接 Windows Credential Manager；
//! - 崩溃自动重试次数为 0，只上报 crashed，交给用户手动重启。

use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, Command};
use tokio::sync::{oneshot, Mutex};

/// 进程启动时刻：所有启动耗时都以它为 0 点，日志与指标共用。
pub static BOOT: OnceLock<Instant> = OnceLock::new();

/// 与 `shared/rpc-envelope.ts` 的默认超时保持一致。
const DEFAULT_TIMEOUT: Duration = Duration::from_secs(15);

fn request_timeout(method: &str) -> Duration {
    match method {
        // 与 REQUEST_TIMEOUT_OVERRIDES 逐条对齐，避免 Rust 侧先于 UI 失败。
        "model.testConnection" => Duration::from_secs(65),
        "plugin.benchmark" => Duration::from_secs(120),
        "plugin.codegen" => Duration::from_secs(90),
        "task.create" | "task.start" | "task.retry" => Duration::from_secs(30),
        _ => DEFAULT_TIMEOUT,
    }
}

pub fn boot_elapsed_ms() -> u128 {
    BOOT.get().map(|t| t.elapsed().as_millis()).unwrap_or(0)
}

/// 打点到 stderr 和 `<data_dir>/spike-boot.log`，用于量冷启动。
pub fn log_boot(label: &str) {
    let line = format!("[spike] {label} at {}ms", boot_elapsed_ms());
    eprintln!("{line}");
    append_line("spike-boot.log", &line);
}

/// GUI 子系统下 eprintln 是黑洞，关键日志必须同时落盘，否则线上问题没法查。
pub fn append_line(file: &str, line: &str) {
    if let Ok(dir) = std::env::var("AGENT_SPIKE_LOG_DIR") {
        let path = Path::new(&dir).join(file);
        if let Ok(mut handle) = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(path)
        {
            use std::io::Write;
            let _ = writeln!(handle, "{line}");
        }
    }
}

#[derive(Clone, Serialize)]
pub struct CoreStatus {
    pub state: String,
    pub pid: Option<u32>,
    pub restart_attempts: u32,
    pub last_error: Option<String>,
    pub handshake: Option<Value>,
}

impl Default for CoreStatus {
    fn default() -> Self {
        Self {
            state: "stopped".into(),
            pid: None,
            restart_attempts: 0,
            last_error: None,
            handshake: None,
        }
    }
}

#[derive(Clone, Serialize)]
pub struct SecretStatus {
    pub available: bool,
    pub backend: String,
    pub provider_ids: Vec<String>,
}

pub fn secret_unavailable() -> SecretStatus {
    SecretStatus {
        available: false,
        backend: "unavailable".into(),
        provider_ids: Vec::new(),
    }
}

struct RpcFailure {    code: i64,
    message: String,
    reason: Option<String>,
    data: Value,
}

impl RpcFailure {
    fn transport(message: impl Into<String>, reason: &str) -> Self {
        Self {
            code: -32000,
            message: message.into(),
            reason: Some(reason.into()),
            data: Value::Null,
        }
    }
}

struct Inner {
    child: Option<Child>,
    stdin: Option<ChildStdin>,
    pending: HashMap<u64, oneshot::Sender<Result<Value, RpcFailure>>>,
    status: CoreStatus,
    handshake: Option<Value>,
    token: String,
    attempts: u32,
    core_entry: PathBuf,
    core_cwd: PathBuf,
    workspace: PathBuf,
    data_dir: PathBuf,
}

pub struct Bridge {
    app: AppHandle,
    inner: Mutex<Inner>,
    next_id: AtomicU64,
}

impl Bridge {
    pub fn new(app: AppHandle) -> Self {
        let data_dir = app
            .path()
            .app_data_dir()
            .unwrap_or_else(|_| PathBuf::from("."));
        let _ = std::fs::create_dir_all(&data_dir);
        let token = load_or_create_token(&data_dir);
        let repo = repo_root();

        Self {
            app,
            inner: Mutex::new(Inner {
                child: None,
                stdin: None,
                pending: HashMap::new(),
                status: CoreStatus::default(),
                handshake: None,
                token,
                attempts: 0,
                core_entry: repo.join("packages").join("core").join("dist").join("index.js"),
                core_cwd: repo.clone(),
                workspace: std::env::var("AGENT_WORKSPACE_ROOT")
                    .map(PathBuf::from)
                    .unwrap_or(repo),
                data_dir,
            }),
            next_id: AtomicU64::new(1),
        }
    }

    /// 拉起 Core 子进程，并把 stdout/stderr/退出全部接上。
    pub async fn start(self: &Arc<Self>) -> Result<(), String> {
        let (entry, cwd, workspace, data_dir, token) = {
            let inner = self.inner.lock().await;
            (
                inner.core_entry.clone(),
                inner.core_cwd.clone(),
                inner.workspace.clone(),
                inner.data_dir.clone(),
                inner.token.clone(),
            )
        };

        if !entry.exists() {
            return Err(format!(
                "Core 入口不存在：{}（先执行 pnpm --filter @agent-demo/core build）",
                entry.display()
            ));
        }

        let mut command = Command::new(node_exe());
        command
            .arg(&entry)
            .current_dir(&cwd)
            .env("AGENT_CORE_WORKSPACE", &workspace)
            .env("AGENT_CORE_DATA_DIR", &data_dir)
            .env("AGENT_CORE_AUTH_TOKEN", &token)
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .kill_on_drop(true);

        // GUI 进程拉起控制台程序时，node 会自己新建一个隐藏控制台；
        // 那个控制台一被关掉就会给 node 发 CTRL_CLOSE，表现为 0xc000013a 秒退。
        // CREATE_NO_WINDOW 让它根本不建控制台。
        #[cfg(windows)]
        {
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            command.creation_flags(CREATE_NO_WINDOW);
        }

        let mut child = command
            .spawn()
            .map_err(|err| format!("拉起 Core 失败：{err}"))?;

        let pid = child.id();
        let stdout = child.stdout.take().ok_or("Core stdout 不可用")?;
        let stderr = child.stderr.take().ok_or("Core stderr 不可用")?;
        let stdin = child.stdin.take().ok_or("Core stdin 不可用")?;

        {
            let mut inner = self.inner.lock().await;
            inner.stdin = Some(stdin);
            inner.child = Some(child);
            inner.status = CoreStatus {
                state: "starting".into(),
                pid,
                restart_attempts: inner.attempts,
                last_error: None,
                handshake: None,
            };
        }
        self.emit_status().await;
        log_boot("core_spawned");
        append_line(
            "spike-boot.log",
            &format!("[spike] core_pid={pid:?}"),
        );

        self.pump_stderr(stderr);
        self.spawn_reader(stdout);
        self.spawn_exit_watcher();
        Ok(())
    }

    pub async fn restart(self: &Arc<Self>) -> CoreStatus {        self.stop().await;
        {
            let mut inner = self.inner.lock().await;
            inner.attempts += 1;
            inner.handshake = None;
            inner.status = CoreStatus {
                state: "restarting".into(),
                pid: None,
                restart_attempts: inner.attempts,
                last_error: None,
                handshake: None,
            };
        }
        self.emit_status().await;

        if let Err(err) = self.start().await {
            let status = {
                let inner = self.inner.lock().await;
                CoreStatus {
                    state: "crashed".into(),
                    pid: None,
                    restart_attempts: inner.attempts,
                    last_error: Some(err),
                    handshake: None,
                }
            };
            self.set_status(status).await;
        }
        self.current_status().await
    }

    pub async fn current_status(&self) -> CoreStatus {
        self.inner.lock().await.status.clone()
    }

    /// 拉起失败时由入口层调用：只改状态并广播，不吞掉原始错误文本。
    pub async fn report_failure(&self, status: CoreStatus) {
        self.set_status(status).await;
    }

    /// 渲染层唯一的请求入口：永远返回信封，不向 JS 抛异常。
    pub async fn request(&self, method: &str, params: Value) -> Value {
        match self
            .request_with_timeout(method, params, request_timeout(method))
            .await
        {
            Ok(result) => json!({ "ok": true, "result": result }),
            Err(err) => json!({
                "ok": false,
                "error": {
                    "code": err.code,
                    "message": err.message,
                    "reason": err.reason,
                    "data": err.data,
                }
            }),
        }
    }

    async fn request_with_timeout(
        &self,
        method: &str,
        params: Value,
        timeout: Duration,
    ) -> Result<Value, RpcFailure> {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = oneshot::channel();

        {
            let mut guard = self.inner.lock().await;
            // 解构 guard 才能在持有 stdin 可变借用的同时操作 pending：
            // 直接写 `inner.stdin` 会经 DerefMut 借走整个 guard。
            let Inner {
                stdin, pending, ..
            } = &mut *guard;

            let payload = json!({
                "jsonrpc": "2.0",
                "id": id,
                "method": method,
                "params": params,
            });
            let body = serde_json::to_vec(&payload).unwrap_or_default();
            let mut frame = format!("Content-Length: {}\r\n\r\n", body.len()).into_bytes();
            frame.extend_from_slice(&body);

            let Some(stdin) = stdin.as_mut() else {
                return Err(RpcFailure::transport("Core 未连接", "core_not_ready"));
            };
            pending.insert(id, tx);

            if let Err(err) = stdin.write_all(&frame).await {
                pending.remove(&id);
                return Err(RpcFailure::transport(
                    format!("写入 Core 失败：{err}"),
                    "core_write_failed",
                ));
            }
            let _ = stdin.flush().await;
        }

        match tokio::time::timeout(timeout, rx).await {
            Ok(Ok(result)) => result,
            Ok(Err(_)) => Err(RpcFailure::transport(
                "Core 连接已断开",
                "core_disconnected",
            )),
            Err(_) => {
                self.inner.lock().await.pending.remove(&id);
                Err(RpcFailure {
                    code: -32001,
                    message: format!(
                        "Core 请求超时（{method}，{}s）",
                        timeout.as_secs()
                    ),
                    reason: Some("request_timeout".into()),
                    data: Value::Null,
                })
            }
        }
    }

    fn pump_stderr(&self, stderr: tokio::process::ChildStderr) {
        tauri::async_runtime::spawn(async move {
            let mut lines = BufReader::new(stderr).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                eprintln!("[core] {line}");
                append_line("core-stderr.log", &line);
            }
        });
    }

    fn spawn_reader(self: &Arc<Self>, stdout: tokio::process::ChildStdout) {
        let this = self.clone();
        tauri::async_runtime::spawn(async move {
            let mut reader = BufReader::new(stdout);
            loop {
                // vscode-jsonrpc 的帧头：若干 `Key: Value` 行，空行结束，随后是定长 JSON。
                let mut length = 0usize;
                loop {
                    let mut line = String::new();
                    match reader.read_line(&mut line).await {
                        Ok(0) => return,
                        Ok(_) => {}
                        Err(_) => return,
                    }
                    let trimmed = line.trim_end_matches(['\r', '\n']);
                    if trimmed.is_empty() {
                        break;
                    }
                    if let Some(value) = trimmed.strip_prefix("Content-Length:") {
                        length = value.trim().parse().unwrap_or(0);
                    }
                }
                if length == 0 {
                    continue;
                }
                let mut buf = vec![0u8; length];
                if reader.read_exact(&mut buf).await.is_err() {
                    return;
                }
                if let Ok(value) = serde_json::from_slice::<Value>(&buf) {
                    this.dispatch(value).await;
                } else {
                    append_line(
                        "spike-boot.log",
                        &format!("[spike] frame_parse_failed len={length}"),
                    );
                }
            }
        });
    }

    /// 用 try_wait 轮询而不是 await wait：Child 同时要留给 restart 里的 start_kill。
    fn spawn_exit_watcher(self: &Arc<Self>) {
        let this = self.clone();
        tauri::async_runtime::spawn(async move {
            let watched_pid = {
                let inner = this.inner.lock().await;
                inner.status.pid
            };
            loop {
                tokio::time::sleep(Duration::from_millis(250)).await;
                let outcome = {
                    let mut inner = this.inner.lock().await;
                    if inner.status.pid != watched_pid {
                        // 已经重启过，旧 watcher 退出，避免误报新进程。
                        return;
                    }
                    match inner.child.as_mut() {
                        Some(child) => match child.try_wait() {
                            Ok(Some(status)) => Some(format!("{status}")),
                            Ok(None) => None,
                            Err(err) => Some(format!("wait error: {err}")),
                        },
                        None => return,
                    }
                };
                if let Some(info) = outcome {
                    this.handle_exit(info).await;
                    return;
                }
            }
        });
    }

    async fn handle_exit(&self, info: String) {
        append_line("spike-boot.log", &format!("[spike] core_exit {info}"));
        let (attempts, handshake) = {
            let mut inner = self.inner.lock().await;
            inner.child = None;
            inner.stdin = None;
            inner.pending.clear();
            (inner.attempts, inner.handshake.clone())
        };
        self.set_status(CoreStatus {
            state: "crashed".into(),
            pid: None,
            restart_attempts: attempts,
            last_error: Some(format!("Core 退出：{info}")),
            handshake,
        })
        .await;
    }

    async fn dispatch(self: &Arc<Self>, value: Value) {
        if let Some(id) = value.get("id").and_then(Value::as_u64) {
            let sender = { self.inner.lock().await.pending.remove(&id) };
            if let Some(tx) = sender {
                let result = match value.get("error") {
                    Some(err) => Err(RpcFailure {
                        code: err.get("code").and_then(Value::as_i64).unwrap_or(-32603),
                        message: err
                            .get("message")
                            .and_then(Value::as_str)
                            .unwrap_or("Core 返回未知错误")
                            .to_string(),
                        reason: err
                            .get("data")
                            .and_then(|data| data.get("reason"))
                            .and_then(Value::as_str)
                            .map(str::to_string),
                        data: err.get("data").cloned().unwrap_or(Value::Null),
                    }),
                    None => Ok(value.get("result").cloned().unwrap_or(Value::Null)),
                };
                let _ = tx.send(result);
            }
            return;
        }

        let method = value
            .get("method")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        let params = value.get("params").cloned().unwrap_or(Value::Null);

        if method == "core.ready" {
            {
                let mut inner = self.inner.lock().await;
                inner.handshake = Some(params);
                inner.status.state = "starting".into();
                inner.status.handshake = inner.handshake.clone();
            }
            self.emit_status().await;
            // 不能在这里 await 鉴权：dispatch 跑在读循环里，等响应会把读循环自己堵死。
            // 交给独立任务，让读循环继续把 auth.authenticate 的响应读出来。
            let this = self.clone();
            tauri::async_runtime::spawn(async move {
                this.authenticate().await;
            });
            return;
        }

        let _ = self.app.emit(
            "core://notification",
            json!({ "jsonrpc": "2.0", "method": method, "params": params }),
        );
    }

    async fn authenticate(&self) {
        let token = { self.inner.lock().await.token.clone() };
        let outcome = self
            .request_with_timeout(
                "auth.authenticate",
                json!({ "token": token }),
                Duration::from_secs(5),
            )
            .await;

        match outcome {
            Ok(_) => {
                append_line("spike-boot.log", "[spike] authenticate_ok");
                let status = {
                    let mut inner = self.inner.lock().await;
                    inner.attempts = 0;
                    inner.status = CoreStatus {
                        state: "ready".into(),
                        pid: inner.status.pid,
                        restart_attempts: 0,
                        last_error: None,
                        handshake: inner.handshake.clone(),
                    };
                    inner.status.clone()
                };
                self.set_status(status).await;
                log_boot("core_ready");
            }
            Err(err) => {
                append_line(
                    "spike-boot.log",
                    &format!("[spike] authenticate_failed {}", err.message),
                );
                self.stop().await;
                let status = {
                    let inner = self.inner.lock().await;
                    CoreStatus {
                        state: "crashed".into(),
                        pid: None,
                        restart_attempts: inner.attempts,
                        last_error: Some(format!("Core 鉴权失败：{}", err.message)),
                        handshake: inner.handshake.clone(),
                    }
                };
                self.set_status(status).await;
            }
        }
    }

    async fn stop(&self) {
        let child = { self.inner.lock().await.child.take() };
        if let Some(mut child) = child {
            let _ = child.start_kill();
            let _ = tokio::time::timeout(Duration::from_secs(3), child.wait()).await;
        }
        let mut inner = self.inner.lock().await;
        inner.stdin = None;
        inner.pending.clear();
    }

    async fn emit_status(&self) {
        let status = self.current_status().await;
        let _ = self.app.emit("core://status", status);
    }

    async fn set_status(&self, status: CoreStatus) {
        {
            self.inner.lock().await.status = status.clone();
        }
        let _ = self.app.emit("core://status", status);
    }
}

fn node_exe() -> String {
    std::env::var("AGENT_NODE").unwrap_or_else(|_| "node".to_string())
}

fn repo_root() -> PathBuf {
    if let Ok(value) = std::env::var("AGENT_REPO_ROOT") {
        return PathBuf::from(value);
    }
    // CARGO_MANIFEST_DIR = <repo>/apps/desktop-tauri/src-tauri
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .and_then(Path::parent)
        .and_then(Path::parent)
        .map(Path::to_path_buf)
        .unwrap_or_else(|| PathBuf::from("."))
}

/// 与 electron/auth-token.ts 同语义：稳定落在数据目录，长度不足 32 就重生成。
fn load_or_create_token(dir: &Path) -> String {
    let path = dir.join("core-auth-token");
    if let Ok(existing) = std::fs::read_to_string(&path) {
        let trimmed = existing.trim();
        if trimmed.len() >= 32 {
            return trimmed.to_string();
        }
    }

    let mut buf = [0u8; 32];
    let _ = getrandom::getrandom(&mut buf);
    let token: String = buf.iter().map(|byte| format!("{byte:02x}")).collect();
    let _ = std::fs::write(&path, &token);
    token
}
