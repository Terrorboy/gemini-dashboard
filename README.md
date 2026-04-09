# Gemini CLI 실시간 상태 대시보드

> 이 프로젝트는 [Claude Code](https://claude.ai/code)를 통해 바이브 코딩으로 제작되었습니다.

Gemini CLI의 훅 시스템을 이용해 세션 상태를 실시간으로 WebSocket 대시보드에 표시하는 시스템입니다.

```
Gemini CLI 훅 이벤트 발생
  └─ ~/.gemini/gemini-state-hook.js  →  HTTP POST  →  server/ws-server.js
       └─ WebSocket broadcast
              └─ dashboard.html (브라우저) / Gemini Dashboard.app (Tauri)
```

---

## 스크린샷

### 메인 대시보드
![메인 대시보드](screenshot/main.png)

### 컨텍스트 상세 보기
![컨텍스트 상세](screenshot/detail.png)

---

## 주요 기능

- **실시간 연결** — WebSocket으로 Gemini CLI 상태를 즉시 반영
- **프로젝트 현황** — 작업중 / 대기중 / 완료 상태 표시, 작업중이 항상 맨 위
- **변경 로그** — 이벤트 발생 시 타임스탬프와 함께 기록, 지우기 가능
- **최근 컨텍스트** — 최근 5개 대화 요약 + 질문 표시, 클릭 시 전문 확인
- **컨텍스트 상세** — 헤더 고정, 본문 스크롤, JSON/HTML 내보내기
- **다크모드** — 시스템 설정 자동 대응

---

## 파일 구조

```
gemini-live/
├── package.json                      # 의존성 및 빌드 스크립트
├── dashboard.html                    # 실시간 대시보드 (브라우저 또는 Tauri 앱)
├── screenshot/
│   ├── main.png                      # 메인 화면
│   └── detail.png                    # 컨텍스트 상세 화면
├── server/
│   └── ws-server.js                  # WebSocket + HTTP 서버 (port 4242)
├── tauri-app/                        # 데스크탑 앱 (선택사항)
└── .gemini/
    ├── settings.json                 # Gemini CLI 훅 설정 (예시)
    ├── gemini-state-hook.js          # 훅 스크립트 (load/inject/save/end)
    └── state.json                    # 런타임 상태 저장소 (자동 생성)
```

---

## 설치

```bash
cd gemini-live
npm install
```

---

## 사용 방법

### 1. 서버 실행

> **Gemini Dashboard.app이 실행 중이면 ws-server가 자동으로 켜집니다.**
> 앱이 켜져 있을 때 아래 명령어를 따로 실행하면 포트 4242 충돌이 납니다.

**방법 A — Tauri 앱으로 실행 (권장)**

```bash
open "/Applications/Gemini Dashboard.app"
```

**방법 B — 터미널에서 직접 실행 (앱 꺼져 있을 때)**

```bash
node server/ws-server.js
```

### 2. 대시보드 열기

브라우저에서 `dashboard.html`을 직접 열거나 서버 주소로 접속합니다.

```bash
open dashboard.html
# 또는
open http://localhost:4242
```

### 3. 훅 스크립트 글로벌 설치

```bash
cp .gemini/gemini-state-hook.js ~/.gemini/
```

### 4. 훅 설정 추가

훅 설정은 **글로벌** 또는 **프로젝트별** 두 가지 방식으로 등록할 수 있습니다.

**방법 A — 글로벌 (모든 프로젝트에 자동 적용)**

`~/.gemini/settings.json`에 등록하면 어떤 디렉터리에서 Gemini CLI를 실행해도 훅이 동작합니다.

파일이 없으면 아래 내용으로 새로 만들고, 이미 있으면 `hooksConfig`와 `hooks` 항목을 수동으로 추가하세요.

```json
{
  "hooksConfig": { "enabled": true },
  "hooks": {
    "SessionStart": [{ "hooks": [{ "type": "command", "name": "state-load",   "command": "node ~/.gemini/gemini-state-hook.js load"   }] }],
    "BeforeAgent":  [{ "hooks": [{ "type": "command", "name": "state-inject", "command": "node ~/.gemini/gemini-state-hook.js inject" }] }],
    "AfterAgent":   [{ "hooks": [{ "type": "command", "name": "state-save",   "command": "node ~/.gemini/gemini-state-hook.js save"   }] }],
    "SessionEnd":   [{ "hooks": [{ "type": "command", "name": "state-end",    "command": "node ~/.gemini/gemini-state-hook.js end"    }] }]
  }
}
```

**방법 B — 프로젝트별 (특정 프로젝트에만 적용)**

모니터링할 프로젝트 루트의 `.gemini/settings.json`에 등록합니다. 파일이 없으면 새로 만들고, 이미 있으면 `hooksConfig`와 `hooks` 항목을 수동으로 추가하세요.

```json
{
  "hooksConfig": { "enabled": true },
  "hooks": {
    "SessionStart": [{ "hooks": [{ "type": "command", "name": "state-load",   "command": "node ~/.gemini/gemini-state-hook.js load"   }] }],
    "BeforeAgent":  [{ "hooks": [{ "type": "command", "name": "state-inject", "command": "node ~/.gemini/gemini-state-hook.js inject" }] }],
    "AfterAgent":   [{ "hooks": [{ "type": "command", "name": "state-save",   "command": "node ~/.gemini/gemini-state-hook.js save"   }] }],
    "SessionEnd":   [{ "hooks": [{ "type": "command", "name": "state-end",    "command": "node ~/.gemini/gemini-state-hook.js end"    }] }]
  }
}
```

> 글로벌과 프로젝트 설정이 동시에 있으면 **둘 다 실행**됩니다. 중복 방지를 위해 하나만 설정하세요.
```

---

## 서버 엔드포인트

| 메서드 | 경로 | 설명 |
|--------|------|------|
| `GET`  | `http://localhost:4242` | 대시보드 HTML 서빙 |
| `WS`   | `ws://localhost:4242` | 실시간 연결 |
| `POST` | `http://localhost:4242/hook` | 훅 이벤트 수신 |
| `GET`  | `http://localhost:4242/state` | 현재 상태 스냅샷 |

---

## 환경변수

| 변수 | 기본값 | 설명 |
|------|--------|------|
| `GEMINI_HOOK_SERVER` | `http://localhost:4242` | WebSocket 서버 주소 |
| `GEMINI_HOOK_STATE`  | `~/.gemini/state.json`  | state.json 경로 |

포트를 바꿀 때는 서버와 훅 두 곳을 함께 맞춰야 합니다.

```bash
# 서버
node server/ws-server.js --port=9000

# 훅 (~/.zshrc 또는 ~/.bashrc에 추가)
export GEMINI_HOOK_SERVER=http://localhost:9000
```

---

## Tauri 데스크탑 앱

앱 실행 시 ws-server가 자동으로 함께 시작되고, 앱 종료 시 함께 종료됩니다.

### 사전 요구사항

```bash
# Rust
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh

# Tauri CLI
cd tauri-app && npm install
```

### 빌드

```bash
# 루트 디렉터리에서 (UI 동기화 + ws-server 번들링 + Tauri 빌드 한 번에)
npm run tauri
```

결과물:
- `tauri-app/src-tauri/target/release/bundle/macos/Gemini Dashboard.app`
- `tauri-app/src-tauri/target/release/bundle/dmg/Gemini Dashboard_1.0.0_aarch64.dmg`

### 개발 모드

```bash
cd tauri-app
npm run dev
```

### 포트 변경 시

```bash
# macOS
GEMINI_HOOK_SERVER=http://localhost:9000 open "Gemini Dashboard.app"

# Windows
set GEMINI_HOOK_SERVER=http://localhost:9000 && start "Gemini Dashboard.exe"
```

---

## Windows 빌드

### 사전 요구사항

```powershell
# Rust (PowerShell)
winget install Rustlang.Rustup

# WebView2 (Windows 10 최신 버전은 기본 탑재, 아니면 설치 필요)
# https://developer.microsoft.com/microsoft-edge/webview2/

# Tauri CLI
cd tauri-app && npm install
```

### 빌드

```powershell
# 루트 디렉터리에서
npm run tauri
```

결과물:
- `tauri-app\src-tauri\target\release\bundle\nsis\Gemini Dashboard_1.0.0_x64-setup.exe` (설치 파일)
- `tauri-app\src-tauri\target\release\bundle\msi\Gemini Dashboard_1.0.0_x64_en-US.msi`

### Node 자동 탐색 경로 (Windows)

앱 실행 시 아래 순서로 node를 탐색합니다.

- `C:\Program Files\nodejs\node.exe`
- `C:\Program Files (x86)\nodejs\node.exe`
- `%APPDATA%\nvm\`, `%LOCALAPPDATA%\fnm\node-versions\`, `%LOCALAPPDATA%\nvs\default\`

위 경로에 해당하지 않는 방식으로 Node를 설치했다면 ws-server가 자동으로 시작되지 않을 수 있습니다. 이 경우 별도 터미널에서 수동으로 실행하세요.

```powershell
node server\ws-server.js
```

---

## state.json 구조

`~/.gemini/state.json`에 자동으로 저장됩니다.

```json
{
  "sessionId": "string",
  "createdAt": "ISO8601",
  "lastSessionAt": "ISO8601",
  "updatedAt": "ISO8601",
  "tasks": ["[2026-04-09T10:00:00Z] 완료된 작업 요약..."],
  "context": [
    {
      "prompt": "사용자 입력 내용",
      "text": "응답 요약 (120자)",
      "full": "응답 전문",
      "time": "ISO8601"
    }
  ],
  "projects": [
    {
      "name": "project-name",
      "status": "active | working | done",
      "desc": "프로젝트 설명"
    }
  ]
}
```

> `waiting` 상태 프로젝트는 대시보드에서 자동으로 숨겨집니다.

---

## 참고 사항

- 훅 stdout에는 반드시 JSON만 출력 (Gemini CLI 규칙)
- 디버그 로그는 stderr로 출력
- 훅은 fire-and-forget 방식으로 동작해 Gemini 응답 속도에 영향을 주지 않음
- `ws-server.js`는 `ws` 패키지만 사용 (외부 의존성 최소화)
- `dashboard.html`은 단일 파일, 외부 CDN 없음, 다크모드 자동 대응
- Tauri 앱은 esbuild로 번들된 단일 JS 파일(`ws-server-bundle.js`)을 내장
- `npm run tauri` 실행 시 `dashboard.html` → `tauri-app/dist/index.html` 자동 동기화
