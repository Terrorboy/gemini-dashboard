#!/usr/bin/env node
/**
 * Gemini CLI 훅 — WebSocket 서버로 이벤트 전송
 *
 * settings.json:
 * {
 *   "hooks": {
 *     "SessionStart":  [{ "name": "state-load",   "command": "node .gemini/gemini-state-hook.js load"   }],
 *     "BeforeAgent":   [{ "name": "state-inject", "command": "node .gemini/gemini-state-hook.js inject" }],
 *     "AfterAgent":    [{ "name": "state-save",   "command": "node .gemini/gemini-state-hook.js save"   }],
 *     "SessionEnd":    [{ "name": "state-end",    "command": "node .gemini/gemini-state-hook.js end"    }]
 *   }
 * }
 */

const fs   = require('fs');
const path = require('path');
const http = require('http');
const os   = require('os');

// ─── 설정 ────────────────────────────────────────────────────────────────────

const WS_SERVER   = process.env.GEMINI_HOOK_SERVER || 'http://localhost:4242';
const STATE_FILE  = process.env.GEMINI_HOOK_STATE
  ? path.resolve(process.env.GEMINI_HOOK_STATE)
  : path.join(os.homedir(), '.gemini', 'state.json');
const MAX_CONTEXT = 5;

// ─── 유틸 ────────────────────────────────────────────────────────────────────

const log = (...a) => process.stderr.write('[hook] ' + a.join(' ') + '\n');
const out = (obj)  => process.stdout.write(JSON.stringify(obj) + '\n');

function loadState() {
  let s = { tasks: [], context: [], projects: [], createdAt: new Date().toISOString() };
  try {
    if (fs.existsSync(STATE_FILE)) s = { ...s, ...JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) };
  } catch (e) { log('state 읽기 실패:', e.message); }
  if (!Array.isArray(s.tasks))    s.tasks    = [];
  if (!Array.isArray(s.projects)) s.projects = [];
  // 구형 string 배열 → 객체 배열 마이그레이션
  if (!Array.isArray(s.context))  s.context  = [];
  s.context = s.context.map(c =>
    typeof c === 'string' ? { text: c, full: c, time: null } : c
  );
  return s;
}

function saveState(s) {
  try {
    fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
    fs.writeFileSync(STATE_FILE, JSON.stringify(s, null, 2));
  } catch (e) { log('state 저장 실패:', e.message); }
}

function detectProject() {
  const cwd = process.cwd();
  let name = path.basename(cwd);

  // package.json name 우선
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(cwd, 'package.json'), 'utf8'));
    if (pkg.name) name = pkg.name;
  } catch {}

  // git remote에서 repo 이름 추출
  try {
    const { execSync } = require('child_process');
    const remote = execSync('git remote get-url origin 2>/dev/null', { cwd, encoding: 'utf8' }).trim();
    if (remote) {
      const match = remote.match(/([^/:]+?)(\.git)?$/);
      if (match) name = match[1];
    }
  } catch {}

  return name;
}

function readStdin() {
  return new Promise(resolve => {
    let raw = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', c => (raw += c));
    process.stdin.on('end', () => { try { resolve(JSON.parse(raw)); } catch { resolve({}); } });
  });
}

function postHookEvent(hookEvent, sessionId, data) {
  // fire-and-forget: Gemini를 블로킹하지 않음
  try {
    const body = JSON.stringify({ hookEvent, sessionId, data });
    const url  = new URL(`${WS_SERVER}/hook`);
    const opts = {
      hostname: url.hostname,
      port:     url.port || 80,
      path:     url.pathname,
      method:   'POST',
      headers:  { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
    };
    const req = http.request(opts, res => {
      res.resume(); // 응답 바디 버림
      log(`POST ${hookEvent} → HTTP ${res.statusCode}`);
    });
    req.on('error', e => log('서버 연결 실패:', e.message));
    req.setTimeout(1000, () => req.destroy());
    req.write(body);
    req.end();
    // unref: 이 요청 때문에 프로세스가 살아있지 않도록
    if (req.socket) req.socket.unref();
    req.on('socket', s => s.unref());
  } catch (e) {
    log('postHookEvent 오류:', e.message);
  }
}

// ─── 이벤트 핸들러 ──────────────────────────────────────────────────────────

function onLoad(input) {
  const state = loadState();
  state.sessionId     = input.session_id || state.sessionId;
  state.lastSessionAt = new Date().toISOString();

  // 이전 세션의 waiting 프로젝트 정리 (done은 유지)
  state.projects = state.projects.filter(p => p.status !== 'waiting');

  // 현재 프로젝트 자동 감지 후 없으면 추가, 있으면 active로 전환
  const name = detectProject();
  const idx  = state.projects.findIndex(p => p.name === name);
  if (idx >= 0) {
    state.projects[idx].status = 'active';
  } else {
    state.projects.push({ name, status: 'active', progress: 0, desc: process.cwd() });
  }

  saveState(state);
  out({});
  postHookEvent('SessionStart', state.sessionId, { projects: state.projects });
}

function onInject(_input) {
  const state = loadState();

  // 현재 프로젝트 → working 상태로 전환
  const name = detectProject();
  state.projects = state.projects.map(p =>
    p.name === name ? { ...p, status: 'working' } : p
  );
  saveState(state);
  postHookEvent('BeforeAgent', state.sessionId, { projects: state.projects });

  const taskList = state.tasks.length
    ? state.tasks.map((t, i) => `  ${i + 1}. ${t}`).join('\n')
    : '  (없음)';
  const ctxList = state.context.length
    ? state.context.slice(-MAX_CONTEXT).map((c, i) => `  [${i + 1}] ${c.text ?? c}`).join('\n')
    : '  (없음)';

  const systemMessage = [
    '## 현재 세션 상태',
    `- 세션 시작: ${state.lastSessionAt || state.createdAt}`,
    '', '### 누적 작업', taskList,
    '', '### 최근 컨텍스트', ctxList,
  ].join('\n');

  out({ hookSpecificOutput: { additionalContext: systemMessage } });
}

function onSave(input) {
  const state = loadState();
  const raw = input.prompt_response ?? input.response ?? '';
  const response = (typeof raw === 'string' ? raw : JSON.stringify(raw)).trim();
  const prompt  = (typeof input.prompt === 'string' ? input.prompt : '').trim();

  let newTask = null;

  if (response) {
    const text = response.replace(/\s+/g, ' ').slice(0, 120);
    const time = new Date().toISOString();
    state.context.push({ prompt, text, full: response, time });
    if (state.context.length > MAX_CONTEXT)
      state.context = state.context.slice(-MAX_CONTEXT);

    if (/완료|done|finished/i.test(response)) {
      newTask = `[${time}] ${text.slice(0, 60)}`;
      state.tasks.push(newTask);
      log('task 기록:', newTask);
    }
  }

  // working → active 복귀
  const name = detectProject();
  state.projects = state.projects.map(p =>
    p.name === name && p.status === 'working' ? { ...p, status: 'active' } : p
  );

  state.updatedAt = new Date().toISOString();
  saveState(state);
  out({});
  postHookEvent('AfterAgent', state.sessionId, {
    newTask,
    context:  state.context,
    projects: state.projects,
  });
}

function onEnd(_input) {
  const state = loadState();
  state.endedAt = new Date().toISOString();
  state.projects = state.projects.map(p =>
    p.status === 'active' ? { ...p, status: 'waiting' } : p
  );
  saveState(state);
  out({});
  postHookEvent('SessionEnd', state.sessionId, { projects: state.projects });
}

// ─── 진입점 ─────────────────────────────────────────────────────────────────

const EVENT_MAP = { load: onLoad, inject: onInject, save: onSave, end: onEnd };

const event   = process.argv[2];
const handler = EVENT_MAP[event];
if (!handler) {
  log(`알 수 없는 이벤트: "${event}". 사용: ${Object.keys(EVENT_MAP).join(', ')}`);
  out({}); process.exit(0);
} else {
  readStdin().then(input => handler(input));
}
