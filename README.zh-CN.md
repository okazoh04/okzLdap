# okzLdap

一款用于通过图形界面浏览和编辑 LDAP 服务器的桌面客户端。
操作体验参考了 Apache Directory Studio（左侧为目录树，中间为条目编辑，底部为操作日志），
并做了轻量化和简化。与 okzMongo 采用相同的架构（Tauri v2 + React 19 + Rust）。

**其他语言 / Other languages:**
[日本語](README.md) | [English](README.en.md) | [中文（繁體）](README.zh-TW.md) | [한국어](README.ko.md)

---

## 主要功能

- **连接管理**：添加、编辑、删除连接设置；测试连接（显示基点 DN 列表）
- **连接方式**：无（明文）/ StartTLS / LDAPS。支持跳过证书验证（适用于自签名证书）
- **通过 SSH 连接**：经由跳板服务器连接 LDAP（使用私钥文件或密码认证）
- **目录树**：按需加载，展开 连接 → 基点 DN → 子条目。对于返回 `hasSubordinates` 的服务器，没有子条目的节点不显示箭头
- **条目编辑**：以表格形式编辑属性和值，仅将变更部分以 Modify 发送（自动判断添加、替换、删除）。二进制属性为只读
- **可添加属性的提示**：根据条目的 objectClass 读取架构，并将可添加的属性作为候选显示（必填属性带 `*` 标记）。在属性名后输入 `;` 时，还会提示 `lang-ja`、`phonetic` 等选项（例如 `cn;lang-ja;phonetic`）
- **新建条目**：以“名称: 值”的形式输入 DN 和属性后添加
- **LDIF 导出与导入**：可将整个连接或所选条目以下的内容导出为 LDIF（RFC 2849），并逐条导入 LDIF（失败的条目可在列表中查看）
- **删除**：删除条目（包含子条目的条目会被服务器拒绝）
- **搜索**：指定基点、范围（仅基点 / 仅一级 / 整个子树）和过滤器。最多显示 1000 条结果
- **操作日志**：连接、读取、搜索、修改、删除以及 LDIF 导入导出，均在底部面板显示时间、耗时和成功与否
- **环境策略**：为每个连接设置环境类型（生产 / 预发布 / 开发），并为每种环境、每种操作设定“允许 / 警告 / 禁止”。生产环境中的删除等操作会要求确认，被禁止的操作不会执行（可通过标题栏的 ⚙ 修改）
- **多语言**：支持 18 种语言（见下文）。可在状态栏切换，初始语言根据操作系统自动判断

## 运行环境

- Rust（stable）和 Cargo
- Node.js（推荐 18 或更高版本）和 npm
- Linux：Tauri 的运行环境，例如 WebKit2GTK 4.1（参见 [Tauri 前提条件](https://tauri.app/start/prerequisites/)）
- 可选：Windows 交叉编译（`build-windows.sh`）需要 cargo-xwin / clang / lld 等

LDAP 通信使用纯 Rust 实现的 `ldap3` crate，TLS 使用 rustls，因此不需要 OpenSSL。
SSH 连接使用 `russh`。

## 构建

```bash
./build.sh
```

二进制文件会生成在 `src-tauri/target/release/okzldap`。在 Wayland 环境下，为避免 WebKit 渲染问题，
请与 `build.sh` 相同，使用 `GDK_BACKEND=x11` 和 `WEBKIT_DISABLE_DMABUF_RENDERER=1` 启动（`install.sh` 创建的桌面项已预先设置）。

开发时可用以下命令同时启动 Tauri 和 Vite。

```bash
npm install
GDK_BACKEND=x11 npx tauri dev
```

## 安装

```bash
./build.sh      # 先构建
./install.sh
```

- 将二进制文件安装到 `~/bin/okzldap`（通过临时文件替换，即使正在运行也可以更新）
- 将图标放置到 `~/.local/share/icons/hicolor/128x128/apps/okzldap.png`
- 创建菜单项 `~/.local/share/applications/okzldap.desktop`

如果 `~/bin` 不在 PATH 中，请在 `~/.bashrc` 等文件中添加 `export PATH="$HOME/bin:$PATH"`。

## 多语言支持

支持以下语言。可通过状态栏的“语言”切换，所选语言在下次启动时仍会保留。

日本語 / 中文（简体）/ 中文（繁體）/ 한국어 / Русский / Қазақша / Español / Português / Français / Deutsch / Italiano / Nederlands / Svenska / Norsk / العربية / ไทย / Tiếng Việt / English

- 文案位于 `src/locales/`。基准为 `ja.ts`，由于 `Messages = typeof ja`，其他语言文件中遗漏的键会在构建时被检测出来
- 后端错误以翻译键返回，由前端翻译为当前语言（`src/errors.ts`）
- 如需添加语言，请在 `src/locales/` 中创建与 `ja.ts` 相同键的翻译文件，并在 `src/i18n.ts` 的 `LOCALES` 中注册

## 通过 SSH 连接

在连接设置表单的“SSH 隧道”中启用“通过 SSH 连接”，然后填写 SSH 主机、端口和用户名。

- 指定私钥文件时使用密钥认证，否则使用密码认证
- SSH 密码同样以 AES-256-GCM 加密保存
- 暂不支持通过 SSH 代理（agent）进行认证

## 环境策略

- 在连接设置中选择环境类型，默认为“开发”
- 涵盖 6 种操作：添加条目、修改属性、删除条目、修改密码、修改照片、导入 LDIF
- “警告”会弹出确认对话框，“禁止”则不执行。设置按浏览器保存
- 该判断在前端进行，作为安全防护，不能替代服务器端的权限

## 数据保存位置

| 内容 | 位置 |
|---|---|
| 连接设置 | `~/.local/share/info.okazoh.okzldap/connections.json`（权限 600） |
| 密码加密密钥 | `~/.local/share/info.okazoh.okzldap/key.bin` |

密码以 AES-256-GCM 加密保存（带 `enc:` 前缀）。
如果删除密钥文件，已保存的密码将无法解密，此时请打开连接设置重新输入密码。

## 限制事项（当前版本）

- 不支持目录树中的重命名（ModifyDN）、属性类型选项（`;binary` 以外）的指定以及架构验证
- 搜索结果最多 1000 条
- 连接期间修改连接设置，将在下次连接时生效
- 日期、UUID 等运行属性会显示在列表中，但编辑时与普通属性相同发送（服务器拒绝时会显示错误）
- LDIF 导入仅支持添加。已存在的 DN 会被报告为失败且不会覆盖。仅支持 `changetype: add`
- SSH 连接不验证主机密钥（与 okzMongo 相同的处理方式）。本工具假定在可信网络中使用
- 通过 SSH 使用 LDAPS / StartTLS 时，证书的主机名不匹配，可能需要“跳过证书验证”
- 可添加属性的提示仅在条目编辑界面显示（新建条目对话框中不显示）

## 许可证

MIT（参见 [LICENSE](LICENSE)）
