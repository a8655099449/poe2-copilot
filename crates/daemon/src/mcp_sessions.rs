use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};

use poe2_contracts::{McpClientSession, McpSessionInput, McpSessionOutput};
use poe2_core::util::{epoch_millis_now, iso_timestamp_from_epoch_ms};
use poe2_mcp::generate_uuid_v4;

pub const SESSION_TTL_MS: u64 = 20_000;

struct SessionRecord {
    session: McpClientSession,
    last_seen_ms: u64,
}

pub type SessionsChangedCallback = Arc<dyn Fn(Vec<McpClientSession>) + Send + Sync>;

/// 跟踪连接中的 MCP 客户端会话：超过 TTL 未续租即在查询与定时器中自动剔除。
pub struct McpSessions {
    records: Mutex<BTreeMap<String, SessionRecord>>,
     ordered_ids: Mutex<Vec<String>>,
    on_change: SessionsChangedCallback,
    now: Arc<dyn Fn() -> u64 + Send + Sync>,
}

impl McpSessions {
    pub fn new(
        on_change: SessionsChangedCallback,
        now: Arc<dyn Fn() -> u64 + Send + Sync>,
    ) -> Self {
        Self {
            records: Mutex::new(BTreeMap::new()),
            ordered_ids: Mutex::new(Vec::new()),
            on_change,
            now,
        }
    }

    pub fn with_system_clock(on_change: SessionsChangedCallback) -> Self {
        Self::new(on_change, Arc::new(epoch_millis_now))
    }

    fn snapshot_and_prune(&self, now_ms: u64) -> (Vec<McpClientSession>, bool) {
        let mut records = self.records.lock().expect("mcp sessions lock poisoned");
        let mut order = self.ordered_ids.lock().expect("mcp session order poisoned");
        let mut changed = false;
        order.retain(|id| {
            let keep = records
                .get(id)
                .map(|r| now_ms.saturating_sub(r.last_seen_ms) <= SESSION_TTL_MS)
                .unwrap_or(false);
            if !keep {
                records.remove(id);
                changed = true;
            }
            keep
        });
        let list = order
            .iter()
            .filter_map(|id| records.get(id).map(|r| r.session.clone()))
            .collect();
        (list, changed)
    }

    pub fn list(&self) -> Vec<McpClientSession> {
        let now_ms = (self.now)();
        let (clients, changed) = self.snapshot_and_prune(now_ms);
        if changed {
            (self.on_change)(clients.clone());
        }
        clients
    }

    pub fn renew(&self, input: McpSessionInput) -> McpSessionOutput {
        let now_ms = (self.now)();
        let _ = self.snapshot_and_prune(now_ms);
        let id = input.id.unwrap_or_else(generate_uuid_v4);
        let iso = iso_timestamp_from_epoch_ms(now_ms);

        let clients = {
            let mut records = self.records.lock().expect("mcp sessions lock poisoned");
            let mut order = self.ordered_ids.lock().expect("mcp session order poisoned");
            let connected_at = records
                .get(&id)
                .map(|prev| prev.session.connected_at.clone())
                .unwrap_or_else(|| iso.clone());
            if !records.contains_key(&id) {
                order.push(id.clone());
            }
            records.insert(
                id.clone(),
                SessionRecord {
                    session: McpClientSession {
                        id: id.clone(),
                        client_name: input.client_name,
                        client_version: input.client_version,
                        connected_at,
                        last_seen_at: iso,
                    },
                    last_seen_ms: now_ms,
                },
            );
            order
                .iter()
                .filter_map(|sid| records.get(sid).map(|r| r.session.clone()))
                .collect::<Vec<_>>()
        };

        (self.on_change)(clients.clone());
        McpSessionOutput { id, clients }
    }

    pub fn remove(&self, id: &str) -> McpSessionOutput {
        let (removed, clients) = {
            let mut records = self.records.lock().expect("mcp sessions lock poisoned");
            let mut order = self.ordered_ids.lock().expect("mcp session order poisoned");
            let existed = records.remove(id).is_some();
            if existed {
                order.retain(|sid| sid != id);
            }
            let list = order
                .iter()
                .filter_map(|sid| records.get(sid).map(|r| r.session.clone()))
                .collect::<Vec<_>>();
            (existed, list)
        };
        if removed {
            (self.on_change)(clients.clone());
        }
        McpSessionOutput {
            id: id.to_owned(),
            clients,
        }
    }

    pub fn expire(&self) {
        let _ = self.list();
    }
}
