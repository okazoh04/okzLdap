# okzLdap

LDAP サーバーを GUI で閲覧・編集するデスクトップクライアントです。
Apache Directory Studio の操作感（左にディレクトリツリー、中央にエントリ編集、下に操作ログ）を参考に、
軽量・簡略化した形にしています。okzMongo と同じ構成（Tauri v2 + React 19 + Rust）で作っています。

## 主な機能

- **接続管理**: 接続設定の追加・編集・削除、接続テスト（基点 DN の一覧を表示）
- **接続方式**: なし（平文）/ StartTLS / LDAPS。証明書検証の省略（自己署名証明書向け）に対応
- **ディレクトリツリー**: 接続 → 基点 DN → 子エントリを遅延読み込みで展開。`hasSubordinates` が返るサーバーでは子の無いノードに矢印を出しません
- **エントリ編集**: 属性・値を表で編集し、変更分だけを Modify で送信（追加・置換・削除を自動判定）。バイナリ属性は読み取り専用
- **新規エントリ**: DN と「名前: 値」形式の属性を入力して追加
- **削除**: エントリの削除（子を持つエントリはサーバーが拒否）
- **検索**: 基点・範囲（基点のみ / 直下 / サブツリー）・フィルタを指定。結果は最大 500 件
- **操作ログ**: 接続・参照・検索・変更・削除を時刻・所要時間・成否つきで下部パネルに表示
- **多言語**: 日本語 / English（ステータスバーで切り替え。初期値は OS の言語から判定）

## 必要なもの

- Rust（stable）と Cargo
- Node.js（18 以上を推奨）と npm
- Linux: WebKit2GTK 4.1 などの Tauri 実行環境（[Tauri の前提条件](https://tauri.app/start/prerequisites/)を参照）
- 任意: Windows 向けクロスビルド（`build-windows.sh`）は cargo-xwin / clang / lld などが必要

LDAP 通信は純 Rust の `ldap3` クレートを使い、TLS は rustls を使うため OpenSSL は不要です。

## ビルド

```bash
./build.sh
```

`src-tauri/target/release/okzldap` にバイナリが作られます。Wayland 環境では WebKit の描画不具合を避けるため、
`build.sh` と同じく `GDK_BACKEND=x11` と `WEBKIT_DISABLE_DMABUF_RENDERER=1` を付けて起動してください（`install.sh` で作るデスクトップ項目には設定済みです）。

開発時は次のコマンドで Tauri と Vite を同時に起動できます。

```bash
npm install
GDK_BACKEND=x11 npx tauri dev
```

## インストール

```bash
./build.sh      # 先にビルドしておく
./install.sh
```

- バイナリを `~/bin/okzldap` に配置します（実行中でも差し替えられるよう一時ファイル経由で置きます）
- アイコンを `~/.local/share/icons/hicolor/128x128/apps/okzldap.png` に置きます
- メニュー用の `~/.local/share/applications/okzldap.desktop` を作ります

`~/bin` が PATH に無い場合は、`~/.bashrc` などに `export PATH="$HOME/bin:$PATH"` を追加してください。

## データの保存先

| 内容 | 場所 |
|---|---|
| 接続設定 | `~/.local/share/info.okazoh.okzldap/connections.json`（権限 600） |
| パスワードの暗号化鍵 | `~/.local/share/info.okazoh.okzldap/key.bin` |

パスワードは AES-256-GCM で暗号化して保存します（`enc:` プレフィックス付き）。
鍵ファイルを消すと保存済みのパスワードは復号できなくなるので、その場合は接続設定を開き直して入力し直してください。

## 制限事項（現在の版）

- ツリーの名前変更（ModifyDN）・属性の型（`;binary` 以外のオプション）指定・スキーマ検証は未対応です
- 検索結果は 500 件までです
- 接続中に接続設定を変えた場合は、次回の接続から反映されます
- 日付・UUID などの運用属性は一覧に出ますが、編集は通常の属性と同じく送信されます（サーバーが拒否すればエラー表示）

## ライセンス

MIT（[LICENSE](LICENSE) を参照）
