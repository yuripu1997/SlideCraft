use std::path::{Path, PathBuf};
use std::process::Stdio;
use serde::{Deserialize, Serialize};
use thiserror::Error;
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::{Child, Command};
use tokio::time::{timeout, Duration};

#[derive(Debug, Error)]
pub enum BrowserError {
    #[error("未在本机找到 Chrome / Edge / Chromium 浏览器，请安装 Chrome 或 Edge，或在设置中指定浏览器路径")]
    NotFound,
    #[error("启动无头浏览器失败: {0}")]
    LaunchFailed(String),
    #[error("等待浏览器 DevTools 端口就绪超时")]
    ReadyTimeout,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserInfo {
    pub name: String,
    pub path: PathBuf,
}

/// Auto-discovers an installed Chromium-based browser on macOS, Windows, or Linux.
/// Honors an explicit override path (from Settings or `SLIDECRAFT_BROWSER_PATH`) first.
pub fn discover_system_browser(override_path: Option<&Path>) -> Option<BrowserInfo> {
    if let Some(p) = override_path {
        if p.is_file() {
            return Some(BrowserInfo {
                name: "Custom Browser".to_string(),
                path: p.to_path_buf(),
            });
        }
    }

    if let Ok(env_p) = std::env::var("SLIDECRAFT_BROWSER_PATH") {
        let p = PathBuf::from(env_p.trim());
        if p.is_file() {
            return Some(BrowserInfo {
                name: "Configured Browser".to_string(),
                path: p,
            });
        }
    }

    #[cfg(target_os = "macos")]
    {
        let mut candidates: Vec<(&str, PathBuf)> = vec![
            (
                "Google Chrome",
                PathBuf::from("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"),
            ),
            (
                "Microsoft Edge",
                PathBuf::from("/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"),
            ),
            (
                "Brave Browser",
                PathBuf::from("/Applications/Brave Browser.app/Contents/MacOS/Brave Browser"),
            ),
            (
                "Arc",
                PathBuf::from("/Applications/Arc.app/Contents/MacOS/Arc"),
            ),
            (
                "Chromium",
                PathBuf::from("/Applications/Chromium.app/Contents/MacOS/Chromium"),
            ),
        ];

        if let Ok(home) = std::env::var("HOME") {
            let h = PathBuf::from(&home);
            candidates.push((
                "Google Chrome (User)",
                h.join("Applications/Google Chrome.app/Contents/MacOS/Google Chrome"),
            ));
            candidates.push((
                "Microsoft Edge (User)",
                h.join("Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"),
            ));

            // Optional fallback: Playwright cached Chromium if installed on dev machines
            let pw_cache = h.join("Library/Caches/ms-playwright");
            if let Ok(entries) = std::fs::read_dir(&pw_cache) {
                let mut dirs: Vec<PathBuf> = entries
                    .flatten()
                    .map(|e| e.path())
                    .filter(|p| {
                        p.file_name()
                            .and_then(|n| n.to_str())
                            .map(|s| s.starts_with("chromium"))
                            .unwrap_or(false)
                    })
                    .collect();
                dirs.sort();
                dirs.reverse();
                for d in dirs {
                    for sub in [
                        "chrome-mac/Chromium.app/Contents/MacOS/Chromium",
                        "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
                        "chrome-mac/chrome-headless-shell",
                        "chrome-mac-arm64/chrome-headless-shell",
                    ] {
                        let cand = d.join(sub);
                        if cand.is_file() {
                            candidates.push(("Playwright Chromium", cand));
                        }
                    }
                }
            }
        }

        for (name, path) in candidates {
            if path.is_file() {
                return Some(BrowserInfo {
                    name: name.to_string(),
                    path,
                });
            }
        }
    }

    #[cfg(target_os = "windows")]
    {
        let mut candidates: Vec<(&str, PathBuf)> = vec![
            (
                "Microsoft Edge",
                PathBuf::from(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"),
            ),
            (
                "Microsoft Edge",
                PathBuf::from(r"C:\Program Files\Microsoft\Edge\Application\msedge.exe"),
            ),
            (
                "Google Chrome",
                PathBuf::from(r"C:\Program Files\Google\Chrome\Application\chrome.exe"),
            ),
            (
                "Google Chrome",
                PathBuf::from(r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"),
            ),
        ];
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            let l = PathBuf::from(local);
            candidates.push((
                "Google Chrome (User)",
                l.join(r"Google\Chrome\Application\chrome.exe"),
            ));
            candidates.push((
                "Brave Browser",
                l.join(r"BraveSoftware\Brave-Browser\Application\brave.exe"),
            ));
        }
        for (name, path) in candidates {
            if path.is_file() {
                return Some(BrowserInfo {
                    name: name.to_string(),
                    path,
                });
            }
        }
    }

    #[cfg(target_os = "linux")]
    {
        for (name, bin) in [
            ("Google Chrome", "/usr/bin/google-chrome"),
            ("Google Chrome", "/usr/bin/google-chrome-stable"),
            ("Chromium", "/usr/bin/chromium"),
            ("Chromium", "/usr/bin/chromium-browser"),
            ("Microsoft Edge", "/usr/bin/microsoft-edge"),
        ] {
            let p = PathBuf::from(bin);
            if p.is_file() {
                return Some(BrowserInfo {
                    name: name.to_string(),
                    path: p,
                });
            }
        }
    }

    None
}

pub struct HeadlessBrowserProcess {
    child: Child,
    pub ws_url: String,
    user_data_dir: PathBuf,
}

impl HeadlessBrowserProcess {
    pub async fn launch(override_path: Option<&Path>) -> Result<Self, BrowserError> {
        let info = discover_system_browser(override_path).ok_or(BrowserError::NotFound)?;
        let user_data_dir = std::env::temp_dir().join(format!(
            "slidecraft-chrome-{}",
            uuid::Uuid::new_v4().simple()
        ));
        let _ = std::fs::create_dir_all(&user_data_dir);

        let is_headless_shell = info
            .path
            .file_name()
            .and_then(|n| n.to_str())
            .map(|s| s.contains("headless-shell"))
            .unwrap_or(false);

        let mut cmd = Command::new(&info.path);
        if !is_headless_shell {
            cmd.arg("--headless=new");
        }
        cmd.args([
            "--remote-debugging-port=0",
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-gpu",
            "--disable-extensions",
            "--disable-background-networking",
            "--disable-background-timer-throttling",
            "--disable-renderer-backgrounding",
            "--disable-sync",
            "--disable-breakpad",
            "--disable-crash-reporter",
            "--disable-component-update",
            "--use-mock-keychain",
            "--password-store=basic",
            "--hide-scrollbars",
            "--mute-audio",
            "--disable-features=Translate,BackForwardCache",
            "--window-size=1920,1080",
        ]);
        cmd.arg(format!("--user-data-dir={}", user_data_dir.display()));
        cmd.arg("about:blank");
        cmd.stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        #[cfg(target_os = "windows")]
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW

        let mut child = cmd
            .spawn()
            .map_err(|e| BrowserError::LaunchFailed(format!("{} ({e})", info.path.display())))?;

        let stderr = child
            .stderr
            .take()
            .ok_or_else(|| BrowserError::LaunchFailed("Failed to capture browser stderr".into()))?;
        let mut reader = BufReader::new(stderr).lines();

        let ws_url = timeout(Duration::from_secs(15), async {
            let mut recent_err: Vec<String> = Vec::new();
            while let Ok(Some(line)) = reader.next_line().await {
                if let Some(pos) = line.find("ws://") {
                    let candidate = line[pos..].trim().to_string();
                    return Ok(candidate);
                }
                if recent_err.len() < 8 {
                    recent_err.push(line);
                }
            }
            let detail = if recent_err.is_empty() {
                "no stderr output".to_string()
            } else {
                recent_err.join(" | ")
            };
            Err(BrowserError::LaunchFailed(format!(
                "Browser exited before reporting DevTools WebSocket URL ({detail})"
            )))
        })
        .await
        .map_err(|_| BrowserError::ReadyTimeout)??;

        // Drain remaining stderr in background so the browser never blocks on a full pipe
        tokio::spawn(async move {
            while let Ok(Some(_)) = reader.next_line().await {}
        });

        Ok(Self {
            child,
            ws_url,
            user_data_dir,
        })
    }

    pub async fn close(mut self) {
        let _ = self.child.kill().await;
        let _ = std::fs::remove_dir_all(&self.user_data_dir);
    }
}

impl Drop for HeadlessBrowserProcess {
    fn drop(&mut self) {
        let _ = self.child.start_kill();
        let _ = std::fs::remove_dir_all(&self.user_data_dir);
    }
}
