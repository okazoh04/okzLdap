use crate::ssh_tunnel::TunnelHandle;
use crate::errors::err;
use ldap3::Ldap;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};

/// 保存される接続設定。パスワードは暗号化済み（`enc:` プレフィックス）で持つ。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConnectionConfig {
    #[serde(default)]
    pub id: String,
    pub name: String,
    pub host: String,
    pub port: u16,
    /// "none" | "starttls" | "ldaps"
    #[serde(default = "default_security")]
    pub security: String,
    #[serde(default)]
    pub allow_invalid_certs: bool,
    pub bind_dn: Option<String>,
    pub password: Option<String>,
    #[serde(default)]
    pub base_dn: String,
    /// 環境種別（"production" | "staging" | "development"）。環境ポリシーの判定に使う
    #[serde(default = "default_environment")]
    pub environment: String,
    /// SSH 経由の接続設定（None は未設定）
    #[serde(default)]
    pub ssh: Option<SshConfig>,
}

/// SSH トンネルの設定。パスワードは暗号化済みで持つ
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct SshConfig {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub host: String,
    #[serde(default = "default_ssh_port")]
    pub port: u16,
    #[serde(default)]
    pub username: String,
    #[serde(default)]
    pub password: Option<String>,
    #[serde(default)]
    pub key_file: Option<String>,
}

fn default_ssh_port() -> u16 {
    22
}

fn default_security() -> String {
    "none".to_string()
}

fn default_environment() -> String {
    "development".to_string()
}

/// フロントへ返す形（パスワード本体は含めない）
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionInfo {
    pub id: String,
    pub name: String,
    pub host: String,
    pub port: u16,
    pub security: String,
    pub allow_invalid_certs: bool,
    pub bind_dn: String,
    pub has_password: bool,
    pub base_dn: String,
    pub environment: String,
    pub ssh: Option<SshInfo>,
}

/// フロントへ返す SSH 設定（パスワード本体は含めない）
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SshInfo {
    pub enabled: bool,
    pub host: String,
    pub port: u16,
    pub username: String,
    pub key_file: String,
    pub has_password: bool,
}

impl From<&ConnectionConfig> for ConnectionInfo {
    fn from(c: &ConnectionConfig) -> Self {
        Self {
            id: c.id.clone(),
            name: c.name.clone(),
            host: c.host.clone(),
            port: c.port,
            security: c.security.clone(),
            allow_invalid_certs: c.allow_invalid_certs,
            bind_dn: c.bind_dn.clone().unwrap_or_default(),
            has_password: c.password.as_deref().is_some_and(|p| !p.is_empty()),
            base_dn: c.base_dn.clone(),
            environment: c.environment.clone(),
            ssh: c.ssh.as_ref().map(|s| SshInfo {
                enabled: s.enabled,
                host: s.host.clone(),
                port: s.port,
                username: s.username.clone(),
                key_file: s.key_file.clone().unwrap_or_default(),
                has_password: s.password.as_deref().is_some_and(|p| !p.is_empty()),
            }),
        }
    }
}

pub struct AppState {
    pub connections: Mutex<Vec<ConnectionConfig>>,
    /// 接続済みセッション（接続ID -> Ldap）。操作は直列化するため tokio の Mutex で包む
    pub sessions: Mutex<HashMap<String, Arc<tokio::sync::Mutex<Ldap>>>>,
    /// 接続中の SSH トンネル（接続ID -> ハンドル）。切断時に止める
    pub tunnels: Mutex<HashMap<String, TunnelHandle>>,
    /// 読み込み済みのスキーマ（接続ID -> スキーマ）。切断時に捨てる
    pub schemas: Mutex<HashMap<String, Arc<crate::schema::Schema>>>,
    /// AES-256-GCM 暗号化鍵（起動時に一度だけ設定）
    pub crypto_key: OnceLock<[u8; 32]>,
}

impl AppState {
    pub fn new() -> Self {
        Self {
            connections: Mutex::new(Vec::new()),
            sessions: Mutex::new(HashMap::new()),
            tunnels: Mutex::new(HashMap::new()),
            schemas: Mutex::new(HashMap::new()),
            crypto_key: OnceLock::new(),
        }
    }

    pub fn key(&self) -> &[u8; 32] {
        self.crypto_key.get().expect("crypto_key 未初期化")
    }

    pub fn find(&self, id: &str) -> Option<ConnectionConfig> {
        self.connections.lock().unwrap().iter().find(|c| c.id == id).cloned()
    }

    pub fn session(&self, id: &str) -> Result<Arc<tokio::sync::Mutex<Ldap>>, String> {
        self.sessions
            .lock()
            .unwrap()
            .get(id)
            .cloned()
            .ok_or_else(|| err("errNotConnected", &[]))
    }
}
