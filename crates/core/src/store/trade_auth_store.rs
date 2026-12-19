use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use poe2_trade::normalize_poe_session_id;
use serde::{Deserialize, Serialize};
use tokio::io::AsyncWriteExt;
use tokio::sync::Mutex;

use crate::errors::{CoreError, CoreResult};
use crate::util::epoch_millis_now;

#[derive(Debug, Default, Serialize, Deserialize)]
struct StoredTradeAuth {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    cn: Option<String>,
}

/// 本机私密市集 Cookie 存储（仅保存于用户本地数据目录，严禁上传或写入日志/`ToolResult`）。
pub struct TradeAuthStore {
    dir: PathBuf,
    path: PathBuf,
    lock: Mutex<()>,
}

impl TradeAuthStore {
    pub fn new(data_dir: impl AsRef<Path>) -> Self {
        let dir = data_dir.as_ref().to_path_buf();
        let path = dir.join("trade-auth.json");
        Self {
            dir,
            path,
            lock: Mutex::new(()),
        }
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub async fn read_cn_session(&self) -> Option<String> {
        let _guard = self.lock.lock().await;
        let raw = tokio::fs::read_to_string(&self.path).await.ok()?;
        let parsed: StoredTradeAuth = serde_json::from_str(&raw).ok()?;
        let cn = parsed.cn?;
        normalize_poe_session_id(&cn)
    }

    pub async fn write_cn_session(&self, session_id: &str) -> CoreResult<()> {
        let _guard = self.lock.lock().await;
        let normalized = normalize_poe_session_id(session_id)
            .ok_or_else(|| CoreError::invalid_input("无效的 POESESSID 格式"))?;
        tokio::fs::create_dir_all(&self.dir)
            .await
            .map_err(|_| CoreError::store_io("无法创建本地市集鉴权目录"))?;

        let tmp = self.path.with_extension(format!(
            "json.tmp-{}-{}",
            std::process::id(),
            epoch_millis_now()
        ));
        let payload = serde_json::to_string_pretty(&StoredTradeAuth {
            cn: Some(normalized),
        })
        .map_err(|_| CoreError::store_io("无法序列化本地市集鉴权配置"))?;

        write_private_file(&tmp, payload.as_bytes()).await?;
        if let Err(err) = tokio::fs::rename(&tmp, &self.path).await {
            let _ = tokio::fs::remove_file(&tmp).await;
            return Err(CoreError::store_io(format!(
                "保存本地市集鉴权配置失败：{}",
                err.kind()
            )));
        }
        Ok(())
    }

    pub async fn clear_cn_session(&self) -> CoreResult<()> {
        let _guard = self.lock.lock().await;
        match tokio::fs::remove_file(&self.path).await {
            Ok(()) => Ok(()),
            Err(err) if err.kind() == ErrorKind::NotFound => Ok(()),
            Err(err) => Err(CoreError::store_io(format!(
                "清理本地市集鉴权配置失败：{}",
                err.kind()
            ))),
        }
    }
}

async fn write_private_file(path: &Path, bytes: &[u8]) -> CoreResult<()> {
    let mut options = tokio::fs::OpenOptions::new();
    options.create(true).truncate(true).write(true);
    #[cfg(unix)]
    {
        options.mode(0o600);
    }
    let mut file = options
        .open(path)
        .await
        .map_err(|err| CoreError::store_io(format!("打开临时鉴权文件失败：{}", err.kind())))?;
    file.write_all(bytes)
        .await
        .map_err(|err| CoreError::store_io(format!("写入临时鉴权文件失败：{}", err.kind())))?;
    file.flush()
        .await
        .map_err(|err| CoreError::store_io(format!("刷盘临时鉴权文件失败：{}", err.kind())))
}
