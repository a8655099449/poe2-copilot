use std::collections::{BTreeMap, HashSet};
use std::sync::OnceLock;

use poe2_contracts::{NinjaDamageShare, NinjaRowStat};
use regex::Regex;

use crate::errors::{CoreError, CoreResult};

const MAX_SAFE_INTEGER: u64 = 9_007_199_254_740_991;
const MAX_PROTO_FIELDS: usize = 50_000;

const NINJA_GROUP_KEYS: &[&str] = &[
    "skills",
    "keypassives",
    "items",
    "weaponmode",
    "allskills",
    "spiritgems",
    "traits",
    "anointed",
    "class",
];

const NINJA_ROW_STAT_SPECS: &[(&str, NinjaRowStat)] = &[
    ("rate", NinjaRowStat::Rate),
    ("critchance", NinjaRowStat::Critchance),
    ("critmulti", NinjaRowStat::Critmulti),
    ("hitchance", NinjaRowStat::Hitchance),
    ("projectiles", NinjaRowStat::Projectiles),
    ("forks", NinjaRowStat::Forks),
    ("chains", NinjaRowStat::Chains),
    ("splits", NinjaRowStat::Splits),
    ("pierces", NinjaRowStat::Pierces),
    ("aoeradius", NinjaRowStat::Aoeradius),
    ("duration", NinjaRowStat::Duration),
];

fn invalid<T>() -> CoreResult<T> {
    Err(CoreError::ninja_har_invalid("榜单响应不完整或格式不受支持"))
}

fn invalid_err() -> CoreError {
    CoreError::ninja_har_invalid("榜单响应不完整或格式不受支持")
}

#[derive(Clone)]
enum Field<'a> {
    Uint(u64),
    Blob(&'a [u8]),
}

struct WireReader<'a> {
    data: &'a [u8],
    pos: usize,
}

impl<'a> WireReader<'a> {
    fn new(data: &'a [u8]) -> Self {
        Self { data, pos: 0 }
    }

    fn done(&self) -> bool {
        self.pos == self.data.len()
    }

    fn uint(&mut self) -> CoreResult<u64> {
        let mut value: u64 = 0;
        for i in 0..8u32 {
            let Some(&byte) = self.data.get(self.pos) else {
                return invalid();
            };
            self.pos += 1;
            let chunk = u64::from(byte & 0x7f)
                .checked_mul(1u64 << (7 * i))
                .ok_or_else(invalid_err)?;
            value = value.checked_add(chunk).ok_or_else(invalid_err)?;
            if byte < 128 && value <= MAX_SAFE_INTEGER {
                return Ok(value);
            }
        }
        invalid()
    }

    fn take(&mut self, length: usize) -> CoreResult<&'a [u8]> {
        if length > self.data.len().saturating_sub(self.pos) {
            return invalid();
        }
        let start = self.pos;
        self.pos += length;
        Ok(&self.data[start..self.pos])
    }
}

struct Message<'a> {
    fields: BTreeMap<u64, Vec<Field<'a>>>,
}

impl<'a> Message<'a> {
    fn parse(bytes: &'a [u8]) -> CoreResult<Self> {
        let mut r = WireReader::new(bytes);
        let mut fields: BTreeMap<u64, Vec<Field<'a>>> = BTreeMap::new();
        let mut n: usize = 0;
        while !r.done() {
            let tag = r.uint()?;
            let key = tag / 8;
            let wire = tag % 8;
            if key == 0 || n >= MAX_PROTO_FIELDS {
                return invalid();
            }
            n += 1;
            if wire == 1 || wire == 5 {
                r.take(if wire == 1 { 8 } else { 4 })?;
                continue;
            }
            let value = match wire {
                0 => Field::Uint(r.uint()?),
                2 => {
                    let len = usize::try_from(r.uint()?).map_err(|_| invalid_err())?;
                    Field::Blob(r.take(len)?)
                }
                _ => return invalid(),
            };
            fields.entry(key).or_default().push(value);
        }
        Ok(Self { fields })
    }

    fn blobs(&self, key: u64) -> CoreResult<Vec<&'a [u8]>> {
        let Some(list) = self.fields.get(&key) else {
            return Ok(Vec::new());
        };
        let mut out = Vec::with_capacity(list.len());
        for item in list {
            match item {
                Field::Blob(b) => out.push(*b),
                Field::Uint(_) => return invalid(),
            }
        }
        Ok(out)
    }

    fn messages(&self, key: u64) -> CoreResult<Vec<Message<'a>>> {
        self.blobs(key)?
            .into_iter()
            .map(Message::parse)
            .collect()
    }

    fn text(&self, key: u64) -> CoreResult<String> {
        let blobs = self.blobs(key)?;
        let Some(first) = blobs.first() else {
            return Ok(String::new());
        };
        Ok(String::from_utf8_lossy(first).into_owned())
    }

    fn uint(&self, key: u64) -> CoreResult<u64> {
        let Some(first) = self.fields.get(&key).and_then(|list| list.first()) else {
            return Ok(0);
        };
        match first {
            Field::Uint(v) => Ok(*v),
            Field::Blob(_) => invalid(),
        }
    }

    fn numbers(&self, key: u64, limit: usize) -> CoreResult<Vec<u64>> {
        let Some(list) = self.fields.get(&key) else {
            return Ok(Vec::new());
        };
        let mut out = Vec::new();
        for item in list {
            match item {
                Field::Uint(v) => out.push(*v),
                Field::Blob(bytes) => {
                    let mut r = WireReader::new(bytes);
                    while !r.done() {
                        if out.len() >= limit {
                            return invalid();
                        }
                        out.push(r.uint()?);
                    }
                }
            }
            if out.len() > limit {
                return invalid();
            }
        }
        Ok(out)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NinjaDictionary {
    pub kind: String,
    pub names: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NinjaRow {
    pub stats: BTreeMap<NinjaRowStat, String>,
    pub dps_mode: Option<u64>,
    pub identity: String,
    pub class_id: u64,
    pub level: u64,
    pub life: u64,
    pub energy_shield: u64,
    pub skills: Vec<u64>,
    pub keypassives: Vec<u64>,
    pub dps_skill: Option<u64>,
    pub dps: Option<String>,
    pub ehp: Option<String>,
    pub damage_share: Option<NinjaDamageShare>,
}

pub type Frequency = Vec<(u64, u64)>;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Board {
    pub matched: u64,
    pub column_count: u64,
    pub rows: Vec<NinjaRow>,
    pub dictionaries: BTreeMap<String, String>,
    pub groups: Vec<(String, Frequency)>,
}

pub fn identity(account: &str, name: &str) -> String {
    serde_json::to_string(&(account, name)).unwrap_or_else(|_| format!("[\"{account}\",\"{name}\"]"))
}

fn is_valid_dict_kind(kind: &str) -> bool {
    (1..=24).contains(&kind.len()) && kind.bytes().all(|b| b.is_ascii_lowercase())
}

fn is_valid_sha1_hex(hash: &str) -> bool {
    hash.len() == 40
        && hash
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

pub fn parse_dictionary(bytes: &[u8]) -> CoreResult<NinjaDictionary> {
    let outer = Message::parse(bytes)?;
    let nested = if outer.blobs(2)?.is_empty() {
        Some(
            outer
                .messages(1)?
                .into_iter()
                .next()
                .ok_or_else(invalid_err)?,
        )
    } else {
        None
    };
    let table = nested.as_ref().unwrap_or(&outer);
    let kind = table.text(1)?;
    let raw_names = table.blobs(2)?;
    if !is_valid_dict_kind(&kind) || raw_names.is_empty() {
        return invalid();
    }
    let mut names = Vec::with_capacity(raw_names.len());
    for raw in raw_names {
        let s = std::str::from_utf8(raw).map_err(|_| invalid_err())?;
        if s.chars().count() > 140 || s.chars().any(|c| c.is_control() || c == '\u{FFFD}') {
            return invalid();
        }
        names.push(s.to_owned());
    }
    Ok(NinjaDictionary { kind, names })
}

pub fn parse_board(bytes: &[u8]) -> CoreResult<Board> {
    static DISPLAY_NUM_RE: OnceLock<Regex> = OnceLock::new();
    static STAT_VAL_RE: OnceLock<Regex> = OnceLock::new();

    let display_re = DISPLAY_NUM_RE
        .get_or_init(|| Regex::new(r"(?i)^\d+(?:\.\d+)?[kmb]?$").expect("display num re"));
    let stat_re = STAT_VAL_RE
        .get_or_init(|| Regex::new(r"^\d{1,12}(?:\.\d{1,6})?[%ms]?$").expect("stat val re"));

    let outer = Message::parse(bytes)?;
    let data = outer
        .messages(1)?
        .into_iter()
        .next()
        .ok_or_else(invalid_err)?;
    let matched = data.uint(1)?;

    let mut groups: Vec<(String, Frequency)> = Vec::new();
    for group in data.messages(2)? {
        let key = group.text(1)?;
        if !NINJA_GROUP_KEYS.contains(&key.as_str()) {
            continue;
        }
        let mut items: Frequency = Vec::new();
        for hit in group.messages(3)? {
            let count = hit.uint(2)?;
            if count > matched {
                return invalid();
            }
            if count > 0 {
                let id = hit.uint(1)?;
                if let Some(existing) = items.iter_mut().find(|(k, _)| *k == id) {
                    existing.1 = count;
                } else {
                    items.push((id, count));
                }
            }
        }
        if let Some(existing_group) = groups.iter_mut().find(|(k, _)| *k == key) {
            existing_group.1 = items;
        } else {
            groups.push((key, items));
        }
    }

    let mut dictionaries = BTreeMap::new();
    for pair in data.messages(6)? {
        let key = pair.text(1)?;
        let hash = pair.text(2)?;
        if is_valid_dict_kind(&key) && is_valid_sha1_hex(&hash) {
            dictionaries.insert(key, hash);
        }
    }

    let mut cols: BTreeMap<String, Message<'_>> = BTreeMap::new();
    for col in data.messages(12)? {
        let col_name = col.text(1)?;
        cols.insert(col_name, col);
    }

    if cols.is_empty() && !groups.is_empty() {
        return Ok(Board {
            matched,
            column_count: 0,
            rows: Vec::new(),
            dictionaries,
            groups,
        });
    }

    let size_u64 = cols
        .get("name")
        .ok_or_else(invalid_err)?
        .uint(13)?;
    if size_u64 > 5000 || size_u64 > matched || (size_u64 == 0 && matched > 0) {
        return invalid();
    }
    let size = size_u64 as usize;

    let check_len = |key: &str, len: usize| -> CoreResult<()> {
        let col = cols.get(key).ok_or_else(invalid_err)?;
        if col.uint(13)? != size_u64 || len != size {
            return invalid();
        }
        Ok(())
    };

    let numeric = |key: &str| -> CoreResult<Vec<u64>> {
        let values = cols
            .get(key)
            .ok_or_else(invalid_err)?
            .numbers(6, 5000)?;
        check_len(key, values.len())?;
        Ok(values)
    };

    let strings = |key: &str| -> CoreResult<Vec<String>> {
        let values: Vec<String> = cols
            .get(key)
            .ok_or_else(invalid_err)?
            .blobs(7)?
            .into_iter()
            .map(|b| String::from_utf8_lossy(b).trim().to_owned())
            .collect();
        check_len(key, values.len())?;
        Ok(values)
    };

    let lists = |key: &str| -> CoreResult<Vec<Vec<u64>>> {
        let msgs = cols.get(key).ok_or_else(invalid_err)?.messages(9)?;
        let mut values = Vec::with_capacity(msgs.len());
        for m in msgs {
            let raw = m.numbers(1, 100)?;
            let mut seen = HashSet::new();
            let mut dedup = Vec::new();
            for id in raw {
                if seen.insert(id) {
                    dedup.push(id);
                }
            }
            values.push(dedup);
        }
        check_len(key, values.len())?;
        Ok(values)
    };

    let accounts = strings("account")?;
    let names = strings("name")?;
    let classes = numeric("class")?;
    let levels = numeric("level")?;
    let life = numeric("life")?;
    let es = numeric("energyshield")?;
    let skills = lists("skills")?;
    let passives = lists("keypassives")?;

    let pair_budget: usize = skills
        .iter()
        .map(|ids| ids.len().saturating_mul(ids.len().saturating_sub(1)) / 2)
        .sum();
    if pair_budget > 200_000 {
        return invalid();
    }

    let dps = if cols.contains_key("dps.total") {
        strings("dps.total")?
    } else {
        Vec::new()
    };
    let ehp = if cols.contains_key("ehp__str") {
        strings("ehp__str")?
    } else {
        Vec::new()
    };
    let main = if cols.contains_key("dps.skill") {
        numeric("dps.skill")?
    } else {
        Vec::new()
    };
    let mode = if cols.contains_key("dps.mode") {
        numeric("dps.mode")?
    } else {
        Vec::new()
    };

    let mut extra: Vec<(NinjaRowStat, Vec<String>)> = Vec::new();
    for &(stat_name, stat_enum) in NINJA_ROW_STAT_SPECS {
        let col_key = format!("{stat_name}.total");
        if cols.contains_key(&col_key) {
            extra.push((stat_enum, strings(&col_key)?));
        }
    }

    let share_physical = if cols.contains_key("dps.physical") {
        Some(numeric("dps.physical")?)
    } else {
        None
    };
    let share_lightning = if cols.contains_key("dps.lightning") {
        Some(numeric("dps.lightning")?)
    } else {
        None
    };
    let share_cold = if cols.contains_key("dps.cold") {
        Some(numeric("dps.cold")?)
    } else {
        None
    };
    let share_fire = if cols.contains_key("dps.fire") {
        Some(numeric("dps.fire")?)
    } else {
        None
    };
    let share_chaos = if cols.contains_key("dps.chaos") {
        Some(numeric("dps.chaos")?)
    } else {
        None
    };

    let display = |val: Option<&String>| -> Option<String> {
        val.filter(|v| !v.is_empty() && display_re.is_match(v))
            .cloned()
    };

    let mut rows = Vec::with_capacity(size);
    for i in 0..size {
        let account = &accounts[i];
        let name = &names[i];
        if account.is_empty() || name.is_empty() {
            return invalid();
        }
        let dps_val = display(dps.get(i));
        let ehp_val = display(ehp.get(i));
        let mut stats = BTreeMap::new();
        for (stat_key, values) in &extra {
            if let Some(dv) = values.get(i) {
                if !dv.is_empty() && stat_re.is_match(dv) {
                    stats.insert(*stat_key, dv.clone());
                }
            }
        }

        let damage_share = if dps_val.is_some() {
            match (
                share_physical.as_ref().and_then(|a| a.get(i)).copied(),
                share_lightning.as_ref().and_then(|a| a.get(i)).copied(),
                share_cold.as_ref().and_then(|a| a.get(i)).copied(),
                share_fire.as_ref().and_then(|a| a.get(i)).copied(),
                share_chaos.as_ref().and_then(|a| a.get(i)).copied(),
            ) {
                (Some(physical), Some(lightning), Some(cold), Some(fire), Some(chaos))
                    if physical + lightning + cold + fire + chaos == 100 =>
                {
                    Some(NinjaDamageShare {
                        physical,
                        lightning,
                        cold,
                        fire,
                        chaos,
                    })
                }
                _ => None,
            }
        } else {
            None
        };

        rows.push(NinjaRow {
            stats,
            dps_mode: if dps_val.is_some() {
                mode.get(i).copied()
            } else {
                None
            },
            identity: identity(account, name),
            class_id: classes[i],
            level: levels[i],
            life: life[i],
            energy_shield: es[i],
            skills: skills[i].clone(),
            keypassives: passives[i].clone(),
            dps_skill: if dps_val.is_some() {
                main.get(i).copied()
            } else {
                None
            },
            dps: dps_val,
            ehp: ehp_val,
            damage_share,
        });
    }

    Ok(Board {
        matched,
        column_count: cols.len() as u64,
        rows,
        dictionaries,
        groups,
    })
}
