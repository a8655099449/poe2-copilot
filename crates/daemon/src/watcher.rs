use std::sync::{Arc, Mutex};
use std::time::Duration;

use poe2_contracts::{ClipboardParseTextInput, ClipboardParseTextOutput, ClipboardWatchOutput};
use poe2_core::{ClipboardProvider, Poe2CoreService};
use tokio::task::JoinHandle;

pub type ClipboardParsedCallback = Arc<dyn Fn(ClipboardParseTextOutput) + Send + Sync>;

struct WatcherInner {
    watching: bool,
    interval_ms: Option<u64>,
    last_text: Option<String>,
    busy: bool,
    task: Option<JoinHandle<()>>,
}

/// 只读轮询系统剪贴板：仅在文本变化且解析为国服 PoE2 物品成功时广播。
/// 绝不注入游戏进程、不模拟任何游戏操作。
#[derive(Clone)]
pub struct ClipboardWatcher {
    inner: Arc<Mutex<WatcherInner>>,
    clipboard: Arc<dyn ClipboardProvider>,
    service: Arc<Poe2CoreService>,
    on_parsed: ClipboardParsedCallback,
}

impl ClipboardWatcher {
    pub fn new(
        clipboard: Arc<dyn ClipboardProvider>,
        service: Arc<Poe2CoreService>,
        on_parsed: ClipboardParsedCallback,
    ) -> Self {
        Self {
            inner: Arc::new(Mutex::new(WatcherInner {
                watching: false,
                interval_ms: None,
                last_text: None,
                busy: false,
                task: None,
            })),
            clipboard,
            service,
            on_parsed,
        }
    }

    pub fn start(&self, interval_ms: u64) {
        self.stop();
        {
            let mut guard = self.inner.lock().expect("clipboard watcher lock poisoned");
            guard.watching = true;
            guard.interval_ms = Some(interval_ms);
            let watcher = self.clone();
            let handle = tokio::spawn(async move {
                watcher.tick().await;
                let mut ticker = tokio::time::interval(Duration::from_millis(interval_ms));
                // First tick of tokio::time::interval fires immediately; consume it.
                ticker.tick().await;
                loop {
                    ticker.tick().await;
                    if !watcher.is_watching() {
                        break;
                    }
                    watcher.tick().await;
                }
            });
            guard.task = Some(handle);
        }
    }

    pub fn stop(&self) {
        let mut guard = self.inner.lock().expect("clipboard watcher lock poisoned");
        if let Some(handle) = guard.task.take() {
            handle.abort();
        }
        guard.watching = false;
        guard.interval_ms = None;
        guard.last_text = None;
        guard.busy = false;
    }

    pub fn is_watching(&self) -> bool {
        self.inner
            .lock()
            .map(|g| g.watching)
            .unwrap_or(false)
    }

    pub fn status(&self) -> ClipboardWatchOutput {
        let guard = self.inner.lock().expect("clipboard watcher lock poisoned");
        ClipboardWatchOutput {
            watching: guard.watching,
            interval_ms: guard.interval_ms,
        }
    }

    pub async fn tick(&self) {
        {
            let mut guard = self.inner.lock().expect("clipboard watcher lock poisoned");
            if guard.busy || !guard.watching {
                return;
            }
            guard.busy = true;
        }

        let read_res = self.clipboard.read_text().await;
        match read_res {
            Ok(Some(text)) => {
                let should_parse = {
                    let mut guard = self.inner.lock().expect("clipboard watcher lock poisoned");
                    if !guard.watching {
                        guard.busy = false;
                        return;
                    }
                    if guard.last_text.as_deref() == Some(text.as_str()) {
                        false
                    } else {
                        guard.last_text = Some(text.clone());
                        true
                    }
                };

                if should_parse && !text.is_empty() {
                    let parsed = self
                        .service
                        .clipboard_parse_text(&ClipboardParseTextInput {
                            raw_text: text,
                            realm: None,
                        })
                        .await;
                    if parsed.ok {
                        if let Some(output) = parsed.data {
                            (self.on_parsed)(output);
                        }
                    }
                }
            }
            Ok(None) => {
                let mut guard = self.inner.lock().expect("clipboard watcher lock poisoned");
                guard.last_text = None;
            }
            Err(_) => {
                // 剪贴板偶发被占用不应中断只读轮询。
            }
        }

        let mut guard = self.inner.lock().expect("clipboard watcher lock poisoned");
        guard.busy = false;
    }
}
