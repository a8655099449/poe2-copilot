use std::io::{Read, Write};

use base64::engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD};
use base64::Engine as _;
use flate2::read::{DeflateDecoder, GzDecoder, ZlibDecoder};
use flate2::write::{GzEncoder, ZlibEncoder};
use flate2::Compression;
use poe2_contracts::{
    CharacterBundle, CHARACTER_BUNDLE_FORMAT, CHARACTER_SHARE_MAX_LENGTH, CHARACTER_SHARE_PREFIX,
};

use crate::errors::{CoreError, CoreResult};

const MAX_POB_XML_BYTES: usize = 32 * 1024 * 1024;
const MAX_CHARACTER_BYTES: usize = 8 * 1024 * 1024;

fn read_bounded<R: Read>(reader: R, max_bytes: usize) -> Result<Vec<u8>, std::io::Error> {
    let mut limited = reader.take((max_bytes as u64) + 1);
    let mut buf = Vec::new();
    limited.read_to_end(&mut buf)?;
    if buf.len() > max_bytes {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "decompressed payload exceeds limit",
        ));
    }
    Ok(buf)
}

/// PoB2 分享码 → XML：URL-safe Base64 解码后做 zlib inflate（兼容 raw deflate 回退）。
pub fn decode_pob_code(code: &str) -> CoreResult<String> {
    let cleaned: String = code.chars().filter(|ch| !ch.is_whitespace()).collect();
    if cleaned.is_empty() {
        return Err(CoreError::pob_parse("PoB2 分享码为空"));
    }
    if !cleaned
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'+' | b'/' | b'='))
    {
        return Err(CoreError::pob_parse(
            "PoB2 分享码包含非法字符（应为 URL-safe Base64）",
        ));
    }

    let mut normalized: String = cleaned
        .chars()
        .map(|ch| match ch {
            '-' => '+',
            '_' => '/',
            other => other,
        })
        .collect();
    let pad = (4 - (normalized.len() % 4)) % 4;
    for _ in 0..pad {
        normalized.push('=');
    }

    let compressed = STANDARD
        .decode(normalized.as_bytes())
        .map_err(|_| CoreError::pob_parse("PoB2 分享码包含非法字符（应为 URL-safe Base64）"))?;
    if compressed.is_empty() {
        return Err(CoreError::pob_parse("PoB2 分享码 Base64 解码结果为空"));
    }

    let xml_bytes = match read_bounded(ZlibDecoder::new(compressed.as_slice()), MAX_POB_XML_BYTES) {
        Ok(bytes) => bytes,
        Err(_) => read_bounded(DeflateDecoder::new(compressed.as_slice()), MAX_POB_XML_BYTES)
            .map_err(|_| {
                CoreError::pob_parse("PoB2 分享码 zlib 解压失败，可能不是 PoE 2 的 PoB 分享码")
            })?,
    };

    let xml = String::from_utf8(xml_bytes).map_err(|_| {
        CoreError::pob_parse("PoB2 分享码解压后不是有效 UTF-8 XML，请确认复制的是 PoE 2 版本分享码")
    })?;
    if !xml.contains('<') {
        return Err(CoreError::pob_parse(
            "PoB2 分享码解压后不是 XML，请确认复制的是 PoE 2 版本分享码",
        ));
    }
    Ok(xml)
}

/// XML → PoB2 分享码（zlib deflate + URL-safe Base64 无填充）。
pub fn encode_pob_code(xml: &str) -> CoreResult<String> {
    let mut encoder = ZlibEncoder::new(Vec::new(), Compression::default());
    encoder
        .write_all(xml.as_bytes())
        .map_err(|err| CoreError::pob_parse(format!("PoB2 分享码压缩失败：{err}")))?;
    let deflated = encoder
        .finish()
        .map_err(|err| CoreError::pob_parse(format!("PoB2 分享码压缩失败：{err}")))?;
    Ok(URL_SAFE_NO_PAD.encode(deflated))
}

/// 将完整角色包（含背包、草稿与原始 XML）压缩为 `POE2C1-` 角色分享码。
pub fn encode_character_share(bundle: &CharacterBundle) -> CoreResult<String> {
    let data = serde_json::to_vec(bundle)
        .map_err(|err| CoreError::invalid_input(format!("角色包序列化失败：{err}")))?;
    if data.len() <= MAX_CHARACTER_BYTES {
        let mut encoder = GzEncoder::new(Vec::new(), Compression::default());
        encoder
            .write_all(&data)
            .map_err(|err| CoreError::invalid_input(format!("角色分享码压缩失败：{err}")))?;
        let compressed = encoder
            .finish()
            .map_err(|err| CoreError::invalid_input(format!("角色分享码压缩失败：{err}")))?;
        let share_code = format!(
            "{CHARACTER_SHARE_PREFIX}{}",
            URL_SAFE_NO_PAD.encode(compressed)
        );
        if share_code.len() <= CHARACTER_SHARE_MAX_LENGTH {
            return Ok(share_code);
        }
    }
    Err(CoreError::invalid_input(
        "角色数据超出分享码大小限制，可导出为角色文件。",
    ))
}

/// 解包 `POE2C1-` 角色分享码为原始 JSON 字符串。
pub fn unpack_character_share(raw_code: &str) -> CoreResult<String> {
    let code: String = raw_code.chars().filter(|ch| !ch.is_whitespace()).collect();
    if code.len() > CHARACTER_SHARE_MAX_LENGTH || !code.starts_with(CHARACTER_SHARE_PREFIX) {
        return Err(CoreError::invalid_input(
            "角色分享码格式错误或版本不支持。",
        ));
    }
    let encoded = &code[CHARACTER_SHARE_PREFIX.len()..];
    if encoded.is_empty()
        || !encoded
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return Err(CoreError::invalid_input(
            "角色分享码格式错误或版本不支持。",
        ));
    }

    let compressed = URL_SAFE_NO_PAD
        .decode(encoded.as_bytes())
        .map_err(|_| CoreError::invalid_input("角色分享码已损坏或超出大小限制。"))?;
    if URL_SAFE_NO_PAD.encode(&compressed) != encoded {
        return Err(CoreError::invalid_input(
            "角色分享码已损坏或超出大小限制。",
        ));
    }
    let decompressed = read_bounded(GzDecoder::new(compressed.as_slice()), MAX_CHARACTER_BYTES)
        .map_err(|_| CoreError::invalid_input("角色分享码已损坏或超出大小限制。"))?;
    String::from_utf8(decompressed)
        .map_err(|_| CoreError::invalid_input("角色分享码已损坏或超出大小限制。"))
}

/// 解析并校验 `CharacterBundle` JSON（含 `format` 与 `version == 1` 校验）。
pub fn parse_character_bundle(json_text: &str) -> CoreResult<CharacterBundle> {
    let bundle: CharacterBundle = serde_json::from_str(json_text)
        .map_err(|err| CoreError::invalid_input(format!("角色包格式无效：{err}")))?;
    if bundle.format != CHARACTER_BUNDLE_FORMAT || bundle.version != 1 {
        return Err(CoreError::invalid_input(
            "角色文件格式错误或版本不支持。",
        ));
    }
    if bundle.xml.trim().is_empty() {
        return Err(CoreError::invalid_input("角色文件缺少 PoB2 XML 数据。"));
    }
    Ok(bundle)
}
