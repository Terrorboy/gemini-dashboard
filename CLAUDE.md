# 프로젝트 컨텍스트 — Gemini CLI / Claude Code 실시간 상태 대시보드

## 개요

Gemini CLI(또는 Claude Code)의 훅 시스템을 이용해 세션 상태를 실시간으로 WebSocket 대시보드에 표시하는 시스템이다.

```
CLI 훅 이벤트 발생
  └─ gemini-state-hook.js  →  HTTP POST  →  ws-server.js (Node.js)
                                                  └─ WebSocket broadcast
                                                         └─ dashboard.html (브라우저, 어디서든)
```

---

## 파일 구조

```
gemini-ws/
├── package.json                      # 의존성: ws ^8.18.0
├── dashboard.html                    # 실시간 대시보드 (브라우저에서 열기)
├── server/
│   └── ws-server.js                  # WebSocket + HTTP 서버 (port 4242)
└── .gemini/
    ├── settings.json                 # Gemini CLI 훅 설정
    ├── gemini-state-hook.js          # 단일 파일 훅 (옵션: load/inject/save/end)
    └── state.json                    # 런타임 상태 저장소 (자동 생성)
```

---

## 각 파일 역할

### `server/ws-server.js`
- **HTTP POST** `http://localhost:4242/hook` — 훅에서 이벤트 수신
- **WebSocket** `ws://localhost:4242` — 대시보드 브라우저에 브로드캐스트
- **HTTP GET** `http://localhost:4242/state` — 현재 상태 스냅샷
- 클라이언트 연결 시 즉시 `snapshot` 메시지로 현재 상태 전송
- 이벤트 타입: `SessionStart`, `BeforeAgent`, `AfterAgent`, `SessionEnd`, `ProjectUpdate`

### `gemini-state-hook.js`
- `process.argv[2]` 로 이벤트 분기: `load` / `inject` / `save` / `end`
- stdin으로 Gemini CLI의 JSON 입력 수신, stdout으로 JSON 응답
- 상태를 `.gemini/state.json`에 저장하고 `ws-server.js`에 HTTP POST
- 환경변수 `GEMINI_HOOK_SERVER` 로 서버 주소 변경 가능 (기본: `http://localhost:4242`)
- `AfterAgent`에서 응답에 "완료/done/finished" 키워드 감지 시 tasks에 기록
- context는 최근 5개(`MAX_CONTEXT`)만 슬라이딩 유지

### `dashboard.html`
- 브라우저에서 직접 열어 사용 (로컬 서버 불필요 — WebSocket만 연결)
- WebSocket 연결 끊기면 5초 후 자동 재연결
- 연결 시 `snapshot` 수신 → 상태 렌더링
- `update` 메시지 수신 → 변경사항만 diff해서 변경 로그에 추가
- 표시 항목: 메트릭(완료작업/진행중/컨텍스트/이벤트수), 프로젝트 목록, 변경 로그, 최근 컨텍스트

### `state.json` 구조
```json
{
  "sessionId": "string",
  "createdAt": "ISO8601",
  "lastSessionAt": "ISO8601",
  "updatedAt": "ISO8601",
  "tasks": ["[2026-04-09T10:00:00Z] 완료된 작업 요약..."],
  "context": ["최근 응답 요약 (최대 5개)"],
  "projects": [
    {
      "name": "project-name",
      "status": "active | done | waiting",
      "progress": 75,
      "desc": "프로젝트 설명"
    }
  ]
}
```

---

## 실행 방법

```bash
# 1. 의존성 설치
cd gemini-ws && npm install

# 2. WebSocket 서버 시작 (상시 실행)
node server/ws-server.js

# 3. 대시보드 열기
open dashboard.html   # 또는 브라우저에서 파일 직접 열기

# 4. Gemini CLI 프로젝트에 훅 설치
cp .gemini/gemini-state-hook.js  /your-project/.gemini/
cp .gemini/settings.json         /your-project/.gemini/
```

---

## 다음 작업 후보 (논의 중)

- [ ] Claude Code 훅으로 포팅 (이벤트명 다름: `PreToolUse`, `PostToolUse`, `Stop` 등)
- [ ] `settings.json` HTTP 훅 타입으로 스크립트 없이 직접 연결
- [ ] 여러 프로젝트를 하나의 서버에서 관리 (프로젝트 ID 구분)
- [ ] `projects` 배열 자동 감지 (git remote, package.json name 등에서 추출)
- [ ] 대시보드에서 프로젝트 상태 직접 편집 기능
- [ ] 인증 추가 (외부 접근 시 토큰 검증)

---

## 참고 사항

- 훅 stdout에는 반드시 JSON만 출력 (Gemini CLI / Claude Code 공통 규칙)
- 디버그 로그는 반드시 stderr로 출력
- ws-server.js는 `ws` 패키지만 사용 (외부 의존성 최소화)
- dashboard.html은 단일 파일, 외부 CDN 없음, 다크모드 대응
