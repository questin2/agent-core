//! Tauri 壳 spike 入口。
//!
//! 只做三件事：建窗口、拉起 Core 桥、把桥暴露成 8 个与 Electron preload 同名的命令。
//! 渲染层完全复用 `apps/desktop/out/renderer`，一行不改，靠注入的 `window.agentApi` shim 对接。

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod bridge;

use bridge::{Bridge, CoreStatus, SecretStatus, BOOT};
use serde_json::{json, Value};
use std::sync::Arc;
use std::time::Instant;
use tauri::{Manager, State};

#[tauri::command]
async fn rpc_request(
    bridge: State<'_, Arc<Bridge>>,
    method: String,
    params: Option<Value>,
) -> Result<Value, String> {
    Ok(bridge.request(&method, params.unwrap_or(Value::Null)).await)
}

#[tauri::command]
async fn core_status(bridge: State<'_, Arc<Bridge>>) -> Result<CoreStatus, String> {
    Ok(bridge.current_status().await)
}

#[tauri::command]
async fn restart_core(bridge: State<'_, Arc<Bridge>>) -> Result<CoreStatus, String> {
    Ok(bridge.restart().await)
}

/// spike 不接系统钥匙串：诚实上报不可用，让设置页走它已有的降级分支。
#[tauri::command]
fn secret_set(_provider_id: String, _api_key: String) -> SecretStatus {
    bridge::secret_unavailable()
}

#[tauri::command]
fn secret_delete(_provider_id: String) -> SecretStatus {
    bridge::secret_unavailable()
}

#[tauri::command]
fn secret_status() -> SecretStatus {
    bridge::secret_unavailable()
}

#[tauri::command]
fn spike_metrics(_bridge: State<'_, Arc<Bridge>>) -> Value {
    json!({
        "boot_ms": bridge::boot_elapsed_ms(),
        "node": std::env::var("AGENT_NODE").unwrap_or_else(|_| "node".into()),
    })
}

fn main() {
    std::panic::set_hook(Box::new(|info| {
        let message = format!("[spike] panic: {info}");
        eprintln!("{message}");
        if let Ok(appdata) = std::env::var("APPDATA") {
            let dir = std::path::Path::new(&appdata).join("com.agentcore.desktop.tauri");
            let _ = std::fs::create_dir_all(&dir);
            if let Ok(mut file) = std::fs::OpenOptions::new()
                .create(true)
                .append(true)
                .open(dir.join("panic.log"))
            {
                use std::io::Write;
                let _ = writeln!(file, "{message}");
            }
        }
    }));

    let _ = BOOT.set(Instant::now());

    tauri::Builder::default()
        .setup(|app| {
            if let Ok(dir) = app.path().app_data_dir() {
                let _ = std::fs::create_dir_all(&dir);
                std::env::set_var("AGENT_SPIKE_LOG_DIR", &dir);
            }

            let bridge = Arc::new(Bridge::new(app.handle().clone()));
            app.manage(bridge.clone());
            bridge::log_boot("setup_entered");

            tauri::async_runtime::spawn(async move {
                if let Err(err) = bridge.start().await {
                    eprintln!("[spike] 拉起 Core 失败：{err}");
                    let status = CoreStatus {
                        state: "crashed".into(),
                        pid: None,
                        restart_attempts: 0,
                        last_error: Some(err),
                        handshake: None,
                    };
                    let _ = bridge.report_failure(status).await;
                }
            });

            Ok(())
        })
        .on_page_load(|_window, payload| {
            bridge::log_boot(&format!("page_load {}", payload.url()));
        })
        .on_window_event(|_window, event| match event {
            tauri::WindowEvent::CloseRequested { .. } => {
                bridge::log_boot("window_close_requested");
            }
            tauri::WindowEvent::Destroyed => {
                bridge::log_boot("window_destroyed");
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            rpc_request,
            core_status,
            restart_core,
            secret_set,
            secret_delete,
            secret_status,
            spike_metrics
        ])
        .build(tauri::generate_context!())
        .expect("Tauri 构建失败")
        .run(|_handle, event| match event {
            tauri::RunEvent::Ready => bridge::log_boot("run_ready"),
            tauri::RunEvent::ExitRequested { .. } => bridge::log_boot("exit_requested"),
            tauri::RunEvent::Exit => bridge::log_boot("run_exit"),
            _ => {}
        });
}
