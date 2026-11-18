//! Tauri コマンド（フロントから invoke される入口）。接続設定の永続化と操作ログの発行もここで行う。
use crate::crypto;
use crate::ldap_ops::{self, Attr, EntryData, EntrySummary, OpLog};
use crate::state::{AppState, ConnectionConfig, ConnectionInfo};
use serde::Deserialize;
use std::future::Future;
use std::path::PathBuf;
use std::time::{Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, State};

/// フロントの接続フォームからの入力。password: None=変更しない / Some("")=削除 / Some(x)=設定
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionInput {
    pub id: Option<String>,
    pub name: String,
    pub host: String,
    pub port: u16,
    pub security: String,
    pub allow_invalid_certs: bool,
    pub bind_dn: String,
    pub password: Option<String>,
    pub base_dn: String,
}

// ---------- 永続化 ----------

fn config_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    Ok(dir.join("connections.json"))
}

pub fn load_connections(app: &AppHandle) -> Vec<ConnectionConfig> {
    config_path(app)
        .ok()
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn persist(app: &AppHandle, list: &[ConnectionConfig]) -> Result<(), String> {
    let path = config_path(app)?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let json = serde_json::to_string_pretty(list).map_err(|e| e.to_string())?;
    std::fs::write(&path, json).map_err(|e| e.to_string())?;
    // パスワードの暗号文を含むため、所有者のみ読み書き可能にする
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

// ---------- 操作ログ ----------

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// LDAP 操作を実行し、結果を `ldap-log` イベントとしてフロントへ通知する
async fn logged<T>(
    app: &AppHandle,
    connection_id: &str,
    op: &str,
    dn: &str,
    detail: &str,
    fut: impl Future<Output = Result<T, String>>,
) -> Result<T, String> {
    let start = Instant::now();
    let res = fut.await;
    let (ok, detail) = match &res {
        Ok(_) => (true, detail.to_string()),
        Err(e) => (false, e.clone()),
    };
    let _ = app.emit(
        "ldap-log",
        OpLog {
            ts: now_ms(),
            connection_id: connection_id.to_string(),
            op: op.to_string(),
            dn: dn.to_string(),
            detail,
            duration_ms: start.elapsed().as_millis() as u64,
            ok,
        },
    );
    res
}

// ---------- 接続設定 ----------

#[tauri::command]
pub fn list_connections(state: State<'_, AppState>) -> Vec<ConnectionInfo> {
    state.connections.lock().unwrap().iter().map(ConnectionInfo::from).collect()
}

/// 接続設定を新規作成または更新する。パスワードは暗号化して保存する
#[tauri::command]
pub fn save_connection(
    app: AppHandle,
    state: State<'_, AppState>,
    input: ConnectionInput,
) -> Result<ConnectionInfo, String> {
    if input.name.trim().is_empty() || input.host.trim().is_empty() {
        return Err("名前とホストは必須です".to_string());
    }
    if !matches!(input.security.as_str(), "none" | "starttls" | "ldaps") {
        return Err("不明な接続方式です".to_string());
    }
    let key = *state.key();
    let bind_dn = Some(input.bind_dn.trim().to_string()).filter(|s| !s.is_empty());

    let saved = {
        let mut list = state.connections.lock().unwrap();
        let entry = match input.id.as_deref().and_then(|id| list.iter_mut().find(|c| c.id == id)) {
            Some(existing) => existing,
            None => {
                list.push(ConnectionConfig {
                    id: uuid::Uuid::new_v4().to_string(),
                    name: String::new(),
                    host: String::new(),
                    port: 389,
                    security: "none".to_string(),
                    allow_invalid_certs: false,
                    bind_dn: None,
                    password: None,
                    base_dn: String::new(),
                });
                list.last_mut().unwrap()
            }
        };
        entry.name = input.name.trim().to_string();
        entry.host = input.host.trim().to_string();
        entry.port = input.port;
        entry.security = input.security.clone();
        entry.allow_invalid_certs = input.allow_invalid_certs;
        entry.bind_dn = bind_dn;
        entry.base_dn = input.base_dn.trim().to_string();
        match input.password {
            None => {}
            Some(p) if p.is_empty() => entry.password = None,
            Some(p) => entry.password = Some(crypto::encrypt(&key, &p)),
        }
        entry.clone()
    };

    let list = state.connections.lock().unwrap().clone();
    persist(&app, &list)?;
    Ok(ConnectionInfo::from(&saved))
}

#[tauri::command]
pub async fn delete_connection(app: AppHandle, state: State<'_, AppState>, id: String) -> Result<(), String> {
    let session = state.sessions.lock().unwrap().remove(&id);
    if let Some(sess) = session {
        let _ = sess.lock().await.unbind().await;
    }
    let list = {
        let mut list = state.connections.lock().unwrap();
        list.retain(|c| c.id != id);
        list.clone()
    };
    persist(&app, &list)
}

/// 保存前の内容でも試せるよう、入力値（空なら保存済みのパスワード）で接続を確かめる
#[tauri::command]
pub async fn test_connection(
    state: State<'_, AppState>,
    input: ConnectionInput,
) -> Result<Vec<String>, String> {
    let key = *state.key();
    let stored = input.id.as_deref().and_then(|id| state.find(id));
    let password = match input.password.as_deref() {
        Some(p) => Some(p.to_string()),
        None => stored.as_ref().and_then(|c| c.password.as_deref()).and_then(|e| crypto::decrypt(&key, e)),
    };
    let cfg = ConnectionConfig {
        id: String::new(),
        name: input.name,
        host: input.host.trim().to_string(),
        port: input.port,
        security: input.security,
        allow_invalid_certs: input.allow_invalid_certs,
        bind_dn: Some(input.bind_dn.trim().to_string()).filter(|s| !s.is_empty()),
        password: None,
        base_dn: input.base_dn,
    };
    let mut ldap = ldap_ops::connect(&cfg, password.as_deref()).await?;
    let result = ldap_ops::naming_contexts(&mut ldap).await;
    let _ = ldap.unbind().await;
    result
}

// ---------- 接続・切断 ----------

#[tauri::command]
pub async fn connect(app: AppHandle, state: State<'_, AppState>, id: String) -> Result<Vec<String>, String> {
    let cfg = state.find(&id).ok_or("接続設定が見つかりません")?;
    let key = *state.key();
    let password = cfg.password.as_deref().and_then(|e| crypto::decrypt(&key, e));
    let outcome = logged(&app, &id, "connect", "", &cfg.host, async {
        let mut ldap = ldap_ops::connect(&cfg, password.as_deref()).await?;
        let ctx = ldap_ops::naming_contexts(&mut ldap).await?;
        Ok((ldap, ctx))
    })
    .await;
    let (ldap, ctx) = outcome?;
    state
        .sessions
        .lock()
        .unwrap()
        .insert(id, std::sync::Arc::new(tokio::sync::Mutex::new(ldap)));
    Ok(ctx)
}

#[tauri::command]
pub async fn disconnect(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let session = state.sessions.lock().unwrap().remove(&id);
    if let Some(sess) = session {
        let _ = sess.lock().await.unbind().await;
    }
    Ok(())
}

#[tauri::command]
pub fn connected_ids(state: State<'_, AppState>) -> Vec<String> {
    state.sessions.lock().unwrap().keys().cloned().collect()
}

// ---------- 参照・検索 ----------

#[tauri::command]
pub async fn list_children(
    app: AppHandle,
    state: State<'_, AppState>,
    connection_id: String,
    dn: String,
) -> Result<Vec<EntrySummary>, String> {
    let sess = state.session(&connection_id)?;
    logged(&app, &connection_id, "list", &dn, "", async {
        let mut ldap = sess.lock().await;
        ldap_ops::list_children(&mut ldap, &dn).await
    })
    .await
}

#[tauri::command]
pub async fn search_entries(
    app: AppHandle,
    state: State<'_, AppState>,
    connection_id: String,
    base: String,
    scope: String,
    filter: String,
) -> Result<Vec<EntrySummary>, String> {
    let sess = state.session(&connection_id)?;
    let detail = format!("({scope}) {filter}");
    logged(&app, &connection_id, "search", &base, &detail, async {
        let mut ldap = sess.lock().await;
        ldap_ops::search(&mut ldap, &base, &scope, &filter, 500).await
    })
    .await
}

#[tauri::command]
pub async fn get_entry(
    app: AppHandle,
    state: State<'_, AppState>,
    connection_id: String,
    dn: String,
) -> Result<EntryData, String> {
    let sess = state.session(&connection_id)?;
    logged(&app, &connection_id, "read", &dn, "", async {
        let mut ldap = sess.lock().await;
        ldap_ops::get_entry(&mut ldap, &dn).await
    })
    .await
}

// ---------- 編集 ----------

#[tauri::command]
pub async fn save_entry(
    app: AppHandle,
    state: State<'_, AppState>,
    connection_id: String,
    dn: String,
    original: Vec<Attr>,
    updated: Vec<Attr>,
) -> Result<usize, String> {
    let sess = state.session(&connection_id)?;
    logged(&app, &connection_id, "modify", &dn, "", async {
        let mut ldap = sess.lock().await;
        ldap_ops::save_entry(&mut ldap, &dn, &original, &updated).await
    })
    .await
}

#[tauri::command]
pub async fn add_entry(
    app: AppHandle,
    state: State<'_, AppState>,
    connection_id: String,
    dn: String,
    attributes: Vec<Attr>,
) -> Result<(), String> {
    let sess = state.session(&connection_id)?;
    logged(&app, &connection_id, "add", &dn, "", async {
        let mut ldap = sess.lock().await;
        ldap_ops::add_entry(&mut ldap, &dn, &attributes).await
    })
    .await
}

#[tauri::command]
pub async fn delete_entry(
    app: AppHandle,
    state: State<'_, AppState>,
    connection_id: String,
    dn: String,
) -> Result<(), String> {
    let sess = state.session(&connection_id)?;
    logged(&app, &connection_id, "delete", &dn, "", async {
        let mut ldap = sess.lock().await;
        ldap_ops::delete_entry(&mut ldap, &dn).await
    })
    .await
}
