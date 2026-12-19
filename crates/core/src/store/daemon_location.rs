use std::path::{Path, PathBuf};

use poe2_contracts::RuntimeInfo;

const DAEMON_LOCATION_FILE: &str = "daemon.json";

pub fn daemon_location_path(data_dir: &Path) -> PathBuf {
    data_dir.join(DAEMON_LOCATION_FILE)
}

pub async fn write_daemon_location(data_dir: &Path, info: &RuntimeInfo) -> std::io::Result<()> {
    tokio::fs::create_dir_all(data_dir).await?;
    let target = daemon_location_path(data_dir);
    let temp = PathBuf::from(format!("{}.tmp-{}", target.display(), std::process::id()));
    let mut payload =
        serde_json::to_string_pretty(info).map_err(|e| std::io::Error::other(e.to_string()))?;
    payload.push('\n');
    tokio::fs::write(&temp, payload).await?;
    if let Err(err) = tokio::fs::rename(&temp, &target).await {
        let _ = tokio::fs::remove_file(&target).await;
        tokio::fs::rename(&temp, &target).await.map_err(|_| err)?;
    }
    Ok(())
}

pub async fn read_daemon_location(data_dir: &Path) -> Option<RuntimeInfo> {
    let raw = tokio::fs::read_to_string(daemon_location_path(data_dir))
        .await
        .ok()?;
    let parsed: RuntimeInfo = serde_json::from_str(&raw).ok()?;
    (parsed.url == format!("http://127.0.0.1:{}", parsed.port)).then_some(parsed)
}

pub async fn clear_daemon_location(data_dir: &Path, pid: Option<u32>) {
    if let Some(expected_pid) = pid {
        let current = read_daemon_location(data_dir).await;
        if current.as_ref().map(|c| c.pid) != Some(expected_pid) {
            return;
        }
    }
    let _ = tokio::fs::remove_file(daemon_location_path(data_dir)).await;
}
