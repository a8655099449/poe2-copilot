use std::sync::OnceLock;
use std::time::Duration;

use regex::Regex;
use reqwest::header::{HeaderMap, HeaderValue, ACCEPT, REFERER, USER_AGENT};
use reqwest::Url;

use crate::errors::{CoreError, CoreResult};
use crate::parsers::pob2::decode_pob_code;

use super::har::select_character;

const DEFAULT_TIMEOUT_MS: u64 = 15_000;
const POE_NINJA_ORIGIN: &str = "https://poe.ninja";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PoeNinjaCharacterTarget {
    pub page_url: String,
    pub league: String,
    pub account: String,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PoeNinjaPageState {
    pub version: String,
    pub overview: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PoeNinjaExtractResult {
    pub pob_code: String,
    pub character_name: Option<String>,
    pub account: Option<String>,
    pub league: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PoeNinjaFetchResult {
    pub xml: String,
    pub character_name: Option<String>,
    pub account: Option<String>,
    pub league: Option<String>,
}

/// 解析 `poe.ninja` PoE2 角色详情页 URL。
pub fn parse_poe_ninja_character_url(input: &str) -> CoreResult<PoeNinjaCharacterTarget> {
    static PATH_RE: OnceLock<Regex> = OnceLock::new();
    let path_re = PATH_RE.get_or_init(|| {
        Regex::new(r"^/(?:zh-tw/)?poe2/builds/([^/]+)/character/([^/]+)/([^/]+)/?$")
            .expect("character path regex")
    });

    let trimmed = input.trim();
    if trimmed.is_empty() {
        return Err(CoreError::invalid_input("poe.ninja 角色链接不能为空"));
    }
    let parsed = Url::parse(trimmed).map_err(|_| {
        CoreError::invalid_input(
            "无法解析 poe.ninja 链接；请粘贴形如 https://poe.ninja/poe2/builds/<league>/character/<account>/<name> 的角色页地址",
        )
    })?;
    if !matches!(parsed.host_str(), Some("poe.ninja" | "www.poe.ninja")) {
        return Err(CoreError::invalid_input(
            "非 poe.ninja 域名；请粘贴 https://poe.ninja/poe2/builds/... 角色页地址",
        ));
    }
    let Some(cap) = path_re.captures(parsed.path()) else {
        return Err(CoreError::invalid_input(
            "poe.ninja 链接路径不匹配 PoE2 角色页格式",
        ));
    };
    let raw_league = cap.get(1).map_or("", |m| m.as_str());
    let raw_account = cap.get(2).map_or("", |m| m.as_str());
    let raw_name = cap.get(3).map_or("", |m| m.as_str());

    let league = urlencoding::decode(raw_league)
        .map_err(|_| CoreError::invalid_input("poe.ninja 链接 league 编码无效"))?
        .into_owned();
    let account = urlencoding::decode(raw_account)
        .map_err(|_| CoreError::invalid_input("poe.ninja 链接 account 编码无效"))?
        .into_owned();
    let name = urlencoding::decode(raw_name)
        .map_err(|_| CoreError::invalid_input("poe.ninja 链接角色名编码无效"))?
        .into_owned();

    let page_url = format!(
        "{POE_NINJA_ORIGIN}/poe2/builds/{}/character/{}/{}",
        urlencoding::encode(&league),
        urlencoding::encode(&account),
        urlencoding::encode(&name)
    );
    Ok(PoeNinjaCharacterTarget {
        page_url,
        league,
        account,
        name,
    })
}

/// 从 `poe.ninja` 角色页 SSR HTML 中提取构建索引 hash（`version`）与可选 `overview`。
pub fn extract_poe_ninja_page_state(html: &str) -> CoreResult<PoeNinjaPageState> {
    static VERSION_RE: OnceLock<Regex> = OnceLock::new();
    static OVERVIEW_RE: OnceLock<Regex> = OnceLock::new();

    let version_re = VERSION_RE.get_or_init(|| {
        Regex::new(
            r#"(?i)(?:&quot;|")version(?:&quot;|")\s*:\s*\[\s*0\s*,\s*(?:&quot;|")([a-f0-9]{32,128})(?:&quot;|")\s*\]"#,
        )
        .expect("version hash re")
    });
    let overview_re = OVERVIEW_RE.get_or_init(|| {
        Regex::new(
            r#"(?i)(?:&quot;|")(?:overview|snapshotName)(?:&quot;|")\s*:\s*\[\s*0\s*,\s*(?:&quot;|")([a-z0-9_-]+)(?:&quot;|")\s*\]"#,
        )
        .expect("overview re")
    });

    let Some(version) = version_re
        .captures(html)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().to_owned())
    else {
        return Err(CoreError::pob_parse(
            "未能从 poe.ninja 页面 HTML 中提取构建索引 version hash，页面结构可能已变更",
        ));
    };
    let overview = overview_re
        .captures(html)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().to_owned());

    Ok(PoeNinjaPageState { version, overview })
}

pub fn extract_poe_ninja_character_json(
    raw_text: &str,
    character_id: Option<&str>,
) -> CoreResult<PoeNinjaExtractResult> {
    let record = select_character(raw_text, character_id)?;
    Ok(PoeNinjaExtractResult {
        pob_code: record.path_of_building_export,
        character_name: record.name,
        account: record.account,
        league: record.league,
    })
}

fn cloudflare_error() -> CoreError {
    CoreError::unsupported_operation(
        "poe.ninja 启用了 Cloudflare 防护（HTTP 403），本地直连无法自动绕过；请在浏览器打开该角色页点击「Copy PoB code」走 pob_code 导入，或保存浏览器请求记录（.har / 角色 JSON）后使用 poe_ninja_file 导入",
    )
}

fn browser_headers(referer: Option<&str>) -> HeaderMap {
    let mut headers = HeaderMap::new();
    headers.insert(
        USER_AGENT,
        HeaderValue::from_static(
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        ),
    );
    if let Some(ref_url) = referer {
        headers.insert(
            ACCEPT,
            HeaderValue::from_static("application/json, text/plain, */*"),
        );
        if let Ok(val) = HeaderValue::from_str(ref_url) {
            headers.insert(REFERER, val);
        }
    } else {
        headers.insert(
            ACCEPT,
            HeaderValue::from_static("text/html,application/xhtml+xml"),
        );
    }
    headers
}

/// 尝试通过两段式只读请求拉取 `poe.ninja` PoE2 角色构筑并解码为 PoB2 XML；
/// 若遇 Cloudflare 403 拦截，直接返回可操作的降级提示而不做绕过。
pub async fn fetch_poe_ninja_character(
    url_input: &str,
    client: Option<&reqwest::Client>,
    timeout_ms: Option<u64>,
) -> CoreResult<PoeNinjaFetchResult> {
    let target = parse_poe_ninja_character_url(url_input)?;
    let timeout = Duration::from_millis(timeout_ms.unwrap_or(DEFAULT_TIMEOUT_MS));

    let owned_client;
    let http = match client {
        Some(c) => c,
        None => {
            owned_client = reqwest::Client::builder()
                .timeout(timeout)
                .build()
                .map_err(|err| CoreError::internal(format!("创建 HTTP 客户端失败：{err}")))?;
            &owned_client
        }
    };

    let page_res = http
        .get(&target.page_url)
        .headers(browser_headers(None))
        .timeout(timeout)
        .send()
        .await
        .map_err(|err| {
            CoreError::internal(format!(
                "无法访问 poe.ninja 角色页：{err}；请检查网络或改用 pob_code / poe_ninja_file 导入"
            ))
        })?;

    if page_res.status().as_u16() == 403 {
        return Err(cloudflare_error());
    }
    if !page_res.status().is_success() {
        return Err(CoreError::pob_parse(format!(
            "poe.ninja 角色页返回 HTTP {}",
            page_res.status().as_u16()
        )));
    }

    let html = page_res.text().await.map_err(|err| {
        CoreError::internal(format!("读取 poe.ninja 角色页内容失败：{err}"))
    })?;
    if html.contains("cf-browser-verification") || html.contains("Just a moment...") {
        return Err(cloudflare_error());
    }
    let state = extract_poe_ninja_page_state(&html)?;

    let mut api_url = Url::parse(&format!(
        "{POE_NINJA_ORIGIN}/api/protected/characters/poe2/builds/{}/character",
        state.version
    ))
    .map_err(|err| CoreError::internal(format!("构造 poe.ninja API URL 失败：{err}")))?;
    {
        let mut qp = api_url.query_pairs_mut();
        qp.append_pair("account", &target.account);
        qp.append_pair("name", &target.name);
        if let Some(ref ov) = state.overview {
            qp.append_pair("overview", ov);
        }
    }

    let api_res = http
        .get(api_url)
        .headers(browser_headers(Some(&target.page_url)))
        .timeout(timeout)
        .send()
        .await
        .map_err(|err| {
            CoreError::internal(format!(
                "无法访问 poe.ninja 角色数据接口：{err}；请检查网络或改用 pob_code / poe_ninja_file 导入"
            ))
        })?;

    if api_res.status().as_u16() == 403 {
        return Err(cloudflare_error());
    }
    if !api_res.status().is_success() {
        return Err(CoreError::pob_parse(format!(
            "poe.ninja 角色数据接口返回 HTTP {}",
            api_res.status().as_u16()
        )));
    }

    let api_text = api_res.text().await.map_err(|err| {
        CoreError::internal(format!("读取 poe.ninja 角色数据失败：{err}"))
    })?;
    let extracted = extract_poe_ninja_character_json(&api_text, None)?;
    let xml = decode_pob_code(&extracted.pob_code)?;

    Ok(PoeNinjaFetchResult {
        xml,
        character_name: extracted.character_name.or(Some(target.name)),
        account: extracted.account,
        league: extracted.league,
    })
}
