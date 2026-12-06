// Drives a test build of the app over the Chrome DevTools Protocol (WebView2 exposes it on a port), with the fake
// backend in place: real mouse clicks and key presses, page errors collected, screenshots, frame-accurate recording.
// Build the test app first: powershell -ExecutionPolicy Bypass -File scripts\build-test.ps1
// (its own identifier, so it never touches the installed app's settings and doesn't hand off to a running copy).
import { spawn, execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const REPO = join(here, '..', '..');
export const TEST_EXE = process.env.WOW_TEST_EXE ?? join(REPO, 'src-tauri', 'target-uitest', 'release', 'wow-claude-terminal.exe');
const FAKE = readFileSync(join(here, 'fake-backend.js'), 'utf8');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// browserArgs: more WebView2 switches (e.g. --lang=fi for a computer in another language); env: changes to its environment.
export async function launch({ exe = TEST_EXE, port = 9340, fake = true, browserArgs = '', env: extra = {} } = {}) {
  // A copy already running would take the launch over (one window per app): close it first.
  try { execFileSync('powershell', ['-NoProfile', '-Command', `Get-Process wow-claude-terminal -ErrorAction SilentlyContinue | Where-Object Path -eq '${exe}' | Stop-Process -Force`]); } catch { /* none */ }
  const env = { ...process.env, ...extra, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} ${browserArgs}`.trim() };
  delete env.NO_COLOR;
  const proc = spawn(exe, [], { env, detached: false, stdio: 'ignore' });
  let target;
  for (let i = 0; i < 60 && !target; i++) {
    await sleep(500);
    try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page'); } catch { /* not up yet */ }
  }
  if (!target) { proc.kill(); throw new Error(`no DevTools port ${port}: is ${exe} built (scripts\\build-test.ps1)?`); }
  const app = await connect(target.webSocketDebuggerUrl);
  app.proc = proc;
  app.close = async () => { app.ws.close(); proc.kill(); await sleep(300); };
  await app.call('Page.enable');
  await app.call('Runtime.enable');
  if (fake) {
    await app.call('Page.addScriptToEvaluateOnNewDocument', { source: FAKE });
    await app.eval('localStorage.clear()');
    await app.reload();
  }
  return app;
}

async function connect(url) {
  const ws = new WebSocket(url);
  await new Promise((r, j) => { ws.addEventListener('open', r); ws.addEventListener('error', j); });
  let id = 0;
  const pending = new Map();
  const listeners = new Set();
  const app = { ws, errors: [] };
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails;
      app.errors.push(`${d.exception?.description ?? d.text}`.split('\n')[0]);
    }
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      app.errors.push(`console.error: ${m.params.args.map((a) => a.value ?? a.description).join(' ')}`.slice(0, 300));
    }
    for (const f of listeners) f(m);
  });
  app.call = (method, params = {}) => new Promise((r, j) => {
    const i = ++id;
    pending.set(i, (m) => (m.error ? j(new Error(`${method}: ${m.error.message}`)) : r(m.result)));
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  app.on = (f) => { listeners.add(f); return () => listeners.delete(f); };
  // eval: an expression in the page, its value back. run: an async function body (with return/await) in the page.
  app.eval = async (expression) => {
    const r = await app.call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(`in page: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
    return r.result.value;
  };
  app.run = (body) => app.eval(`(async () => { ${body} })()`);
  app.reload = async () => {
    await app.call('Page.reload', { ignoreCache: true });
    for (let i = 0; i < 40; i++) { await sleep(250); if (await app.eval('!!document.querySelector("#projects .project")').catch(() => false)) break; }
    await sleep(300);
  };
  // Where an element is (a JS expression giving it), scrolled into view.
  app.at = (expr) => app.eval(`(() => { const n = ${expr}; if (!n) return null; n.scrollIntoView({ block: 'nearest' }); const r = n.getBoundingClientRect(); return [r.x + Math.min(r.width / 2, 60), r.y + r.height / 2]; })()`);
  app.mouse = async (x, y, button = 'left', clicks = 1) => {
    await app.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await app.call('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, buttons: button === 'left' ? 1 : 2, clickCount: clicks });
    await app.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, buttons: 0, clickCount: clicks });
  };
  app.click = async (expr, button = 'left') => {
    const p = await app.at(expr);
    if (!p) throw new Error(`nothing to click: ${expr}`);
    await app.mouse(p[0], p[1], button);
  };
  app.hover = async (expr) => { const p = await app.at(expr); await app.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p[0], y: p[1] }); };
  const KEYS = { Enter: 13, Escape: 27, Tab: 9, Backspace: 8, ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39, F5: 116 };
  // A key press: 'Enter', 'Ctrl+F', 'Shift+Enter', 'Ctrl+,'.
  app.key = async (combo) => {
    const parts = combo.split('+');
    const key = parts.pop() || '+';
    const modifiers = (parts.includes('Alt') ? 1 : 0) | (parts.includes('Ctrl') ? 2 : 0) | (parts.includes('Shift') ? 8 : 0);
    const vk = KEYS[key] ?? (key === ',' ? 188 : key.toUpperCase().charCodeAt(0));
    const code = KEYS[key] ? key : key === ',' ? 'Comma' : `Key${key.toUpperCase()}`;
    const base = { key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers };
    await app.call('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
    if (key.length === 1 && !(modifiers & 2)) await app.call('Input.dispatchKeyEvent', { type: 'char', ...base, text: key });
    await app.call('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  };
  // Typing, letter by letter so the page sees each one (slash suggestions follow keystrokes).
  app.type = async (text, delay = 35) => { for (const ch of text) { await app.call('Input.insertText', { text: ch }); await sleep(delay); } };
  app.shot = async (file, clip) => {
    const r = await app.call('Page.captureScreenshot', { format: 'png', ...(clip ? { clip: { ...clip, scale: 1 } } : {}) });
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, Buffer.from(r.data, 'base64'));
  };
  // Records what the page paints while `act` runs: frames with their times, for ffmpeg (see record-media.mjs).
  app.record = async (dir, act) => {
    mkdirSync(dir, { recursive: true });
    const frames = [];
    const off = app.on((m) => {
      if (m.method !== 'Page.screencastFrame') return;
      frames.push({ t: m.params.metadata.timestamp, data: m.params.data });
      ws.send(JSON.stringify({ id: ++id, method: 'Page.screencastFrameAck', params: { sessionId: m.params.sessionId } }));
    });
    await app.call('Page.startScreencast', { format: 'jpeg', quality: 90, everyNthFrame: 1 });
    await sleep(400);
    await act();
    await sleep(600);
    await app.call('Page.stopScreencast');
    off();
    let list = 'ffconcat version 1.0\n';
    frames.forEach((f, i) => {
      const name = `f${String(i).padStart(5, '0')}.jpg`;
      writeFileSync(join(dir, name), Buffer.from(f.data, 'base64'));
      list += `file ${name}\nduration ${Math.max(0.001, (frames[i + 1]?.t ?? f.t + 0.4) - f.t).toFixed(4)}\n`;
    });
    if (frames.length) list += `file f${String(frames.length - 1).padStart(5, '0')}.jpg\n`;
    writeFileSync(join(dir, 'list.ffconcat'), list);
    return { frames: frames.length, t0: frames[0]?.t ?? 0 };
  };
  return app;
}
