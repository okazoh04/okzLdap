//! Tauri コマンド（フロントから invoke される入口）。接続設定の永続化と操作ログの発行もここで行う。
use crate::errors::err;
use crate::crypto;
use crate::ldif;
use crate::ldap_ops::{self, Attr, EntryData, EntrySummary, OpLog};
use crate::schema::{AttrCandidate, Schema};
use crate::ssh_tunnel::{self, SshParams, TunnelHandle};
use crate::state::{AppState, ConnectionConfig, ConnectionInfo, SshConfig};
use ldap3::Ldap;
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use serde::{Deserialize, Serialize};
use std::future::Future;
use std::sync::Arc;
use std::path::PathBuf;
use std::time::{Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::{DialogExt, FilePath};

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
    /// 環境種別。空なら development
    #[serde(default)]
    pub environment: String,
    /// SSH 設定。None は未設定（トンネルを使わない）
    pub ssh: Option<SshInput>,
}

/// フロントの SSH 設定。password: None=変更しない / Some("")=削除 / Some(x)=設定
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshInput {
    pub enabled: bool,
    pub host: String,
    pub port: u16,
    pub username: String,
    pub key_file: String,
    pub password: Option<String>,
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
        return Err(err("errNameHostRequired", &[]));
    }
    if !matches!(input.security.as_str(), "none" | "starttls" | "ldaps") {
        return Err(err("errUnknownSecurity", &[]));
    }
    let key = *state.key();
    let environment = if input.environment.is_empty() { "development".to_string() } else { input.environment.clone() };
    if !matches!(environment.as_str(), "production" | "staging" | "development") {
        return Err(err("errUnknownEnvironment", &[]));
    }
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
                    environment: "development".to_string(),
                    ssh: None,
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
        entry.environment = environment.clone();
        entry.ssh = merge_ssh(&key, input.ssh, entry.ssh.take());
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
    drop_connection_state(&state, &id);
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
    let ssh_cfg = merge_ssh(&key, input.ssh, stored.as_ref().and_then(|c| c.ssh.clone()));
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
        environment: "development".to_string(),
        ssh: ssh_cfg,
    };
    let (mut ldap, contexts, tunnel) = establish(&key, &cfg, password.as_deref()).await?;
    let _ = ldap.unbind().await;
    if let Some(t) = tunnel {
        t.shutdown();
    }
    Ok(contexts)
}

// ---------- 接続・切断 ----------

#[tauri::command]
pub async fn connect(app: AppHandle, state: State<'_, AppState>, id: String) -> Result<Vec<String>, String> {
    let cfg = state.find(&id).ok_or(err("errConnNotFound", &[]))?;
    let key = *state.key();
    let password = cfg.password.as_deref().and_then(|e| crypto::decrypt(&key, e));
    let outcome = logged(&app, &id, "connect", "", &cfg.host, establish(&key, &cfg, password.as_deref())).await;
    let (ldap, ctx, tunnel) = outcome?;
    if let Some(t) = tunnel {
        if let Some(old) = state.tunnels.lock().unwrap().insert(id.clone(), t) {
            old.shutdown();
        }
    }
    state
        .sessions
        .lock()
        .unwrap()
        .insert(id, std::sync::Arc::new(tokio::sync::Mutex::new(ldap)));
    Ok(ctx)
}

#[tauri::command]
pub async fn disconnect(state: State<'_, AppState>, id: String) -> Result<(), String> {
    drop_connection_state(&state, &id);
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

/// 検索結果。truncated は、件数の上限に達して途中までの結果であることを示す
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    pub entries: Vec<EntrySummary>,
    pub truncated: bool,
}

/// 件数の上限（ADS の既定と同じ 1000 件）。サーバーには sizeLimit として渡す
const SEARCH_LIMIT: i32 = 1000;

/// 条件検索。上限に達した場合はエラーにせず、途中までの結果と truncated = true を返す
#[tauri::command]
pub async fn search_entries(
    app: AppHandle,
    state: State<'_, AppState>,
    connection_id: String,
    base: String,
    scope: String,
    filter: String,
) -> Result<SearchResult, String> {
    let sess = state.session(&connection_id)?;
    let detail = format!("({scope}) {filter}");
    logged(&app, &connection_id, "search", &base, &detail, async {
        let mut ldap = sess.lock().await;
        let (entries, truncated) = ldap_ops::search(&mut ldap, &base, &scope, &filter, SEARCH_LIMIT).await?;
        Ok(SearchResult { entries, truncated })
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

// ---------- 専用編集（パスワード・写真） ----------

/// 入力したパスワードが DN の現在のパスワードと一致するかを確認する（既存セッションは使わない）
#[tauri::command]
pub async fn verify_password(
    app: AppHandle,
    state: State<'_, AppState>,
    connection_id: String,
    dn: String,
    password: String,
) -> Result<bool, String> {
    let cfg = state.find(&connection_id).ok_or(err("errConnNotFound", &[]))?;
    let key = *state.key();
    logged(&app, &connection_id, "verify", &dn, "", async {
        let (routed, tunnel) = open_route(&key, &cfg).await?;
        let res = ldap_ops::verify_password(&routed, &dn, &password).await;
        if let Some(t) = tunnel {
            t.shutdown();
        }
        res
    })
    .await
}

#[tauri::command]
pub async fn set_password(
    app: AppHandle,
    state: State<'_, AppState>,
    connection_id: String,
    dn: String,
    password: Option<String>,
) -> Result<(), String> {
    let sess = state.session(&connection_id)?;
    logged(&app, &connection_id, "password", &dn, "", async {
        let mut ldap = sess.lock().await;
        ldap_ops::set_password(&mut ldap, &dn, password.as_deref()).await
    })
    .await
}

/// data: base64 の JPEG。None または空文字なら写真を削除する
#[tauri::command]
pub async fn set_photo(
    app: AppHandle,
    state: State<'_, AppState>,
    connection_id: String,
    dn: String,
    data: Option<String>,
) -> Result<(), String> {
    let bytes = match data.as_deref().filter(|s| !s.is_empty()) {
        Some(s) => Some(B64.decode(s).map_err(|e| err("errImageInvalid", &[&e]))?),
        None => None,
    };
    let sess = state.session(&connection_id)?;
    logged(&app, &connection_id, "photo", &dn, "", async {
        let mut ldap = sess.lock().await;
        ldap_ops::set_photo(&mut ldap, &dn, bytes.as_deref()).await
    })
    .await
}

// ---------- LDIF の書き出し・読み込み ----------

/// 保存先ダイアログの結果（キャンセル時は None）
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportResult {
    pub path: String,
    pub count: usize,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportFailure {
    pub dn: String,
    pub error: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportReport {
    pub total: usize,
    pub added: usize,
    pub failed: Vec<ImportFailure>,
}

fn ldif_filter(dialog: tauri_plugin_dialog::FileDialogBuilder<tauri::Wry>) -> tauri_plugin_dialog::FileDialogBuilder<tauri::Wry> {
    dialog.add_filter("LDIF", &["ldif", "ldf"])
}

/// 保存先を選ぶ。ブロッキング API はワーカースレッドで呼ぶ
async fn pick_save_path(app: &AppHandle, default_name: String) -> Option<std::path::PathBuf> {
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let dialog = ldif_filter(app.dialog().file()).set_file_name(default_name);
        dialog.blocking_save_file()
    })
    .await
    .ok()
    .flatten()
    .and_then(|p: FilePath| p.into_path().ok())
}

async fn pick_open_path(app: &AppHandle) -> Option<std::path::PathBuf> {
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || ldif_filter(app.dialog().file()).blocking_pick_file())
        .await
        .ok()
        .flatten()
        .and_then(|p: FilePath| p.into_path().ok())
}

/// base 配下の全エントリを LDIF に書き出す。base が接続の基点（全体）でも、任意の DN（配下）でも同じ
#[tauri::command]
pub async fn export_ldif(
    app: AppHandle,
    state: State<'_, AppState>,
    connection_id: String,
    base_dn: String,
) -> Result<Option<ExportResult>, String> {
    let sess = state.session(&connection_id)?;
    let file_name: String = base_dn
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '.' { c } else { '_' })
        .collect();
    let Some(path) = pick_save_path(&app, format!("{file_name}.ldif")).await else {
        return Ok(None);
    };
    let entries = logged(&app, &connection_id, "export", &base_dn, "", async {
        let mut ldap = sess.lock().await;
        ldap_ops::export_tree(&mut ldap, &base_dn).await
    })
    .await?;
    let count = entries.len();
    std::fs::write(&path, ldif::encode(&entries))
        .map_err(|e| err("errFileWrite", &[&e]))?;
    Ok(Some(ExportResult { path: path.display().to_string(), count }))
}

/// LDIF を読み込み、1 エントリずつ追加する。親を先に入れるため DN の深さ順に処理し、
/// 失敗したエントリは記録して続行する。エントリごとに操作ログを出す
#[tauri::command]
pub async fn import_ldif(
    app: AppHandle,
    state: State<'_, AppState>,
    connection_id: String,
) -> Result<Option<ImportReport>, String> {
    let sess = state.session(&connection_id)?;
    let Some(path) = pick_open_path(&app).await else {
        return Ok(None);
    };
    let text = std::fs::read_to_string(&path).map_err(|e| err("errFileRead", &[&e]))?;

    let mut report = ImportReport { total: 0, added: 0, failed: Vec::new() };
    let mut records = Vec::new();
    for parsed in ldif::parse(&text) {
        report.total += 1;
        match parsed {
            Ok(rec) => records.push(rec),
            Err(error) => report.failed.push(ImportFailure { dn: String::new(), error }),
        }
    }
    records.sort_by_key(|r| ldif::dn_depth(&r.dn));

    for rec in records {
        let outcome = logged(&app, &connection_id, "import", &rec.dn, "", async {
            let mut ldap = sess.lock().await;
            ldap_ops::add_raw(&mut ldap, &rec.dn, &rec.attrs).await
        })
        .await;
        match outcome {
            Ok(()) => report.added += 1,
            Err(error) => report.failed.push(ImportFailure { dn: rec.dn, error }),
        }
    }
    Ok(Some(report))
}

// ---------- SSH トンネル ----------

/// フロントの SSH 入力から保存用の設定を作る。パスワードは暗号化し、未入力なら既存値を残す
fn merge_ssh(key: &[u8; 32], input: Option<SshInput>, existing: Option<SshConfig>) -> Option<SshConfig> {
    let input = input?;
    let previous = existing.and_then(|s| s.password);
    let password = match input.password {
        None => previous,
        Some(p) if p.is_empty() => None,
        Some(p) => Some(crypto::encrypt(key, &p)),
    };
    Some(SshConfig {
        enabled: input.enabled,
        host: input.host.trim().to_string(),
        port: input.port,
        username: input.username.trim().to_string(),
        password,
        key_file: Some(input.key_file.trim().to_string()).filter(|s| !s.is_empty()),
    })
}

/// SSH 有効なら トンネルを張り、接続先を 127.0.0.1 の転送ポートに差し替えた設定を返す
async fn open_route(key: &[u8; 32], cfg: &ConnectionConfig) -> Result<(ConnectionConfig, Option<TunnelHandle>), String> {
    let Some(ssh) = cfg.ssh.as_ref().filter(|s| s.enabled) else {
        return Ok((cfg.clone(), None));
    };
    let password = ssh.password.as_deref().and_then(|e| crypto::decrypt(key, e));
    let tunnel = ssh_tunnel::start_tunnel(
        &SshParams {
            host: &ssh.host,
            port: ssh.port,
            username: &ssh.username,
            password: password.as_deref(),
            key_file: ssh.key_file.as_deref(),
        },
        &cfg.host,
        cfg.port,
    )
    .await
    .map_err(|e| err("errSshTunnel", &[&e]))?;
    let mut routed = cfg.clone();
    routed.host = "127.0.0.1".to_string();
    routed.port = tunnel.local_port;
    Ok((routed, Some(tunnel)))
}

/// 接続（トンネル・バインド・基点取得）をまとめて行う。失敗時はトンネルを閉じる
async fn establish(
    key: &[u8; 32],
    cfg: &ConnectionConfig,
    password: Option<&str>,
) -> Result<(Ldap, Vec<String>, Option<TunnelHandle>), String> {
    let (routed, tunnel) = open_route(key, cfg).await?;
    let result = async {
        let mut ldap = ldap_ops::connect(&routed, password).await?;
        let ctx = ldap_ops::naming_contexts(&mut ldap).await?;
        Ok::<_, String>((ldap, ctx))
    }
    .await;
    match result {
        Ok((ldap, ctx)) => Ok((ldap, ctx, tunnel)),
        Err(e) => {
            if let Some(t) = tunnel {
                t.shutdown();
            }
            Err(e)
        }
    }
}

/// 接続 ID に紐づく状態（SSH トンネル・スキーマ）を捨てる。切断・削除時に呼ぶ
fn drop_connection_state(state: &AppState, id: &str) {
    if let Some(t) = state.tunnels.lock().unwrap().remove(id) {
        t.shutdown();
    }
    state.schemas.lock().unwrap().remove(id);
}

/// 鍵ファイルを選ぶダイアログ（キャンセル時は None）
#[tauri::command]
pub async fn pick_key_file(app: AppHandle) -> Result<Option<String>, String> {
    let app = app.clone();
    let picked = tauri::async_runtime::spawn_blocking(move || app.dialog().file().blocking_pick_file())
        .await
        .ok()
        .flatten()
        .and_then(|p: FilePath| p.into_path().ok());
    Ok(picked.map(|p| p.display().to_string()))
}

// ---------- 属性の追加候補 ----------

/// 接続のスキーマを返す。初回だけサーバーから読み、以後はキャッシュを使う
async fn schema_of(state: &AppState, connection_id: &str) -> Result<Arc<Schema>, String> {
    let cached = state.schemas.lock().unwrap().get(connection_id).cloned();
    if let Some(s) = cached {
        return Ok(s);
    }
    let sess = state.session(connection_id)?;
    let loaded = {
        let mut ldap = sess.lock().await;
        Arc::new(Schema::load(&mut ldap).await?)
    };
    state.schemas.lock().unwrap().insert(connection_id.to_string(), loaded.clone());
    Ok(loaded)
}

/// objectClass の値から、エントリに追加できる属性の候補を返す
#[tauri::command]
pub async fn list_attr_candidates(
    state: State<'_, AppState>,
    connection_id: String,
    object_classes: Vec<String>,
) -> Result<Vec<AttrCandidate>, String> {
    let schema = schema_of(&state, &connection_id).await?;
    Ok(schema.candidates(&object_classes))
}

/// スキーマに定義された属性名の一覧（検索条件の入力補完用）
#[tauri::command]
pub async fn list_attr_names(state: State<'_, AppState>, connection_id: String) -> Result<Vec<String>, String> {
    let schema = schema_of(&state, &connection_id).await?;
    Ok(schema.attribute_names())
}
