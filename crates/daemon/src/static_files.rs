use std::path::{Component, Path, PathBuf};

use axum::body::Body;
use axum::http::{HeaderValue, StatusCode};
use axum::response::Response;
use poe2_contracts::{err_result, ErrorCode, ToolError, ToolMetaInput, ToolMetaSource, ToolResult};
use serde_json::Value;

use crate::http_util::json_response;

fn mime_type_for_path(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("html") => "text/html; charset=utf-8",
        Some("js") | Some("mjs") => "text/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("json") | Some("map") => "application/json; charset=utf-8",
        Some("md") => "text/plain; charset=utf-8",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        Some("ico") => "image/x-icon",
        Some("woff2") => "font/woff2",
        Some("wasm") => "application/wasm",
        _ => "application/octet-stream",
    }
}

/// 解析前端静态构建目录：
/// - `Some(None)`：显式禁用静态托管（仅开放 `/api` 与 `/ws`）；
/// - `Some(Some(dir))`：使用调用方指定目录（要求存在 `index.html`）；
/// - `None`：自动探测常见工作区或打包路径下的 `apps/web/dist`。
pub fn resolve_web_dist_dir(candidate: Option<Option<&Path>>) -> Option<PathBuf> {
    match candidate {
        Some(None) => None,
        Some(Some(explicit)) => {
            if explicit.join("index.html").is_file() {
                explicit.canonicalize().ok().or_else(|| Some(explicit.to_path_buf()))
            } else {
                None
            }
        }
        None => {
            let mut candidates = Vec::new();
            if let Ok(env_dir) = std::env::var("POE2_WEB_DIST") {
                if !env_dir.trim().is_empty() {
                    candidates.push(PathBuf::from(env_dir.trim()));
                }
            }
            if let Ok(cwd) = std::env::current_dir() {
                candidates.push(cwd.join("apps/web/dist"));
            }
            let manifest_rel = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../apps/web/dist");
            candidates.push(manifest_rel);
            if let Ok(exe) = std::env::current_exe() {
                if let Some(exe_dir) = exe.parent() {
                    candidates.push(exe_dir.join("web_dist"));
                    candidates.push(exe_dir.join("apps/web/dist"));
                }
            }
            for dir in candidates {
                if dir.join("index.html").is_file() {
                    return dir.canonicalize().ok().or(Some(dir));
                }
            }
            None
        }
    }
}

fn not_found_response(message: impl Into<String>) -> Response {
    let mut err: ToolResult<Value> = err_result(
        ToolError {
            code: ErrorCode::InvalidInput,
            message: message.into(),
            retryable: false,
            retry_after_ms: None,
            suggested_next_action: None,
        },
        ToolMetaInput::new(ToolMetaSource::LocalStore, 0.0),
    );
    err.hints = Some(vec![
        "前端尚未构建时请先执行 pnpm --filter @poe2-copilot/web build。".to_owned(),
    ]);
    json_response(&err, StatusCode::NOT_FOUND)
}

/// 严格沙箱化读取：拒绝 NUL、`\`、`..` 及软链接越界，确保目标文件位于 `root_dir` 内部。
async fn read_confined_asset(root_dir: &Path, relative_url_path: &str) -> Option<(Vec<u8>, PathBuf)> {
    if relative_url_path.contains('\0') || relative_url_path.contains('\\') {
        return None;
    }
    let trimmed = relative_url_path.trim_start_matches('/');
    if trimmed.is_empty() {
        return None;
    }

    let mut clean_rel = PathBuf::new();
    for comp in Path::new(trimmed).components() {
        match comp {
            Component::Normal(seg) => clean_rel.push(seg),
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => return None,
        }
    }
    if clean_rel.as_os_str().is_empty() {
        return None;
    }

    let canonical_root = tokio::fs::canonicalize(root_dir).await.ok()?;
    let candidate = canonical_root.join(&clean_rel);
    let canonical_target = tokio::fs::canonicalize(&candidate).await.ok()?;
    if !canonical_target.starts_with(&canonical_root) || canonical_target == canonical_root {
        return None;
    }
    let meta = tokio::fs::metadata(&canonical_target).await.ok()?;
    if !meta.is_file() {
        return None;
    }
    let bytes = tokio::fs::read(&canonical_target).await.ok()?;
    Some((bytes, canonical_target))
}

async fn read_external_pack_asset(
    assets_root_dir: Option<&Path>,
    relative_path: &str,
) -> Option<(Vec<u8>, PathBuf)> {
    let assets_root = assets_root_dir?;
    if relative_path.starts_with("/icons/") || relative_path.starts_with("/tree/") {
        return read_confined_asset(assets_root, relative_path).await;
    }
    if relative_path.starts_with("/locales/") {
        let dict_prefixed = format!("/dict{relative_path}");
        if let Some(found) = read_confined_asset(assets_root, &dict_prefixed).await {
            return Some(found);
        }
        return read_confined_asset(assets_root, relative_path).await;
    }
    None
}

fn asset_response(bytes: Vec<u8>, path: &Path, cache_control: &'static str) -> Response {
    let mime = mime_type_for_path(path);
    let mut resp = Response::new(Body::from(bytes));
    *resp.status_mut() = StatusCode::OK;
    resp.headers_mut()
        .insert("content-type", HeaderValue::from_static(mime));
    resp.headers_mut()
        .insert("cache-control", HeaderValue::from_static(cache_control));
    resp
}

/// 静态托管外置资源包（`userData/assets`）与前端构建目录（`web_dist`）：
/// - `/icons/*`、`/tree/*`、`/locales/*` 优先命中本地外置资源包缓存；
/// - 未命中回退 `web_dist`；
/// - 无扩展名的未知路径回退 `index.html`（SPA 路由）。
pub async fn serve_web_asset(
    web_dist_dir: Option<&Path>,
    raw_pathname: &str,
    assets_root_dir: Option<&Path>,
) -> Response {
    let decoded_cow = match urlencoding::decode(raw_pathname) {
        Ok(d) => d,
        Err(_) => return not_found_response("请求路径不是合法 URL 编码"),
    };
    let decoded = decoded_cow.as_ref();
    if decoded.contains('\0')
        || decoded.contains('\\')
        || decoded.split('/').any(|seg| seg == "..")
    {
        return not_found_response(format!("静态资源不存在：{decoded}"));
    }

    let relative = if decoded.is_empty() || decoded == "/" {
        "/index.html"
    } else {
        decoded
    };

    if let Some((data, file_path)) = read_external_pack_asset(assets_root_dir, relative).await {
        return asset_response(data, &file_path, "no-cache");
    }

    let Some(root_dir) = web_dist_dir else {
        return not_found_response("apps/web/dist 未构建，当前仅提供 /api 与 /ws 服务");
    };

    if let Some((data, file_path)) = read_confined_asset(root_dir, relative).await {
        let cache_ctrl = if relative.starts_with("/assets/") {
            "public, max-age=31536000, immutable"
        } else {
            "no-cache"
        };
        return asset_response(data, &file_path, cache_ctrl);
    }

    let has_extension = Path::new(relative.trim_start_matches('/'))
        .extension()
        .is_some();
    if !has_extension {
        if let Some((data, file_path)) = read_confined_asset(root_dir, "/index.html").await {
            return asset_response(data, &file_path, "no-cache");
        }
    }

    not_found_response(format!("静态资源不存在：{decoded}"))
}
