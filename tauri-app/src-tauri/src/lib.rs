use std::sync::Mutex;
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_shell::{process::CommandChild, ShellExt};

struct WsServer(Mutex<Option<CommandChild>>);

#[tauri::command]
fn get_ws_url() -> String {
    std::env::var("GEMINI_HOOK_SERVER")
        .unwrap_or_else(|_| "http://localhost:4242".to_string())
        .replace("http://", "ws://")
        .replace("https://", "wss://")
}

/// GUI 앱은 셸 PATH를 상속받지 않으므로 node 경로를 직접 탐색
fn find_node() -> Option<String> {
    // Windows
    #[cfg(target_os = "windows")]
    {
        let candidates = [
            r"C:\Program Files\nodejs\node.exe",
            r"C:\Program Files (x86)\nodejs\node.exe",
        ];
        for path in &candidates {
            if std::path::Path::new(path).exists() {
                return Some(path.to_string());
            }
        }
        // nvm-windows, nvs, fnm 등 APPDATA 경로 탐색
        for var in &["APPDATA", "LOCALAPPDATA"] {
            if let Ok(base) = std::env::var(var) {
                for sub in &["nvm", "fnm\\node-versions", "nvs\\default"] {
                    let dir = std::path::Path::new(&base).join(sub);
                    if let Ok(entries) = std::fs::read_dir(&dir) {
                        if let Some(entry) = entries.flatten().next() {
                            let bin = entry.path().join("node.exe");
                            if bin.exists() {
                                return Some(bin.to_string_lossy().to_string());
                            }
                        }
                    }
                }
            }
        }
    }

    // macOS / Linux
    #[cfg(not(target_os = "windows"))]
    {
        let candidates = [
            "/opt/homebrew/bin/node", // Apple Silicon Homebrew
            "/usr/local/bin/node",    // Intel Homebrew
            "/usr/bin/node",
            "/usr/local/nvm/versions/node/current/bin/node",
        ];
        for path in &candidates {
            if std::path::Path::new(path).exists() {
                return Some(path.to_string());
            }
        }
        // nvm 기본 경로 탐색
        if let Ok(home) = std::env::var("HOME") {
            let nvm_path = format!("{}/.nvm/versions/node", home);
            if let Ok(entries) = std::fs::read_dir(&nvm_path) {
                if let Some(entry) = entries.flatten().next() {
                    let bin = entry.path().join("bin/node");
                    if bin.exists() {
                        return Some(bin.to_string_lossy().to_string());
                    }
                }
            }
        }
    }

    None
}

#[tauri::command]
async fn save_file(app: tauri::AppHandle, default_name: String, content: String) -> Result<bool, String> {
    let (tx, rx) = tokio::sync::oneshot::channel::<Option<tauri_plugin_dialog::FilePath>>();
    let ext: &[&str] = if default_name.ends_with(".json") { &["json"] } else { &["html"] };
    app.dialog()
        .file()
        .set_file_name(&default_name)
        .add_filter("Export", ext)
        .save_file(move |path| { let _ = tx.send(path); });
    match rx.await.map_err(|e| e.to_string())? {
        Some(p) => {
            let path = p.into_path().map_err(|e| e.to_string())?;
            std::fs::write(&path, &content).map_err(|e| e.to_string())?;
            Ok(true)
        }
        None => Ok(false),
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .manage(WsServer(Mutex::new(None)))
        .setup(|app| {
            let resource_path = app
                .path()
                .resource_dir()
                .expect("리소스 디렉터리 없음")
                .join("ws-server.js");

            match find_node() {
                Some(node_bin) => {
                    let path_str = resource_path.to_string_lossy().to_string();
                    match app.shell().command(&node_bin).args([&path_str]).spawn() {
                        Ok((_rx, child)) => {
                            eprintln!("[dashboard] ws-server 시작: {node_bin}");
                            *app.state::<WsServer>().0.lock().unwrap() = Some(child);
                        }
                        Err(e) => eprintln!("[dashboard] ws-server 시작 실패: {e} — 수동으로 실행하세요"),
                    }
                }
                None => {
                    eprintln!("[dashboard] node를 찾을 수 없음 — ws-server.js를 수동으로 실행하세요");
                }
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![get_ws_url, save_file])
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                if let Some(child) = app.state::<WsServer>().0.lock().unwrap().take() {
                    let _ = child.kill();
                    eprintln!("[dashboard] ws-server 종료됨");
                }
            }
        });
}
