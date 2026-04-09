#!/usr/bin/env node
/**
 * Gemini CLI 상태 WebSocket 서버
 *
 * 역할:
 *   - 훅(gemini-state-hook.js)으로부터 HTTP POST로 이벤트 수신
 *   - 연결된 모든 대시보드 브라우저에 WebSocket으로 브로드캐스트
 *
 * 실행:
 *   node server/ws-server.js [--port=4242]
 *
 * 엔드포인트:
 *   WS   ws://localhost:4242        ← 대시보드가 연결
 *   HTTP POST http://localhost:4242/hook  ← 훅이 이벤트 전송
 *   HTTP GET  http://localhost:4242/state ← 현재 상태 스냅샷
 */

const http = require('http');
const fs   = require('fs');
const path = require('path');
const os   = require('os');
const { WebSocketServer } = require('ws');

const PORT       = parseInt(process.argv.find(a => a.startsWith('--port='))?.split('=')[1] || '4242');
const STATE_FILE = process.env.GEMINI_HOOK_STATE
  ? path.resolve(process.env.GEMINI_HOOK_STATE)
  : path.join(os.homedir(), '.gemini', 'state.json');

// ─── 상태 저장소 ──────────────────────────────────────────────────────────────

const EMPTY_STATE = {
  sessionId: null,
  lastSessionAt: null,
  updatedAt: null,
  tasks: [],
  context: [],
  projects: [],
};

function loadStateFromDisk() {
  try {
    if (fs.existsSync(STATE_FILE)) {
      const s = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
      const merged = { ...EMPTY_STATE, ...s };
      // 구형 string 배열 → 객체 배열 마이그레이션
      if (Array.isArray(merged.context)) {
        merged.context = merged.context.map(c =>
          typeof c === 'string' ? { text: c, full: c, time: null } : c
        );
      }
      return merged;
    }
  } catch (e) {
    console.error('[state] 읽기 실패:', e.message);
  }
  return { ...EMPTY_STATE };
}

function saveStateToDisk() {
  try {
    fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
  } catch (e) {
    console.error('[state] 저장 실패:', e.message);
  }
}

let state = loadStateFromDisk();
console.log(`[state] 로드 완료: 프로젝트 ${state.projects.length}개, 컨텍스트 ${state.context.length}개`);

// ─── HTTP + WS 서버 ──────────────────────────────────────────────────────────

const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');

  if (req.method === 'OPTIONS') {
    res.writeHead(204); res.end(); return;
  }

  // 대시보드 HTML 서빙
  if (req.method === 'GET' && (req.url === '/' || req.url === '/dashboard')) {
    const html = path.resolve(__dirname, '../dashboard.html');
    fs.readFile(html, (err, data) => {
      if (err) { res.writeHead(404); res.end('dashboard.html not found'); return; }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(data);
    });
    return;
  }

  // 현재 상태 스냅샷 반환
  if (req.method === 'GET' && req.url === '/state') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(state));
    return;
  }

  // 훅으로부터 이벤트 수신
  if (req.method === 'POST' && req.url === '/hook') {
    let body = '';
    req.on('data', chunk => (body += chunk));
    req.on('end', () => {
      try {
        const event = JSON.parse(body);
        handleHookEvent(event);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      } catch (e) {
        res.writeHead(400); res.end(JSON.stringify({ error: e.message }));
      }
    });
    return;
  }

  res.writeHead(404); res.end();
});

const wss = new WebSocketServer({ server });
const clients = new Set();

wss.on('connection', (ws) => {
  clients.add(ws);
  console.log(`[ws] 클라이언트 연결 (총 ${clients.size}개)`);

  // 연결 즉시 현재 상태 전송
  ws.send(JSON.stringify({ type: 'snapshot', state }));

  ws.on('message', (data) => {
    try {
      const msg = JSON.parse(data);
      if (msg.type === 'clearCtx') {
        state.context = [];
        saveStateToDisk();
        broadcast({ type: 'snapshot', state });
      }
    } catch {}
  });

  ws.on('close', () => {
    clients.delete(ws);
    console.log(`[ws] 클라이언트 해제 (총 ${clients.size}개)`);
  });
});

function broadcast(msg) {
  const payload = JSON.stringify(msg);
  for (const ws of clients) {
    if (ws.readyState === 1) ws.send(payload);
  }
}

// ─── 훅 이벤트 처리 ──────────────────────────────────────────────────────────

function handleHookEvent(event) {
  const { hookEvent, sessionId, data } = event;
  const prev = JSON.parse(JSON.stringify(state));

  if (sessionId) state.sessionId = sessionId;
  state.updatedAt = new Date().toISOString();

  let changes = [];

  switch (hookEvent) {
    case 'SessionStart':
      state.lastSessionAt = state.updatedAt;
      if (data?.projects) state.projects = data.projects;
      changes.push({ type: 'session', msg: '새 세션 시작됨' });
      break;

    case 'BeforeAgent':
      if (data?.projects) {
        data.projects.forEach(np => {
          const op = prev.projects.find(p => p.name === np.name);
          if (op?.status !== np.status)
            changes.push({ type: 'status', msg: `${np.name} 상태: ${op?.status} → ${np.status}` });
        });
        state.projects = data.projects;
      }
      break;

    case 'AfterAgent':
      if (data?.newTask) {
        state.tasks.push(data.newTask);
        changes.push({ type: 'task', msg: `작업 완료: ${data.newTask.replace(/^\[.*?\]\s*/, '')}` });
      }
      if (data?.context) {
        state.context = data.context;
        changes.push({ type: 'ctx', msg: '컨텍스트 업데이트됨' });
      }
      if (data?.projects) {
        data.projects.forEach(np => {
          const op = prev.projects.find(p => p.name === np.name);
          if (op?.progress !== np.progress)
            changes.push({ type: 'progress', msg: `${np.name}: ${op?.progress ?? 0}% → ${np.progress}%` });
          if (op?.status !== np.status)
            changes.push({ type: 'status', msg: `${np.name} 상태: ${op?.status} → ${np.status}` });
        });
        state.projects = data.projects;
      }
      break;

    case 'SessionEnd':
      if (data?.projects) state.projects = data.projects;
      changes.push({ type: 'session', msg: '세션 종료됨' });
      break;

    case 'ProjectUpdate':
      if (data?.projects) {
        data.projects.forEach(np => {
          const idx = state.projects.findIndex(p => p.name === np.name);
          if (idx >= 0) {
            const op = state.projects[idx];
            if (op.progress !== np.progress)
              changes.push({ type: 'progress', msg: `${np.name}: ${op.progress}% → ${np.progress}%` });
            if (op.status !== np.status)
              changes.push({ type: 'status', msg: `${np.name} 상태: ${op.status} → ${np.status}` });
            state.projects[idx] = { ...op, ...np };
          } else {
            state.projects.push(np);
            changes.push({ type: 'project', msg: `새 프로젝트: ${np.name}` });
          }
        });
      }
      break;
  }

  console.log(`[hook] ${hookEvent} → 변경 ${changes.length}건`);
  if (changes.length > 0) {
    broadcast({ type: 'update', state, changes, hookEvent });
  }
}

// ─── 시작 ────────────────────────────────────────────────────────────────────

server.listen(PORT, () => {
  console.log(`\nGemini CLI WebSocket 서버 시작`);
  console.log(`  WS  : ws://localhost:${PORT}`);
  console.log(`  POST: http://localhost:${PORT}/hook`);
  console.log(`  GET : http://localhost:${PORT}/state\n`);
});
