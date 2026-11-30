//! LDAP 通信の実処理（Tauri 非依存）。接続・検索・参照・追加・変更・削除を行う。
use crate::errors::err;
use crate::state::ConnectionConfig;
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use ldap3::{drive, Ldap, LdapConnAsync, LdapConnSettings, Mod, Scope, SearchEntry};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::future::Future;
use std::time::Duration;

const OP_TIMEOUT: Duration = Duration::from_secs(20);
const CONN_TIMEOUT: Duration = Duration::from_secs(10);
/// エクスポートは件数が多いため、通常操作より長く待つ
const EXPORT_TIMEOUT: Duration = Duration::from_secs(300);

/// 属性 1 つ分。`binary` の値は base64 で渡し、読み取り専用として扱う。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Attr {
    pub name: String,
    pub values: Vec<String>,
    #[serde(default)]
    pub binary: bool,
}

/// 一覧・検索結果の 1 行
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EntrySummary {
    pub dn: String,
    /// サーバーが hasSubordinates を返した場合のみ Some（OpenLDAP 等）。不明なら None
    pub has_children: Option<bool>,
}

#[derive(Debug, Clone, Serialize)]
pub struct EntryData {
    pub dn: String,
    pub attributes: Vec<Attr>,
}

/// 操作ログ 1 件（フロントの QueryLogPanel 用）
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpLog {
    pub ts: u64,
    pub connection_id: String,
    pub op: String,
    pub dn: String,
    pub detail: String,
    pub duration_ms: u64,
    pub ok: bool,
}

/// タイムアウト付きで LDAP 操作を実行し、エラーを文字列に変換する
pub async fn run<T>(
    fut: impl Future<Output = ldap3::result::Result<T>>,
) -> Result<T, String> {
    match tokio::time::timeout(OP_TIMEOUT, fut).await {
        Err(_) => Err(err("errOpTimeout", &[])),
        Ok(Err(e)) => Err(e.to_string()),
        Ok(Ok(v)) => Ok(v),
    }
}

/// 接続先 URL を組み立てる。IPv6 リテラルは角括弧で囲む
fn build_url(cfg: &ConnectionConfig) -> String {
    let scheme = if cfg.security == "ldaps" { "ldaps" } else { "ldap" };
    let host = if cfg.host.contains(':') && !cfg.host.starts_with('[') {
        format!("[{}]", cfg.host)
    } else {
        cfg.host.clone()
    };
    format!("{scheme}://{host}:{}", cfg.port)
}

/// 写真（jpegPhoto）の上限サイズ。これを超える画像は受け付けない
pub const PHOTO_ATTR: &str = "jpegPhoto";
pub const PHOTO_MAX_BYTES: usize = 1024 * 1024;

/// 接続のみ行う（バインドはしない）
async fn open(cfg: &ConnectionConfig) -> Result<Ldap, String> {
    let settings = LdapConnSettings::new()
        .set_conn_timeout(CONN_TIMEOUT)
        .set_starttls(cfg.security == "starttls")
        .set_no_tls_verify(cfg.allow_invalid_certs);

    let (conn, ldap) = tokio::time::timeout(
        CONN_TIMEOUT + Duration::from_secs(5),
        LdapConnAsync::with_settings(settings, &build_url(cfg)),
    )
    .await
    .map_err(|_| err("errConnTimeout", &[]))?
    .map_err(|e| err("errConnFailed", &[&e]))?;
    drive!(conn);
    Ok(ldap)
}

/// 接続し、bind_dn があれば単純認証する。パスワードは呼び出し側が復号して渡す
pub async fn connect(cfg: &ConnectionConfig, password: Option<&str>) -> Result<Ldap, String> {
    let mut ldap = open(cfg).await?;
    if let Some(dn) = cfg.bind_dn.as_deref().filter(|s| !s.is_empty()) {
        run(async { ldap.simple_bind(dn, password.unwrap_or("")).await?.success() })
            .await
            .map_err(|e| err("errAuthFailed", &[&e]))?;
    }
    Ok(ldap)
}

/// 指定 DN のパスワードが入力値と一致するかを、別接続で単純認証して確かめる。
/// 既存セッションには影響しない。一致すれば true、不一致（invalidCredentials）は false。
pub async fn verify_password(cfg: &ConnectionConfig, dn: &str, password: &str) -> Result<bool, String> {
    // 空のパスワードは匿名バインドとして成功することがあるため拒否する
    if password.is_empty() {
        return Err(err("errPasswordEmpty", &[]));
    }
    let mut ldap = open(cfg).await?;
    let res = run(async { ldap.simple_bind(dn, password).await }).await;
    let _ = run(async { ldap.unbind().await }).await;
    let res = res.map_err(|e| err("errAuthCheck", &[&e]))?;
    match res.rc {
        0 => Ok(true),
        49 => Ok(false),
        _ => Err(err("errAuthCheck", &[&res.text])),
    }
}

/// userPassword を新しい値に置き換える（サーバー側でハッシュ化される）。None なら属性を削除する
pub async fn set_password(ldap: &mut Ldap, dn: &str, password: Option<&str>) -> Result<(), String> {
    let values: HashSet<String> = password
        .filter(|p| !p.is_empty())
        .map(|p| HashSet::from([p.to_string()]))
        .unwrap_or_default();
    let mods = vec![Mod::Replace("userPassword".to_string(), values)];
    run(async { ldap.modify(dn, mods).await?.success() })
        .await
        .map(|_| ())
        .map_err(|e| err("errPasswordUpdate", &[&e]))
}

/// jpegPhoto を置き換える。None なら属性を削除する
pub async fn set_photo(ldap: &mut Ldap, dn: &str, data: Option<&[u8]>) -> Result<(), String> {
    if let Some(d) = data {
        if d.len() > PHOTO_MAX_BYTES {
            return Err(err("errPhotoTooLarge", &[]));
        }
    }
    let values: HashSet<Vec<u8>> = data
        .filter(|d| !d.is_empty())
        .map(|d| HashSet::from([d.to_vec()]))
        .unwrap_or_default();
    let mods = vec![Mod::Replace(PHOTO_ATTR.as_bytes().to_vec(), values)];
    run(async { ldap.modify(dn, mods).await?.success() })
        .await
        .map(|_| ())
        .map_err(|e| err("errPhotoUpdate", &[&e]))
}

/// ルート DSE から namingContexts（接続可能なベース DN）を取得する
pub async fn naming_contexts(ldap: &mut Ldap) -> Result<Vec<String>, String> {
    let (entries, _) = run(async {
        ldap.search("", Scope::Base, "(objectClass=*)", vec!["namingContexts"]).await?.success()
    })
    .await?;
    let mut out: Vec<String> = entries
        .into_iter()
        .map(SearchEntry::construct)
        .flat_map(|e| e.attrs.get("namingContexts").cloned().unwrap_or_default())
        .collect();
    out.sort();
    out.dedup();
    Ok(out)
}

/// 直下のエントリ（一覧表示用）
pub async fn list_children(ldap: &mut Ldap, dn: &str) -> Result<Vec<EntrySummary>, String> {
    let (entries, _) = run(async {
        ldap.search(dn, Scope::OneLevel, "(objectClass=*)", vec!["hasSubordinates"]).await?.success()
    })
    .await?;
    Ok(entries
        .into_iter()
        .map(SearchEntry::construct)
        .map(|e| EntrySummary {
            has_children: e.attrs.get("hasSubordinates").and_then(|v| v.first()).map(|s| s.eq_ignore_ascii_case("TRUE")),
            dn: e.dn,
        })
        .collect())
}

/// 条件検索。scope は "base" | "one" | "sub"。
/// 件数の上限（size_limit）に達すると結果コード 4（sizeLimitExceeded）が付くが、エラーにせず途中までの結果を返し、
/// 戻り値の bool（truncated）を true にする。
pub async fn search(
    ldap: &mut Ldap,
    base: &str,
    scope: &str,
    filter: &str,
    size_limit: i32,
) -> Result<(Vec<EntrySummary>, bool), String> {
    let scope = match scope {
        "base" => Scope::Base,
        "one" => Scope::OneLevel,
        _ => Scope::Subtree,
    };
    // with_search_options はセッション全体の設定になるため、検索後に既定へ戻す
    ldap.with_search_options(ldap3::SearchOptions::new().sizelimit(size_limit));
    let raw = run(async { ldap.search(base, scope, filter, vec!["hasSubordinates"]).await }).await;
    ldap.with_search_options(ldap3::SearchOptions::new());
    let raw = raw?;
    let truncated = match raw.1.rc {
        0 => false,
        4 => true,
        _ => return Err(err("errSearchFailed", &[&raw.1.text])),
    };
    let list = raw
        .0
        .into_iter()
        .map(SearchEntry::construct)
        .map(|e| EntrySummary {
            has_children: e.attrs.get("hasSubordinates").and_then(|v| v.first()).map(|s| s.eq_ignore_ascii_case("TRUE")),
            dn: e.dn,
        })
        .collect();
    Ok((list, truncated))
}

/// エントリの全属性（ユーザー属性・運用属性とも）を取得する
pub async fn get_entry(ldap: &mut Ldap, dn: &str) -> Result<EntryData, String> {
    let (entries, _) = run(async {
        ldap.search(dn, Scope::Base, "(objectClass=*)", vec!["*"]).await?.success()
    })
    .await?;
    let entry = entries
        .into_iter()
        .next()
        .map(SearchEntry::construct)
        .ok_or_else(|| err("errEntryMissing", &[]))?;
    Ok(EntryData { dn: entry.dn.clone(), attributes: to_attrs(entry) })
}

/// 表示用に整える。objectClass を先頭にし、残りは名前順
fn to_attrs(e: SearchEntry) -> Vec<Attr> {
    let mut out: Vec<Attr> = e
        .attrs
        .into_iter()
        .filter(|(_, v)| !v.is_empty())
        .map(|(name, values)| Attr { name, values, binary: false })
        .collect();
    out.extend(
        e.bin_attrs
            .into_iter()
            .filter(|(_, v)| !v.is_empty())
            .map(|(name, vals)| Attr {
                name,
                values: vals.iter().map(|b| B64.encode(b)).collect(),
                binary: true,
            }),
    );
    out.sort_by_key(|a| (!a.name.eq_ignore_ascii_case("objectClass"), a.name.to_lowercase()));
    out
}

/// 元の属性と編集後の属性の差分から Modify 操作を作って適用する。
/// 変更なしの属性は送らない（バイナリ属性の読み取り専用を守るため）。
pub async fn save_entry(
    ldap: &mut Ldap,
    dn: &str,
    original: &[Attr],
    updated: &[Attr],
) -> Result<usize, String> {
    let key = |n: &str| n.to_lowercase();
    let before: HashMap<String, &Attr> = original.iter().map(|a| (key(&a.name), a)).collect();
    let after: HashMap<String, &Attr> = updated.iter().map(|a| (key(&a.name), a)).collect();

    let mut mods: Vec<Mod<String>> = Vec::new();
    for a in updated {
        if a.name.trim().is_empty() {
            return Err(err("errAttrNameEmpty", &[]));
        }
        match before.get(&key(&a.name)) {
            None => mods.push(Mod::Add(a.name.clone(), to_set(&a.values))),
            Some(old) => {
                if old.binary || a.binary {
                    if old.values != a.values {
                        return Err(err("errBinaryEdit", &[&a.name]));
                    }
                    continue;
                }
                if to_set(&old.values) != to_set(&a.values) {
                    mods.push(Mod::Replace(a.name.clone(), to_set(&a.values)));
                }
            }
        }
    }
    for a in original {
        if !after.contains_key(&key(&a.name)) {
            if a.binary {
                return Err(err("errBinaryDelete", &[&a.name]));
            }
            mods.push(Mod::Replace(a.name.clone(), HashSet::new()));
        }
    }

    let count = mods.len();
    if count == 0 {
        return Ok(0);
    }
    run(async { ldap.modify(dn, mods).await?.success() })
        .await
        .map_err(|e| err("errSave", &[&e]))?;
    Ok(count)
}

fn to_set(values: &[String]) -> HashSet<String> {
    values.iter().filter(|v| !v.is_empty()).cloned().collect()
}

/// エントリを追加する。objectClass は呼び出し側で必ず含めること
pub async fn add_entry(ldap: &mut Ldap, dn: &str, attributes: &[Attr]) -> Result<(), String> {
    let attrs: Vec<(String, HashSet<String>)> = attributes
        .iter()
        .filter(|a| !a.name.trim().is_empty() && !a.binary)
        .map(|a| (a.name.clone(), to_set(&a.values)))
        .filter(|(_, v)| !v.is_empty())
        .collect();
    run(async { ldap.add(dn, attrs).await?.success() })
        .await
        .map(|_| ())
        .map_err(|e| err("errAdd", &[&e]))
}

/// LDIF 出力用に、base 配下（base 自身を含む）の全エントリを取得する。件数に上限は掛けない
pub async fn export_tree(ldap: &mut Ldap, base: &str) -> Result<Vec<EntryData>, String> {
    let search = async { ldap.search(base, Scope::Subtree, "(objectClass=*)", vec!["*"]).await?.success() };
    let (entries, _) = match tokio::time::timeout(EXPORT_TIMEOUT, search).await {
        Err(_) => return Err(err("errExportTimeout", &[])),
        Ok(Err(e)) => return Err(err("errExport", &[&e])),
        Ok(Ok(v)) => v,
    };
    Ok(entries
        .into_iter()
        .map(SearchEntry::construct)
        .map(|e| EntryData { dn: e.dn.clone(), attributes: to_attrs(e) })
        .collect())
}

/// インポート用。属性名と値をバイト列のまま渡して 1 エントリを追加する（jpegPhoto などのバイナリ値を含むため）
pub async fn add_raw(ldap: &mut Ldap, dn: &str, attrs: &[(String, Vec<Vec<u8>>)]) -> Result<(), String> {
    let attrs: Vec<(Vec<u8>, HashSet<Vec<u8>>)> = attrs
        .iter()
        .filter(|(name, _)| !name.trim().is_empty())
        .map(|(name, vals)| (name.as_bytes().to_vec(), vals.iter().filter(|v| !v.is_empty()).cloned().collect()))
        .filter(|(_, vals): &(Vec<u8>, HashSet<Vec<u8>>)| !vals.is_empty())
        .collect();
    run(async { ldap.add(dn, attrs).await?.success() })
        .await
        .map(|_| ())
        .map_err(|e| err("errAdd", &[&e]))
}

/// エントリを削除する（子エントリがあればサーバーがエラーを返す）
pub async fn delete_entry(ldap: &mut Ldap, dn: &str) -> Result<(), String> {
    run(async { ldap.delete(dn).await?.success() })
        .await
        .map(|_| ())
        .map_err(|e| err("errDelete", &[&e]))
}

