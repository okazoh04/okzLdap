# okzLdap

LDAP 서버를 GUI로 탐색하고 편집하는 데스크톱 클라이언트입니다.
Apache Directory Studio의 사용감(왼쪽에 디렉터리 트리, 가운데에 항목 편집, 아래에 작업 로그)을 참고해
가볍고 단순하게 만들었습니다. okzMongo와 같은 구성(Tauri v2 + React 19 + Rust)으로 제작했습니다.

**다른 언어 / Other languages:**
[日本語](README.md) | [English](README.en.md) | [中文（简体）](README.zh-CN.md) | [中文（繁體）](README.zh-TW.md)

---

## 주요 기능

- **연결 관리**: 연결 설정 추가·편집·삭제, 연결 테스트(기준 DN 목록 표시)
- **연결 방식**: 없음(평문) / StartTLS / LDAPS. 인증서 검증 생략(자체 서명 인증서용)을 지원합니다
- **SSH를 통한 연결**: 점프 호스트를 거쳐 LDAP에 연결합니다(개인 키 파일 또는 비밀번호로 인증)
- **디렉터리 트리**: 연결 → 기준 DN → 하위 항목을 지연 로딩으로 펼칩니다. `hasSubordinates`를 반환하는 서버에서는 하위 항목이 없는 노드에 화살표를 표시하지 않습니다
- **항목 편집**: 속성과 값을 표에서 편집하고, 변경된 부분만 Modify로 보냅니다(추가·대체·삭제를 자동 판단). 바이너리 속성은 읽기 전용입니다
- **추가 가능한 속성 도움 기능**: 항목의 objectClass에서 스키마를 읽어 추가할 수 있는 속성을 후보로 보여 줍니다(필수 속성에는 `*` 표시)
- **새 항목**: DN과 “이름: 값” 형식의 속성을 입력해 추가합니다
- **LDIF 내보내기·가져오기**: 연결 전체 또는 선택한 항목 아래를 LDIF(RFC 2849)로 내보내고, LDIF를 한 항목씩 추가합니다(실패한 항목은 목록에서 확인할 수 있습니다)
- **삭제**: 항목 삭제(하위 항목이 있는 항목은 서버가 거부합니다)
- **검색**: 기준, 범위(기준만 / 바로 아래 / 하위 트리 전체), 필터를 지정합니다. 결과는 최대 500건입니다
- **작업 로그**: 연결·조회·검색·변경·삭제·LDIF 입출력을 시간, 소요 시간, 성공 여부와 함께 하단 패널에 표시합니다
- **다국어**: 18개 언어를 지원합니다(아래 참고). 상태 표시줄에서 전환할 수 있으며, 처음에는 OS 언어를 기준으로 정합니다

## 필요한 것

- Rust(stable)와 Cargo
- Node.js(18 이상 권장)와 npm
- Linux: WebKit2GTK 4.1 등 Tauri 실행 환경([Tauri 사전 요구 사항](https://tauri.app/start/prerequisites/) 참고)
- 선택 사항: Windows용 교차 빌드(`build-windows.sh`)에는 cargo-xwin / clang / lld 등이 필요합니다

LDAP 통신에는 순수 Rust 구현의 `ldap3` 크레이트를 사용하고, TLS에는 rustls를 사용하므로 OpenSSL은 필요하지 않습니다.
SSH 연결에는 `russh`를 사용합니다.

## 빌드

```bash
./build.sh
```

`src-tauri/target/release/okzldap`에 바이너리가 생성됩니다. Wayland 환경에서는 WebKit 렌더링 문제를 피하기 위해
`build.sh`와 같이 `GDK_BACKEND=x11`과 `WEBKIT_DISABLE_DMABUF_RENDERER=1`을 설정하고 실행하세요(`install.sh`로 만든 데스크톱 항목에는 이미 설정되어 있습니다).

개발 중에는 다음 명령으로 Tauri와 Vite를 함께 실행할 수 있습니다.

```bash
npm install
GDK_BACKEND=x11 npx tauri dev
```

## 설치

```bash
./build.sh      # 먼저 빌드합니다
./install.sh
```

- 바이너리를 `~/bin/okzldap`에 설치합니다(실행 중에도 교체할 수 있도록 임시 파일을 거칩니다)
- 아이콘을 `~/.local/share/icons/hicolor/128x128/apps/okzldap.png`에 둡니다
- 메뉴 항목 `~/.local/share/applications/okzldap.desktop`을 만듭니다

`~/bin`이 PATH에 없다면 `~/.bashrc` 등에 `export PATH="$HOME/bin:$PATH"`를 추가하세요.

## 다국어 지원

다음 언어를 지원합니다. 상태 표시줄의 “언어”에서 전환할 수 있으며, 선택한 언어는 다음 실행 때도 유지됩니다.

日本語 / 中文（简体）/ 中文（繁體）/ 한국어 / Русский / Қазақша / Español / Português / Français / Deutsch / Italiano / Nederlands / Svenska / Norsk / العربية / ไทย / Tiếng Việt / English

- 문자열은 `src/locales/`에 있습니다. 기준은 `ja.ts`이며, `Messages = typeof ja` 덕분에 다른 언어 파일에서 번역이 빠진 키는 빌드할 때 감지됩니다
- 백엔드 오류는 번역 키로 반환되며, 프런트엔드에서 현재 언어로 번역합니다(`src/errors.ts`)
- 언어를 추가하려면 `src/locales/`에 `ja.ts`와 같은 키를 가진 번역 파일을 만들고, `src/i18n.ts`의 `LOCALES`에 등록하세요

## SSH를 통한 연결

연결 설정 양식의 “SSH 터널”에서 “SSH를 통해 연결”을 켜고, SSH 호스트·포트·사용자 이름을 입력합니다.

- 개인 키 파일을 지정하면 키 인증을, 지정하지 않으면 비밀번호 인증을 사용합니다
- SSH 비밀번호도 AES-256-GCM으로 암호화해 저장합니다
- SSH 에이전트를 통한 인증은 아직 지원하지 않습니다

## 데이터 저장 위치

| 내용 | 위치 |
|---|---|
| 연결 설정 | `~/.local/share/info.okazoh.okzldap/connections.json`(권한 600) |
| 비밀번호 암호화 키 | `~/.local/share/info.okazoh.okzldap/key.bin` |

비밀번호는 AES-256-GCM으로 암호화되어 저장됩니다(`enc:` 접두사 포함).
키 파일을 삭제하면 저장된 비밀번호를 복호화할 수 없으므로, 이 경우에는 연결 설정을 다시 열어 비밀번호를 다시 입력하세요.

## 제한 사항(현재 버전)

- 트리에서의 이름 변경(ModifyDN), `;binary` 이외의 속성 옵션 지정, 스키마 검증은 지원하지 않습니다
- 검색 결과는 최대 500건입니다
- 연결한 상태에서 연결 설정을 바꾸면, 다음 연결부터 반영됩니다
- 날짜, UUID 같은 운영 속성은 목록에 표시되지만, 편집할 때는 일반 속성과 같이 전송됩니다(서버가 거부하면 오류를 표시합니다)
- LDIF 가져오기는 추가만 합니다. 이미 있는 DN은 실패로 보고되며 덮어쓰지 않습니다. `changetype`은 `add`만 지원합니다
- SSH 연결에서는 호스트 키를 검증하지 않습니다(okzMongo와 같은 방식입니다). 신뢰할 수 있는 네트워크에서의 사용을 전제로 합니다
- SSH를 거쳐 LDAPS / StartTLS를 사용하면 인증서의 호스트 이름이 일치하지 않으므로, “인증서 검증 생략”이 필요할 수 있습니다
- 추가 가능한 속성 후보는 항목 편집 화면에서만 표시합니다(새 항목 대화상자에는 표시하지 않습니다)

## 라이선스

MIT([LICENSE](LICENSE) 참고)
