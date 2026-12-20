use std::future::Future;
use std::pin::Pin;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use poe2_contracts::ErrorCode;

use crate::errors::{CoreError, CoreResult};

pub type ClipboardFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

pub trait ClipboardProvider: Send + Sync {
    fn name(&self) -> &'static str;
    fn is_available(&self) -> bool {
        true
    }
    fn read_text(&self) -> ClipboardFuture<'_, CoreResult<Option<String>>>;
}

/// 静态剪贴板实现：用于单元测试及离线场景注入预置文本。
#[derive(Clone, Default)]
pub struct StaticClipboardProvider {
    text: Arc<Mutex<Option<String>>>,
}

impl StaticClipboardProvider {
    pub fn new(initial_text: Option<String>) -> Self {
        Self {
            text: Arc::new(Mutex::new(initial_text)),
        }
    }

    pub fn set_text(&self, next_text: Option<String>) {
        if let Ok(mut guard) = self.text.lock() {
            *guard = next_text;
        }
    }
}

impl ClipboardProvider for StaticClipboardProvider {
    fn name(&self) -> &'static str {
        "static"
    }

    fn read_text(&self) -> ClipboardFuture<'_, CoreResult<Option<String>>> {
        let value = self.text.lock().ok().and_then(|guard| guard.clone());
        Box::pin(async move { Ok(value) })
    }
}

/// Windows 只读系统剪贴板提供方（零游戏进程交互、零按键注入，严格遵守 GGG ToS）。
#[derive(Clone, Default)]
pub struct WindowsClipboardProvider {
    platform_override: Option<String>,
}

impl WindowsClipboardProvider {
    pub fn new() -> Self {
        Self {
            platform_override: None,
        }
    }

    pub fn with_platform(platform: Option<String>) -> Self {
        Self {
            platform_override: platform,
        }
    }

    fn is_win(&self) -> bool {
        match self.platform_override.as_deref() {
            Some(p) => p == "win32" || p == "windows",
            None => cfg!(windows),
        }
    }
}

impl ClipboardProvider for WindowsClipboardProvider {
    fn name(&self) -> &'static str {
        "windows-powershell"
    }

    fn is_available(&self) -> bool {
        self.is_win()
    }

    fn read_text(&self) -> ClipboardFuture<'_, CoreResult<Option<String>>> {
        let is_win = self.is_win();
        let platform_label = self
            .platform_override
            .clone()
            .unwrap_or_else(|| std::env::consts::OS.to_owned());
        Box::pin(async move {
            if !is_win {
                return Err(CoreError::new(
                    ErrorCode::ClipboardReadFailed,
                    format!(
                        "WindowsClipboardProvider 仅支持 Windows，当前平台为 {platform_label}"
                    ),
                ));
            }
            let mut cmd = tokio::process::Command::new("powershell.exe");
            #[cfg(windows)]
            {
                const CREATE_NO_WINDOW: u32 = 0x0800_0000;
                cmd.creation_flags(CREATE_NO_WINDOW);
            }
            let fut = cmd
                .args([
                    "-NoProfile",
                    "-NonInteractive",
                    "-Command",
                    "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Get-Clipboard -Raw",
                ])
                .output();
            let output = tokio::time::timeout(Duration::from_millis(3000), fut)
                .await
                .map_err(|_| {
                    CoreError::new(
                        ErrorCode::ClipboardReadFailed,
                        "读取系统剪贴板失败: PowerShell 超时",
                    )
                })?
                .map_err(|err| {
                    CoreError::new(
                        ErrorCode::ClipboardReadFailed,
                        format!("读取系统剪贴板失败: {err}"),
                    )
                })?;
            if !output.status.success() {
                let stderr = String::from_utf8_lossy(&output.stderr);
                return Err(CoreError::new(
                    ErrorCode::ClipboardReadFailed,
                    format!("读取系统剪贴板失败: {}", stderr.trim()),
                ));
            }
            let stdout = String::from_utf8_lossy(&output.stdout);
            let normalized = stdout
                .trim_end_matches('\n')
                .trim_end_matches('\r')
                .to_owned();
            Ok((!normalized.is_empty()).then_some(normalized))
        })
    }
}

pub fn create_default_clipboard_provider() -> Arc<dyn ClipboardProvider> {
    Arc::new(WindowsClipboardProvider::new())
}
