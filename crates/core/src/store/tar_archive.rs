use std::fs;
use std::io::{Read, Write};
use std::path::Path;

use flate2::read::GzDecoder;
use flate2::write::GzEncoder;
use flate2::Compression;

use crate::errors::{CoreError, CoreResult};

const BLOCK_SIZE: usize = 512;

#[derive(Debug, Clone)]
pub struct TarFileEntry {
    pub path: String,
    pub data: Vec<u8>,
    pub mode: Option<u32>,
}

impl TarFileEntry {
    pub fn new(path: impl Into<String>, data: impl Into<Vec<u8>>) -> Self {
        Self {
            path: path.into(),
            data: data.into(),
            mode: None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ExtractedTarStats {
    pub file_count: usize,
    pub total_bytes: usize,
}

pub fn sanitize_archive_entry_path(raw_path: &str) -> CoreResult<String> {
    let slash_normalized = raw_path.replace('\\', "/");
    let trimmed_dot = slash_normalized
        .trim_start_matches("./")
        .trim_start_matches('/')
        .to_owned();
    let trimmed = slash_normalized.trim();
    if trimmed.is_empty() {
        return Err(CoreError::invalid_input("资源包内存在空路径条目"));
    }
    if trimmed.starts_with('/')
        || (trimmed.len() >= 2
            && trimmed.as_bytes()[0].is_ascii_alphabetic()
            && trimmed.as_bytes()[1] == b':')
    {
        return Err(CoreError::invalid_input(format!(
            "资源包拒绝绝对路径条目：{raw_path}"
        )));
    }
    if trimmed.contains('\0') {
        return Err(CoreError::invalid_input(format!(
            "资源包拒绝路径穿越条目：{raw_path}"
        )));
    }

    let candidate = trimmed
        .strip_prefix("./")
        .unwrap_or(trimmed)
        .trim_start_matches("./");
    let _ = trimmed_dot;

    let mut segments: Vec<&str> = Vec::new();
    for seg in candidate.split('/') {
        if seg.is_empty() || seg == "." {
            continue;
        }
        if seg == ".." {
            return Err(CoreError::invalid_input(format!(
                "资源包拒绝路径穿越条目：{raw_path}"
            )));
        }
        segments.push(seg);
    }

    if segments.is_empty() {
        return Err(CoreError::invalid_input(format!(
            "资源包拒绝路径穿越条目：{raw_path}"
        )));
    }

    Ok(segments.join("/"))
}

fn read_c_string(block: &[u8], start: usize, length: usize) -> CoreResult<String> {
    let max = (start + length).min(block.len());
    let mut end = start;
    while end < max && block[end] != 0 {
        end += 1;
    }
    std::str::from_utf8(&block[start..end])
        .map(ToOwned::to_owned)
        .map_err(|_| CoreError::invalid_input("资源包 tar 条目文件名不是合法 UTF-8"))
}

fn read_octal(block: &[u8], start: usize, length: usize) -> CoreResult<usize> {
    let text = read_c_string(block, start, length)?;
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Ok(0);
    }
    usize::from_str_radix(trimmed, 8)
        .map_err(|_| CoreError::invalid_input(format!("资源包 tar 八进制字段损坏：{trimmed}")))
}

fn is_zero_block(block: &[u8]) -> bool {
    block.iter().all(|&b| b == 0)
}

fn parse_pax_path(pax_bytes: &[u8]) -> Option<String> {
    let text = std::str::from_utf8(pax_bytes).ok()?;
    let mut offset = 0usize;
    while offset < text.len() {
        let rest = &text[offset..];
        let space_rel = rest.find(' ')?;
        let record_len = rest[..space_rel].parse::<usize>().ok()?;
        if record_len == 0 || offset + record_len > text.len() {
            break;
        }
        let record_end = offset + record_len - 1;
        if offset + space_rel < record_end {
            let record = &text[offset + space_rel + 1..record_end];
            if let Some((k, v)) = record.split_once('=') {
                if k == "path" {
                    return Some(v.to_owned());
                }
            }
        }
        offset += record_len;
    }
    None
}

/// 安全解包 `.tar.gz` 字节流到目标目录：
/// - 拒绝任何 `..` / 绝对路径 / 盘符穿越；
/// - 拒绝符号链接、硬链接、设备节点等特殊文件类型；
/// - 仅允许常规文件（`'0'` / `'\0'`）与目录（`'5'`），以及标准 PAX / GNU 长文件名头。
pub fn extract_tar_gz_buffer(
    archive_gz: &[u8],
    destination_dir: impl AsRef<Path>,
) -> CoreResult<ExtractedTarStats> {
    let mut decoder = GzDecoder::new(archive_gz);
    let mut tar = Vec::new();
    decoder
        .read_to_end(&mut tar)
        .map_err(|_| CoreError::invalid_input("资源包不是合法的 gzip (.tar.gz) 压缩归档"))?;

    if tar.is_empty() || tar.len() % BLOCK_SIZE != 0 {
        return Err(CoreError::invalid_input(
            "资源包 tar 块长度不合法或文件不完整",
        ));
    }

    let root = destination_dir.as_ref();
    fs::create_dir_all(root).map_err(|err| {
        CoreError::store_io(format!(
            "创建解包目录 {} 失败：{err}",
            root.to_string_lossy()
        ))
    })?;

    let mut offset = 0usize;
    let mut next_override_path: Option<String> = None;
    let mut file_count = 0usize;
    let mut total_bytes = 0usize;

    while offset + BLOCK_SIZE <= tar.len() {
        let header = &tar[offset..offset + BLOCK_SIZE];
        offset += BLOCK_SIZE;
        if is_zero_block(header) {
            break;
        }

        let name = read_c_string(header, 0, 100)?;
        let mode = read_octal(header, 100, 8)? as u32;
        let size = read_octal(header, 124, 12)?;
        let type_flag = if header[156] == 0 {
            '0'
        } else {
            char::from(header[156])
        };
        let prefix = read_c_string(header, 345, 155)?;

        let padded_size = size.div_ceil(BLOCK_SIZE) * BLOCK_SIZE;
        if offset + padded_size > tar.len() {
            return Err(CoreError::invalid_input("资源包 tar 数据负载被截断"));
        }
        let payload = &tar[offset..offset + size];
        offset += padded_size;

        if type_flag == 'x' {
            next_override_path = parse_pax_path(payload);
            continue;
        }
        if type_flag == 'g' {
            continue;
        }
        if type_flag == 'L' {
            next_override_path = Some(read_c_string(payload, 0, payload.len())?);
            continue;
        }

        let raw_path = match next_override_path.take() {
            Some(override_path) => override_path,
            None if !prefix.is_empty() => format!("{prefix}/{name}"),
            None => name,
        };

        if type_flag == '5' || raw_path.ends_with('/') {
            let clean_dir = sanitize_archive_entry_path(raw_path.trim_end_matches('/'))?;
            let target_dir = root.join(&clean_dir);
            fs::create_dir_all(&target_dir)
                .map_err(|err| CoreError::store_io(format!("创建资源子目录失败：{err}")))?;
            continue;
        }

        if type_flag != '0' {
            return Err(CoreError::invalid_input(format!(
                "资源包包含不受支持或危险的 tar 条目类型 '{type_flag}'（{raw_path}）"
            )));
        }

        let clean_file = sanitize_archive_entry_path(&raw_path)?;
        let target_file = root.join(&clean_file);
        if let Some(parent) = target_file.parent() {
            fs::create_dir_all(parent)
                .map_err(|err| CoreError::store_io(format!("创建父目录失败：{err}")))?;
        }
        fs::write(&target_file, payload)
            .map_err(|err| CoreError::store_io(format!("写入解包文件失败：{err}")))?;

        #[cfg(unix)]
        if (mode & 0o111) != 0 {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&target_file, fs::Permissions::from_mode(0o755));
        }
        #[cfg(not(unix))]
        let _ = mode;

        file_count += 1;
        total_bytes += payload.len();
    }

    Ok(ExtractedTarStats {
        file_count,
        total_bytes,
    })
}

fn write_string_field(header: &mut [u8], start: usize, length: usize, value: &str) {
    let bytes = value.as_bytes();
    let copy_len = bytes.len().min(length);
    header[start..start + copy_len].copy_from_slice(&bytes[..copy_len]);
}

fn write_octal_field(header: &mut [u8], start: usize, length: usize, value: usize) {
    let digits = length - 1;
    let octal = format!("{value:0digits$o}");
    write_string_field(header, start, digits, &octal);
    header[start + digits] = 0;
}

fn build_ustar_header(
    name: &str,
    prefix: &str,
    size: usize,
    mode: u32,
    type_flag: u8,
) -> [u8; BLOCK_SIZE] {
    let mut header = [0u8; BLOCK_SIZE];
    write_string_field(&mut header, 0, 100, name);
    write_octal_field(&mut header, 100, 8, mode as usize);
    write_octal_field(&mut header, 108, 8, 0);
    write_octal_field(&mut header, 116, 8, 0);
    write_octal_field(&mut header, 124, 12, size);
    write_octal_field(&mut header, 136, 12, 0);
    header[148..156].fill(b' ');
    header[156] = type_flag;
    write_string_field(&mut header, 257, 6, "ustar\0");
    write_string_field(&mut header, 263, 2, "00");
    if !prefix.is_empty() {
        write_string_field(&mut header, 345, 155, prefix);
    }
    let checksum: usize = header.iter().map(|&b| usize::from(b)).sum();
    let chk_octal = format!("{checksum:06o}");
    write_string_field(&mut header, 148, 6, &chk_octal);
    header[154] = 0;
    header[155] = b' ';
    header
}

fn split_ustar_path(clean_path: &str) -> Option<(&str, &str)> {
    if clean_path.len() <= 100 {
        return Some((clean_path, ""));
    }
    let slash = clean_path.rfind('/')?;
    if slash == 0 {
        return None;
    }
    let prefix = &clean_path[..slash];
    let name = &clean_path[slash + 1..];
    if name.len() <= 100 && prefix.len() <= 155 {
        Some((name, prefix))
    } else {
        None
    }
}

/// 创建确定性（`mtime=0`、按路径字典序排列）的 `.tar.gz` 归档字节流。
pub fn create_tar_gz_buffer(entries: &[TarFileEntry]) -> CoreResult<Vec<u8>> {
    let mut sanitized: Vec<(String, &TarFileEntry)> = Vec::with_capacity(entries.len());
    for entry in entries {
        let clean = sanitize_archive_entry_path(&entry.path)?;
        sanitized.push((clean, entry));
    }
    sanitized.sort_by(|a, b| a.0.cmp(&b.0));

    let mut raw_tar = Vec::new();
    for (clean_path, entry) in sanitized {
        let mode = entry.mode.unwrap_or(0o644);
        if let Some((name, prefix)) = split_ustar_path(&clean_path) {
            raw_tar.extend_from_slice(&build_ustar_header(
                name,
                prefix,
                entry.data.len(),
                mode,
                b'0',
            ));
        } else {
            let mut long_name = clean_path.as_bytes().to_vec();
            long_name.push(0);
            raw_tar.extend_from_slice(&build_ustar_header(
                "././@LongLink",
                "",
                long_name.len(),
                0o644,
                b'L',
            ));
            raw_tar.extend_from_slice(&long_name);
            let pad = (BLOCK_SIZE - (long_name.len() % BLOCK_SIZE)) % BLOCK_SIZE;
            if pad > 0 {
                raw_tar.resize(raw_tar.len() + pad, 0);
            }
            let truncated: String = clean_path.chars().take(99).collect();
            raw_tar.extend_from_slice(&build_ustar_header(
                &truncated,
                "",
                entry.data.len(),
                mode,
                b'0',
            ));
        }
        raw_tar.extend_from_slice(&entry.data);
        let pad = (BLOCK_SIZE - (entry.data.len() % BLOCK_SIZE)) % BLOCK_SIZE;
        if pad > 0 {
            raw_tar.resize(raw_tar.len() + pad, 0);
        }
    }
    raw_tar.resize(raw_tar.len() + BLOCK_SIZE * 2, 0);

    let mut encoder = GzEncoder::new(Vec::new(), Compression::best());
    encoder
        .write_all(&raw_tar)
        .map_err(|err| CoreError::internal(format!("压缩 tar.gz 失败：{err}")))?;
    encoder
        .finish()
        .map_err(|err| CoreError::internal(format!("完成 tar.gz 压缩失败：{err}")))
}
