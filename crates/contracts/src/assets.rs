use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
pub enum AssetPackId {
    #[serde(rename = "pack-dict")]
    PackDict,
    #[serde(rename = "pack-pob2")]
    PackPob2,
    #[serde(rename = "pack-tree")]
    PackTree,
    #[serde(rename = "pack-icons")]
    PackIcons,
}

impl AssetPackId {
    pub const ALL: [AssetPackId; 4] = [
        AssetPackId::PackDict,
        AssetPackId::PackPob2,
        AssetPackId::PackTree,
        AssetPackId::PackIcons,
    ];

    pub const fn as_str(self) -> &'static str {
        match self {
            AssetPackId::PackDict => "pack-dict",
            AssetPackId::PackPob2 => "pack-pob2",
            AssetPackId::PackTree => "pack-tree",
            AssetPackId::PackIcons => "pack-icons",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AssetPackState {
    NotInstalled,
    Downloading,
    Verifying,
    Installed,
    Error,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AssetPackSource {
    None,
    Bundled,
    Downloaded,
    Imported,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetPackManifestEntry {
    pub pack_id: AssetPackId,
    pub version: String,
    pub url: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mirror_urls: Option<Vec<String>>,
    pub size: u64,
    pub sha256: String,
    pub extract_dir: String,
    pub min_app_version: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetManifest {
    pub schema_version: String,
    pub generated_at: String,
    pub packs: Vec<AssetPackManifestEntry>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetPackStatus {
    pub pack_id: AssetPackId,
    pub title: String,
    pub description: String,
    pub state: AssetPackState,
    pub source: AssetPackSource,
    pub version: Option<String>,
    pub installed_version: Option<String>,
    pub extract_dir: String,
    pub estimated_size_bytes: u64,
    pub received_bytes: u64,
    pub total_bytes: u64,
    pub progress_pct: f64,
    pub bytes_per_second: f64,
    pub sha256: Option<String>,
    pub installed_at: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetStatusOutput {
    pub assets_root: String,
    pub manifest_url: Option<String>,
    pub packs: Vec<AssetPackStatus>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetInstallInput {
    pub pack_id: AssetPackId,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub manifest_url: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetCancelInput {
    pub pack_id: AssetPackId,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetImportQuery {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sha256: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AssetPackCatalogItem {
    pub pack_id: AssetPackId,
    pub title: &'static str,
    pub description: &'static str,
    pub extract_dir: &'static str,
    pub estimated_size_bytes: u64,
}

pub const fn asset_pack_catalog(pack_id: AssetPackId) -> AssetPackCatalogItem {
    match pack_id {
        AssetPackId::PackDict => AssetPackCatalogItem {
            pack_id: AssetPackId::PackDict,
            title: "国服核心词库包",
            description: "国服中英词缀映射、装备基底词典与双语文案（支持独立热更词库）",
            extract_dir: "dict",
            estimated_size_bytes: 1_360_000,
        },
        AssetPackId::PackPob2 => AssetPackCatalogItem {
            pack_id: AssetPackId::PackPob2,
            title: "PoB2 精确计算引擎包",
            description: "Headless PoB2 精简脚本数据 + LuaJIT 运行时（DPS / 一击线 / 词缀收益精确计算）",
            extract_dir: "pob2",
            estimated_size_bytes: 7_650_000,
        },
        AssetPackId::PackTree => AssetPackCatalogItem {
            pack_id: AssetPackId::PackTree,
            title: "天赋星图资源包",
            description: "国服完整天赋节点坐标、连线数据与 22 张高清星图雪碧图",
            extract_dir: "tree",
            estimated_size_bytes: 7_860_000,
        },
        AssetPackId::PackIcons => AssetPackCatalogItem {
            pack_id: AssetPackId::PackIcons,
            title: "装备与技能图标包",
            description: "2,261 张流放之路 2 装备基底、暗金、珠宝与技能宝石离线图标",
            extract_dir: "icons",
            estimated_size_bytes: 18_350_000,
        },
    }
}
