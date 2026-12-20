use std::path::PathBuf;
use std::sync::Arc;

use poe2_core::{create_poe2_core_service, CoreServiceOptions, Poe2CoreService};
use serde_json::Value;
use tokio::io::{AsyncBufRead, AsyncBufReadExt, AsyncWrite, AsyncWriteExt, BufReader};

use crate::backend::{discover_daemon, LocalCoreBackend, McpBackend};
use crate::protocol::{JsonRpcResponse, McpServerSession};

/// 在任意异步字节流上运行 MCP stdio 行协议循环：
/// **铁律**：`writer`（对应 `stdout`）仅输出严格合法的单行 JSON-RPC 响应，绝不混入任何非协议文本。
pub async fn run_stdio_loop<R, W>(
    mut reader: R,
    mut writer: W,
    session: &McpServerSession,
) -> std::io::Result<()>
where
    R: AsyncBufRead + Unpin,
    W: AsyncWrite + Unpin,
{
    let mut line = String::new();
    loop {
        line.clear();
        let read_bytes = reader.read_line(&mut line).await?;
        if read_bytes == 0 {
            break;
        }
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }

        let parsed: Value = match serde_json::from_str(trimmed) {
            Ok(v) => v,
            Err(_) => {
                let err_resp = JsonRpcResponse::err(Value::Null, -32700, "Parse error: Invalid JSON");
                write_json_line(&mut writer, &err_resp).await?;
                continue;
            }
        };

        match session.handle_payload(parsed).await {
            Ok((is_batch, responses)) => {
                if responses.is_empty() {
                    continue;
                }
                if is_batch {
                    write_json_line(&mut writer, &responses).await?;
                } else if let Some(first) = responses.into_iter().next() {
                    write_json_line(&mut writer, &first).await?;
                }
            }
            Err(err_resp) => {
                write_json_line(&mut writer, &err_resp).await?;
            }
        }
    }
    session.close().await;
    Ok(())
}

async fn write_json_line<W, T>(writer: &mut W, value: &T) -> std::io::Result<()>
where
    W: AsyncWrite + Unpin,
    T: serde::Serialize,
{
    let mut encoded =
        serde_json::to_vec(value).map_err(|e| std::io::Error::other(e.to_string()))?;
    encoded.push(b'\n');
    writer.write_all(&encoded).await?;
    writer.flush().await
}

#[derive(Default)]
pub struct StdioServerOptions {
    pub service: Option<Arc<Poe2CoreService>>,
    pub data_dir: Option<PathBuf>,
}

/// 启动标准 `stdin/stdout` MCP 服务器：
/// - 若未显式注入 `service`，优先自动探测本机运行中的 `poe2-daemon` 以联动桌面界面；
/// - 未检测到守护进程时自动退化为进程内 `Poe2CoreService`。
/// - 所有非协议诊断日志仅写入 `stderr`。
pub async fn start_stdio_server(options: StdioServerOptions) -> Result<(), String> {
    let mut owned_local: Option<Arc<Poe2CoreService>> = None;
    let backend: Arc<dyn McpBackend> = if let Some(svc) = options.service {
        Arc::new(LocalCoreBackend::new(svc))
    } else if let Some(daemon) = discover_daemon(options.data_dir.as_deref()).await {
        Arc::new(daemon)
    } else {
        let core_opts = CoreServiceOptions {
            data_dir: options.data_dir,
            ..CoreServiceOptions::default()
        };
        let svc = Arc::new(
            create_poe2_core_service(core_opts)
                .map_err(|e| format!("初始化本地核心服务失败：{e}"))?,
        );
        owned_local = Some(Arc::clone(&svc));
        Arc::new(LocalCoreBackend::new(svc))
    };

    let session = McpServerSession::new(backend);
    let stdin = BufReader::new(tokio::io::stdin());
    let stdout = tokio::io::stdout();

    let run_res = tokio::select! {
        res = run_stdio_loop(stdin, stdout, &session) => res.map_err(|e| format!("MCP stdio 传输异常：{e}")),
        _ = tokio::signal::ctrl_c() => {
            session.close().await;
            Ok(())
        }
    };

    if let Some(svc) = owned_local {
        svc.dispose().await;
    }
    run_res
}
