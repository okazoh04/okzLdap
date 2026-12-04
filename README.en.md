# okzLdap

A desktop client for browsing and editing LDAP servers with a GUI.
It takes its feel from Apache Directory Studio (directory tree on the left, entry editor in the center, operation log at the bottom),
in a lighter, simplified form. It uses the same stack as okzMongo (Tauri v2 + React 19 + Rust).

**Other languages:**
[日本語](README.md) | [中文（简体）](README.zh-CN.md) | [中文（繁體）](README.zh-TW.md) | [한국어](README.ko.md)

---

## Features

- **Connection management**: add, edit, and delete connection settings; test a connection (lists the base DNs)
- **Connection security**: none (plain text) / StartTLS / LDAPS. Certificate verification can be skipped (for self-signed certificates)
- **Connecting via SSH**: connect to LDAP through a jump host (authentication with a private key file or a password)
- **Directory tree**: expand connection → base DN → child entries with lazy loading. On servers that return `hasSubordinates`, nodes without children show no arrow
- **Entry editing**: edit attributes and values in a table; only the changes are sent as a Modify (add, replace, and delete are detected automatically). Binary attributes are read-only
- **Attribute suggestions**: reads the schema from the entry's objectClass and shows the attributes you can add as candidates (required attributes are marked with `*`). Typing `;` after an attribute name also suggests options such as `lang-ja` and `phonetic` (e.g. `cn;lang-ja;phonetic`)
- **New entry**: add an entry by entering a DN and attributes in “name: value” form
- **LDIF export and import**: export the whole connection or the subtree under a chosen entry as LDIF (RFC 2849), and import an LDIF file one entry at a time (failed entries can be reviewed in a list)
- **Delete**: delete an entry (the server rejects entries that have children)
- **Search**: specify the base, scope (base only / one level / subtree), and filter. Up to 1000 results
- **Operation log**: connections, reads, searches, changes, deletions, and LDIF import/export are shown in the bottom panel with time, duration, and success/failure
- **Environment policy**: set an environment tier (production / staging / development) per connection and choose allow / warn / block for each operation. Dangerous operations in production ask for confirmation, and blocked operations are not run (change it from the ⚙ button in the title bar)
- **Multilingual**: 18 languages (see below). Switch from the status bar; the initial language is detected from the OS

## Requirements

- Rust (stable) and Cargo
- Node.js (18 or later recommended) and npm
- Linux: the Tauri runtime requirements such as WebKit2GTK 4.1 (see [Tauri prerequisites](https://tauri.app/start/prerequisites/))
- Optional: the Windows cross build (`build-windows.sh`) needs cargo-xwin / clang / lld, etc.

LDAP communication uses the pure-Rust `ldap3` crate, and TLS uses rustls, so OpenSSL is not required.
SSH connections use `russh`.

## Build

```bash
./build.sh
```

The binary is created at `src-tauri/target/release/okzldap`. On Wayland, to avoid WebKit rendering problems,
start it with `GDK_BACKEND=x11` and `WEBKIT_DISABLE_DMABUF_RENDERER=1` as `build.sh` does (the desktop entry created by `install.sh` already sets them).

For development, the following command starts Tauri and Vite together.

```bash
npm install
GDK_BACKEND=x11 npx tauri dev
```

## Install

```bash
./build.sh      # build first
./install.sh
```

- Installs the binary to `~/bin/okzldap` (replaced via a temporary file so it works even while running)
- Places the icon at `~/.local/share/icons/hicolor/128x128/apps/okzldap.png`
- Creates the menu entry `~/.local/share/applications/okzldap.desktop`

If `~/bin` is not on your PATH, add `export PATH="$HOME/bin:$PATH"` to `~/.bashrc` or similar.

## Multilingual support

The following languages are supported. Switch with “Language” in the status bar; the chosen language is kept for the next launch.

日本語 / 中文（简体）/ 中文（繁體）/ 한국어 / Русский / Қазақша / Español / Português / Français / Deutsch / Italiano / Nederlands / Svenska / Norsk / العربية / ไทย / Tiếng Việt / English

- The strings are in `src/locales/`. The base is `ja.ts`; because of `Messages = typeof ja`, a missing key in any other language file is caught at build time
- Backend errors are returned as translation keys and translated into the current language on the frontend (`src/errors.ts`)
- To add a language, create a translation file in `src/locales/` with the same keys as `ja.ts`, and register it in `LOCALES` in `src/i18n.ts`

## Connecting via SSH

In the connection form, under “SSH tunnel”, enable “Connect via SSH” and enter the SSH host, port, and username.

- If you specify a private key file, key authentication is used; otherwise password authentication is used
- The SSH password is also encrypted with AES-256-GCM when saved
- Authentication via an SSH agent is not supported yet

## Environment policy

- Choose the environment tier in the connection settings. The default is development
- Six operations are covered: add entry, modify attributes, delete entry, change password, change photo, and LDIF import
- "Warn" shows a confirmation dialog, and "block" does not run the operation. Settings are saved per browser
- The check runs in the frontend as a safety guard. It does not replace server-side permissions

## Data locations

| Content | Location |
|---|---|
| Connection settings | `~/.local/share/info.okazoh.okzldap/connections.json` (permissions 600) |
| Password encryption key | `~/.local/share/info.okazoh.okzldap/key.bin` |

Passwords are saved encrypted with AES-256-GCM (with an `enc:` prefix).
If the key file is deleted, saved passwords can no longer be decrypted; in that case, open the connection settings and enter the passwords again.

## Limitations (current version)

- Renaming tree entries (ModifyDN), specifying attribute options other than `;binary`, and schema validation are not supported
- Search results are limited to 1000 entries
- If you change connection settings while connected, the changes take effect on the next connection
- Operational attributes such as dates and UUIDs are listed, but they are sent for editing like normal attributes (the server rejects them with an error if not allowed)
- LDIF import only adds entries. An existing DN is reported as a failure and is not overwritten. Only `changetype: add` is supported
- SSH connections do not verify the host key (the same approach as okzMongo). The tool assumes use on trusted networks
- Over SSH, LDAPS / StartTLS certificates do not match the host name, so “skip certificate verification” may be required
- Attribute suggestions are shown only in the entry editor (not in the new-entry dialog)

## License

MIT (see [LICENSE](LICENSE))
