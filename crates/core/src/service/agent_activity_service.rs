use std::collections::VecDeque;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use poe2_contracts::{
    err_result, ok_result, AgentActivityEntry, AgentActivityHttpInput, AgentActivityReceipt,
    AgentActivitySnapshot, AgentActivityUpdate, ErrorCode, ToolMetaInput, ToolMetaSource,
    ToolResult, AGENT_ACTIVITY_LIMIT,
};

use crate::errors::build_tool_error;
use crate::util::{epoch_millis_now, iso_timestamp_from_epoch_ms};

pub type ActivityReportCallback = Arc<dyn Fn(AgentActivityUpdate) + Send + Sync>;
pub type ActivityClockFn = Arc<dyn Fn() -> u64 + Send + Sync>;
pub type ActivityIdFn = Arc<dyn Fn() -> String + Send + Sync>;

fn default_make_id() -> String {
    static SEQ: AtomicU64 = AtomicU64::new(1);
    let seq = SEQ.fetch_add(1, Ordering::Relaxed);
    let now = epoch_millis_now();
    format!("act-{now:x}-{}-{seq:04x}", std::process::id())
}

struct AgentActivityState {
    entries: VecDeque<AgentActivityEntry>,
    truncated: bool,
}

pub struct AgentActivityService {
    state: Mutex<AgentActivityState>,
    on_report: ActivityReportCallback,
    now: ActivityClockFn,
    make_id: ActivityIdFn,
}

impl AgentActivityService {
    pub fn new(on_report: ActivityReportCallback) -> Self {
        Self::with_deps(
            on_report,
            Arc::new(epoch_millis_now),
            Arc::new(default_make_id),
        )
    }

    pub fn with_deps(
        on_report: ActivityReportCallback,
        now: ActivityClockFn,
        make_id: ActivityIdFn,
    ) -> Self {
        Self {
            state: Mutex::new(AgentActivityState {
                entries: VecDeque::with_capacity(AGENT_ACTIVITY_LIMIT),
                truncated: false,
            }),
            on_report,
            now,
            make_id,
        }
    }

    pub fn report(&self, input: &AgentActivityHttpInput) -> ToolResult<AgentActivityReceipt> {
        let started = (self.now)();
        let client_name = input
            .client_name
            .as_deref()
            .unwrap_or("本地接口")
            .to_owned();

        let (receipt, update_opt) = {
            let mut guard = self.state.lock().expect("agent activity mutex poisoned");
            if let Some(ref event_id) = input.event_id {
                if let Some(previous) = guard.entries.iter().find(|entry| &entry.id == event_id) {
                    let meta = ToolMetaInput::new(
                        ToolMetaSource::LocalStore,
                        (self.now)().saturating_sub(started) as f64,
                    );
                    if previous.client_name != client_name
                        || previous.task_id != input.task_id
                        || previous.task != input.task
                        || previous.kind != input.kind
                        || previous.message != input.message
                    {
                        return err_result(
                            build_tool_error(
                                ErrorCode::InvalidInput,
                                "eventId 已用于另一条活动记录",
                            ),
                            meta,
                        );
                    }
                    return ok_result(
                        AgentActivityReceipt {
                            id: previous.id.clone(),
                            at: previous.at.clone(),
                        },
                        meta,
                        None,
                    );
                }
            }

            let id = input
                .event_id
                .clone()
                .unwrap_or_else(|| (self.make_id)());
            let at = iso_timestamp_from_epoch_ms(started);
            let receipt = AgentActivityReceipt {
                id: id.clone(),
                at: at.clone(),
            };
            let entry = AgentActivityEntry {
                id,
                at,
                task_id: input.task_id.clone(),
                task: input.task.clone(),
                kind: input.kind,
                message: input.message.clone(),
                client_name,
            };
            guard.entries.push_back(entry.clone());
            let evicted = if guard.entries.len() > AGENT_ACTIVITY_LIMIT {
                guard.truncated = true;
                guard.entries.pop_front()
            } else {
                None
            };
            (
                receipt,
                Some(AgentActivityUpdate {
                    entry,
                    evicted_id: evicted.map(|e| e.id),
                }),
            )
        };

        if let Some(update) = update_opt {
            (self.on_report)(update);
        }

        let meta = ToolMetaInput::new(
            ToolMetaSource::LocalStore,
            (self.now)().saturating_sub(started) as f64,
        );
        ok_result(receipt, meta, None)
    }

    pub fn snapshot(&self) -> AgentActivitySnapshot {
        let guard = self.state.lock().expect("agent activity mutex poisoned");
        AgentActivitySnapshot {
            entries: guard.entries.iter().cloned().collect(),
            truncated: guard.truncated,
        }
    }
}
