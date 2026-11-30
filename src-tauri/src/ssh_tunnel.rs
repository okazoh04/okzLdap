//! SSH ローカルポートフォワード（russh）。接続先 LDAP への TCP を SSH 経由に中継し、
//! 127.0.0.1 の空きポートで待ち受ける。okzMongo の ssh_tunnel.rs を移植したもの。
use async_trait::async_trait;
use russh::client;
use russh::ChannelMsg;
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::Mutex;
use tokio::task::{AbortHandle, JoinSet};
use tokio::time::timeout;

/// 接続・ハンドシェイク・認証それぞれの待ち時間。russh には既定のタイムアウトが無いため明示する
const SSH_STEP_TIMEOUT: Duration = Duration::from_secs(10);

/// 中継を止めるためのハンドル。`shutdown` で待ち受けを停止する
pub struct TunnelHandle {
    pub local_port: u16,
    abort_handle: AbortHandle,
}

impl TunnelHandle {
    pub fn shutdown(self) {
        self.abort_handle.abort();
    }
}

/// 接続時のホスト鍵は検証しない（okzMongo と同じ扱い）
struct IgnoreHostKey;

#[async_trait]
impl client::Handler for IgnoreHostKey {
    type Error = russh::Error;
    async fn check_server_key(&mut self, _key: &russh_keys::key::PublicKey) -> Result<bool, Self::Error> {
        Ok(true)
    }
}

/// SSH 接続先の指定。認証は鍵ファイル → パスワードの順（エージェントは未対応）
pub struct SshParams<'a> {
    pub host: &'a str,
    pub port: u16,
    pub username: &'a str,
    pub password: Option<&'a str>,
    pub key_file: Option<&'a str>,
}

/// SSH 経由で `remote_host:remote_port` へのトンネルを張る
pub async fn start_tunnel(ssh: &SshParams<'_>, remote_host: &str, remote_port: u16) -> Result<TunnelHandle, String> {
    let stream = connect_tcp(ssh.host, ssh.port).await?;

    let config = Arc::new(client::Config::default());
    let mut handle = timeout(SSH_STEP_TIMEOUT, client::connect_stream(config, stream, IgnoreHostKey))
        .await
        .map_err(|_| "SSH ハンドシェイクがタイムアウトしました".to_string())?
        .map_err(|e| format!("SSH ハンドシェイク: {e}"))?;

    let authenticated = if let Some(path) = ssh.key_file.filter(|s| !s.is_empty()) {
        let expanded = expand_tilde(path);
        let key = russh_keys::load_secret_key(&expanded, None).map_err(|e| format!("鍵ファイル {expanded}: {e}"))?;
        timeout(SSH_STEP_TIMEOUT, handle.authenticate_publickey(ssh.username, Arc::new(key)))
            .await
            .map_err(|_| "公開鍵認証の応答がタイムアウトしました".to_string())?
            .map_err(|e| format!("公開鍵認証: {e}"))?
    } else if let Some(pw) = ssh.password.filter(|s| !s.is_empty()) {
        timeout(SSH_STEP_TIMEOUT, handle.authenticate_password(ssh.username, pw))
            .await
            .map_err(|_| "パスワード認証の応答がタイムアウトしました".to_string())?
            .map_err(|e| format!("パスワード認証: {e}"))?
    } else {
        return Err("SSH の鍵ファイルかパスワードを指定してください（エージェント認証は未対応です）".to_string());
    };
    if !authenticated {
        return Err("SSH の認証情報を確認してください".to_string());
    }

    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|e| format!("ローカルポートを確保できませんでした: {e}"))?;
    let local_port = listener.local_addr().map_err(|e| e.to_string())?.port();

    let remote_host = remote_host.to_string();
    let handle = Arc::new(Mutex::new(handle));
    let join = tokio::spawn(async move {
        loop {
            let Ok((tcp, peer)) = listener.accept().await else { break };
            let h = handle.clone();
            let rh = remote_host.clone();
            tokio::spawn(async move {
                let ch = h
                    .lock()
                    .await
                    .channel_open_direct_tcpip(&rh, remote_port as u32, &peer.ip().to_string(), peer.port() as u32)
                    .await;
                if let Ok(ch) = ch {
                    proxy(tcp, ch).await;
                }
            });
        }
    });

    Ok(TunnelHandle { local_port, abort_handle: join.abort_handle() })
}

/// 名前解決で得た全アドレスへ並行に接続し、最初に成功したものを使う。
/// 順に試すと到達不能な経路（例: ルーティングされていない IPv6）で時間を使い切るため。
async fn connect_tcp(host: &str, port: u16) -> Result<TcpStream, String> {
    let addrs: Vec<SocketAddr> = tokio::net::lookup_host((host, port))
        .await
        .map_err(|e| format!("SSH サーバーの名前解決に失敗しました: {e}"))?
        .collect();
    if addrs.is_empty() {
        return Err("SSH サーバーのアドレスが見つかりません".to_string());
    }
    let mut set = JoinSet::new();
    for addr in addrs {
        set.spawn(async move { timeout(SSH_STEP_TIMEOUT, TcpStream::connect(addr)).await });
    }
    let mut last = String::new();
    while let Some(joined) = set.join_next().await {
        match joined {
            Ok(Ok(Ok(stream))) => {
                set.abort_all();
                return Ok(stream);
            }
            Ok(Ok(Err(e))) => last = e.to_string(),
            Ok(Err(_elapsed)) => last = "タイムアウト".to_string(),
            Err(e) => last = e.to_string(),
        }
    }
    Err(format!("SSH サーバーに接続できませんでした: {last}"))
}

/// TCP ストリームと SSH チャンネルの双方向プロキシ
async fn proxy(mut tcp: TcpStream, mut ch: russh::Channel<client::Msg>) {
    let mut buf = vec![0u8; 16384];
    loop {
        tokio::select! {
            result = tcp.read(&mut buf) => {
                match result {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        if ch.data(&buf[..n]).await.is_err() { break; }
                    }
                }
            }
            msg = ch.wait() => {
                match msg {
                    Some(ChannelMsg::Data { ref data }) => {
                        if tcp.write_all(data).await.is_err() { break; }
                    }
                    Some(ChannelMsg::Eof) | None => break,
                    _ => {}
                }
            }
        }
    }
    let _ = ch.eof().await;
}

fn expand_tilde(path: &str) -> String {
    if let Some(rest) = path.strip_prefix("~/") {
        if let Ok(home) = std::env::var("HOME") {
            return format!("{home}/{rest}");
        }
    }
    path.to_string()
}
