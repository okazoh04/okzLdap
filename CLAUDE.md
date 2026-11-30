# CLAUDE.md

## プロジェクト概要

**okzLdap** — Tauri v2 + React 19 + Rust（`ldap3` 0.11, rustls）で作った LDAP GUI クライアント。
Apache Directory Studio の操作感を参考にした軽量版。構成と見た目は okzMongo に揃えている。

## 版数の所在（バージョンを上げるときは 3 箇所とも変える）

- `package.json` の `version`
- `src-tauri/Cargo.toml` の `version`
- `src-tauri/tauri.conf.json` の `version`

機能追加はマイナー、小修正はリビジョンを上げる。

## コマンド

```bash
npm install                      # 依存関係
npx tsc --noEmit                 # TypeScript の型チェック
cargo check --manifest-path src-tauri/Cargo.toml   # Rust
./build.sh                       # リリースビルド（src-tauri/target/release/okzldap）
./install.sh                     # ~/bin と desktop 項目へ配置
```

Wayland 環境では `GDK_BACKEND=x11` と `WEBKIT_DISABLE_DMABUF_RENDERER=1` が必要（build.sh / install.sh で設定済み）。

## 構成

| ファイル | 役割 |
|---|---|
| `src-tauri/src/state.rs` | 接続設定（暗号化済みパスワードを保持）・セッション（接続ID → Ldap） |
| `src-tauri/src/ldap_ops.rs` | LDAP 操作本体（接続・検索・参照・追加・変更差分・削除）。Tauri 非依存 |
| `src-tauri/src/commands.rs` | Tauri コマンド。接続設定の永続化、`ldap-log` イベント発行 |
| `src-tauri/src/crypto.rs` | AES-256-GCM（okzMongo と同一） |
| `src/App.tsx` | 全体の状態（ツリーのキャッシュ・タブ・ログ）とレイアウト |
| `src/components/Sidebar.tsx` | 接続一覧と DN ツリー（右クリックメニュー） |
| `src/components/EntryView.tsx` | エントリの属性編集（行単位で、保存時に差分だけ送る） |
| `src/components/SearchView.tsx` / `NewEntryDialog.tsx` / `ConnectionForm.tsx` | 検索・新規エントリ・接続設定 |
| `src/locales/` | 18 言語（ja が基準）。`Messages = typeof ja` で漏れを検出。`src/i18n.ts` の `LOCALES` に登録 |
| `src/policy.ts` | 環境種別（production / staging / development）と操作ごとの許可レベル（allow / warn / block）、既定値、ブラウザへの保存 |
| `src/PolicyProvider.tsx` | `guard(環境, 操作)` で確認ダイアログを出し、禁止は拒否する。`usePolicy()` で利用 |
| `src/components/PolicySettings.tsx` | 環境 × 操作の許可レベルを編集する設定画面（タイトルバーの ⚙ から開く） |
| `src/errors.ts` | バックエンドのエラー（`ERR:キー\t引数...`）を現在の言語の文言にする `localizeError` |
| `src-tauri/src/errors.rs` | エラーを翻訳キーと引数で返す `err(キー, 引数)`。文言は持たない |

## 注意

- 属性の差分は `ldap_ops::save_entry` で作る。バイナリ属性は変更・削除を拒否する
- 接続設定の保存先は `~/.local/share/info.okazoh.okzldap/`。鍵（key.bin）を消すと保存済みパスワードは使えなくなる
- 文字列は ja.ts に追加してから、他の 17 言語（`src/locales/`）にも同じキーを足す。ラベル類は `i18n.ts` の `LOCALES` 側
- バックエンドのエラーは Rust で `err("errキー", &[引数])` を返し、文言は locales の `err*` キー（`{0}` `{1}` が引数）に持つ。日本語の文を Rust に直接書かない
- README は `README.md`（日本語・基準）と `README.en.md` / `README.zh-CN.md` / `README.zh-TW.md` / `README.ko.md` の 5 版。機能を変えたら 5 版とも更新する
