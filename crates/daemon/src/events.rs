use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

use poe2_contracts::{
    AgentActivitySnapshot, AgentActivityUpdate, AssetPackStatus, BuildDeleteOutput,
    BuildSelectOutput, BuildSummary, DesktopInstallerState, McpClientSession, ParsedItem, UiAction,
};
use poe2_core::util::{epoch_millis_now, iso_timestamp_from_epoch_ms};
use serde::Serialize;
use serde_json::json;
use tokio::sync::{broadcast, watch};

#[derive(Debug, Clone, Serialize)]
pub struct DaemonEvent {
    #[serde(rename = "type")]
    pub event_type: &'static str,
    pub at: String,
    pub payload: serde_json::Value,
}

impl DaemonEvent {
    pub fn new(event_type: &'static str, payload: serde_json::Value, now_ms: u64) -> Self {
        Self {
            event_type,
            at: iso_timestamp_from_epoch_ms(now_ms),
            payload,
        }
    }

    pub fn build_imported(build: &BuildSummary, now_ms: u64) -> Self {
        Self::new("build_imported", json!({ "build": build }), now_ms)
    }

    pub fn build_selection_changed(output: &BuildSelectOutput, now_ms: u64) -> Self {
        Self::new(
            "build_selection_changed",
            serde_json::to_value(output).unwrap_or_else(|_| json!({})),
            now_ms,
        )
    }

    pub fn build_deleted(output: &BuildDeleteOutput, now_ms: u64) -> Self {
        Self::new(
            "build_deleted",
            serde_json::to_value(output).unwrap_or_else(|_| json!({})),
            now_ms,
        )
    }

    pub fn clipboard_parsed(
        item: &ParsedItem,
        raw_length: u64,
        origin: &'static str,
        now_ms: u64,
    ) -> Self {
        Self::new(
            "clipboard_parsed",
            json!({
                "item": item,
                "rawLength": raw_length,
                "origin": origin,
            }),
            now_ms,
        )
    }

    pub fn mcp_clients_changed(clients: &[McpClientSession], now_ms: u64) -> Self {
        Self::new("mcp_clients_changed", json!({ "clients": clients }), now_ms)
    }

    pub fn ui_action(action: &UiAction, now_ms: u64) -> Self {
        Self::new(
            "ui_action",
            serde_json::to_value(action).unwrap_or_else(|_| json!({})),
            now_ms,
        )
    }

    pub fn agent_activity_snapshot(snapshot: &AgentActivitySnapshot, now_ms: u64) -> Self {
        Self::new(
            "agent_activity_snapshot",
            serde_json::to_value(snapshot).unwrap_or_else(|_| json!({})),
            now_ms,
        )
    }

    pub fn agent_activity_reported(update: &AgentActivityUpdate, now_ms: u64) -> Self {
        Self::new(
            "agent_activity_reported",
            serde_json::to_value(update).unwrap_or_else(|_| json!({})),
            now_ms,
        )
    }

    pub fn asset_pack_progress(pack: &AssetPackStatus, now_ms: u64) -> Self {
        Self::new("asset_pack_progress", json!({ "pack": pack }), now_ms)
    }

    pub fn desktop_update_state(installer: &DesktopInstallerState, now_ms: u64) -> Self {
        Self::new(
            "desktop_update_state",
            json!({ "installer": installer }),
            now_ms,
        )
    }

    pub fn daemon_heartbeat(uptime_ms: u64, now_ms: u64) -> Self {
        Self::new("daemon_heartbeat", json!({ "uptimeMs": uptime_ms }), now_ms)
    }
}

pub struct EventSubscription {
    pub rx: broadcast::Receiver<String>,
    pub shutdown_rx: watch::Receiver<bool>,
    active_clients: Arc<AtomicU64>,
}

impl Drop for EventSubscription {
    fn drop(&mut self) {
        self.active_clients.fetch_sub(1, Ordering::SeqCst);
    }
}

/// 极简 WebSocket 广播总线：只保留当前在线连接计数与异步通道，绝不阻塞业务路由。
#[derive(Clone)]
pub struct EventHub {
    tx: broadcast::Sender<String>,
    shutdown_tx: Arc<watch::Sender<bool>>,
    active_clients: Arc<AtomicU64>,
    now: Arc<dyn Fn() -> u64 + Send + Sync>,
}

impl Default for EventHub {
    fn default() -> Self {
        Self::new(Arc::new(epoch_millis_now))
    }
}

impl EventHub {
    pub fn new(now: Arc<dyn Fn() -> u64 + Send + Sync>) -> Self {
        let (tx, _) = broadcast::channel(256);
        let (shutdown_tx, _) = watch::channel(false);
        Self {
            tx,
            shutdown_tx: Arc::new(shutdown_tx),
            active_clients: Arc::new(AtomicU64::new(0)),
            now,
        }
    }

    pub fn now_ms(&self) -> u64 {
        (self.now)()
    }

    pub fn size(&self) -> u64 {
        self.active_clients.load(Ordering::SeqCst)
    }

    pub fn subscribe(&self) -> EventSubscription {
        let rx = self.tx.subscribe();
        let shutdown_rx = self.shutdown_tx.subscribe();
        self.active_clients.fetch_add(1, Ordering::SeqCst);
        EventSubscription {
            rx,
            shutdown_rx,
            active_clients: Arc::clone(&self.active_clients),
        }
    }

    pub fn broadcast(&self, event: &DaemonEvent) -> u64 {
        let clients = self.size();
        if clients == 0 {
            return 0;
        }
        let Ok(serialized) = serde_json::to_string(event) else {
            return 0;
        };
        match self.tx.send(serialized) {
            Ok(receivers) => (receivers as u64).min(clients),
            Err(_) => 0,
        }
    }

    pub fn close_all(&self) {
        let _ = self.shutdown_tx.send(true);
    }
}
