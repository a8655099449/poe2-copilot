use serde::{Deserialize, Serialize};

pub const DESKTOP_UPDATE_POLL_INTERVAL_MS: u64 = 5 * 60_000;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowsUpdateInstaller {
    pub size: u64,
    pub sha256: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowsUpdateBundle {
    pub size: u64,
    pub sha256: String,
    pub url: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "lowercase")]
pub enum DesktopUpdate {
    #[serde(rename_all = "camelCase")]
    Unpublished {
        current_version: String,
    },
    #[serde(rename_all = "camelCase")]
    Current {
        current_version: String,
        latest_version: String,
    },
    #[serde(rename_all = "camelCase")]
    Available {
        current_version: String,
        latest_version: String,
        release_url: String,
        download_url: String,
        notes: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        installer: Option<WindowsUpdateInstaller>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        bundle: Option<WindowsUpdateBundle>,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "lowercase")]
pub enum DesktopInstallerState {
    Idle,
    #[serde(rename_all = "camelCase")]
    Downloading {
        version: String,
        received: u64,
        total: u64,
        bytes_per_second: f64,
    },
    #[serde(rename_all = "camelCase")]
    Verifying {
        version: String,
    },
    #[serde(rename_all = "camelCase")]
    Preparing {
        version: String,
    },
    #[serde(rename_all = "camelCase")]
    Installing {
        version: String,
    },
    #[serde(rename_all = "camelCase")]
    Ready {
        version: String,
        signed: bool,
    },
    #[serde(rename_all = "camelCase")]
    Error {
        message: String,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopUpdateRuntimeState {
    pub can_self_update: bool,
    pub installer: DesktopInstallerState,
    pub skipped_versions: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopUpdateVersionInput {
    pub version: String,
}

pub fn windows_installer_name(version: &str) -> String {
    format!("PoE2-Copilot-Setup-{version}-x64.exe")
}

pub fn windows_update_bundle_name(version: &str) -> String {
    format!("PoE2-Copilot-Update-{version}-x64.zip")
}

pub fn windows_tauri_update_bundle_name(version: &str) -> String {
    format!("PoE2-Copilot-Update-{version}-x64.tar.gz")
}
