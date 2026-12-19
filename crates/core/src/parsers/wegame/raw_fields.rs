use serde_json::{Map, Value};

pub fn as_record(value: Option<&Value>) -> Option<&Map<String, Value>> {
    value.and_then(Value::as_object)
}

pub fn as_array(value: Option<&Value>) -> Vec<&Value> {
    match value {
        None | Some(Value::Null) => Vec::new(),
        Some(Value::Array(items)) => items.iter().collect(),
        Some(single) => vec![single],
    }
}

pub fn read_string(node: Option<&Map<String, Value>>, key: &str) -> Option<String> {
    let raw = node?.get(key)?.as_str()?.trim();
    if raw.is_empty() {
        None
    } else {
        Some(raw.to_owned())
    }
}

/// WeGame 数值字段大多是数字字符串（如 `life: "1791"`），少数是 number。
pub fn read_number(node: Option<&Map<String, Value>>, key: &str) -> Option<f64> {
    match node?.get(key)? {
        Value::Number(n) => n.as_f64().filter(|v| v.is_finite()),
        Value::String(s) => {
            let trimmed = s.trim();
            if trimmed.is_empty() {
                return None;
            }
            trimmed.parse::<f64>().ok().filter(|v| v.is_finite())
        }
        _ => None,
    }
}

pub fn read_int_i32(node: Option<&Map<String, Value>>, key: &str) -> Option<i32> {
    read_number(node, key).map(|v| v.trunc() as i32)
}

pub fn read_int_i64(node: Option<&Map<String, Value>>, key: &str) -> Option<i64> {
    read_number(node, key).map(|v| v.trunc() as i64)
}

/// 复刻 V8 `Object.entries` 键枚举顺序：非负整数索引按数值升序优先，其余字符串键按原顺序排列。
pub fn v8_ordered_entries(map: &Map<String, Value>) -> Vec<(&str, &Value)> {
    let mut int_entries: Vec<(u64, &str, &Value)> = Vec::new();
    let mut str_entries: Vec<(&str, &Value)> = Vec::new();

    for (k, v) in map {
        if let Ok(idx) = k.parse::<u64>() {
            if idx.to_string() == *k {
                int_entries.push((idx, k.as_str(), v));
                continue;
            }
        }
        str_entries.push((k.as_str(), v));
    }

    int_entries.sort_by_key(|(idx, _, _)| *idx);
    let mut out: Vec<(&str, &Value)> = Vec::with_capacity(map.len());
    for (_, k, v) in int_entries {
        out.push((k, v));
    }
    out.extend(str_entries);
    out
}
