// Records the README's GIFs, videos and screenshots from a test build of the app on the fake backend's demo chats
// (never anyone's real ones), with a drawn pointer and a caption for each step. Needs ffmpeg on PATH.
//   powershell -ExecutionPolicy Bypass -File scripts\build-test.ps1
//   node tests\record-media.mjs [clip]          → docs\media\
// No sound: the WoW sounds are Blizzard's and stay on the user's computer.
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { launch, sleep, REPO } from './harness/harness.mjs';

const OUT = join(REPO, 'docs', 'media');
const TMP = join(REPO, 'tests', 'out', 'frames');
mkdirSync(OUT, { recursive: true });
const only = process.argv[2];

// A pointer and a caption bar drawn into the page (a screencast has no mouse), moved by our own mouse events.
const OVERLAY = `(() => {
  if (document.getElementById('rec-pointer')) return;
  const p = document.createElement('div');
  p.id = 'rec-pointer';
  p.innerHTML = '<svg width="22" height="30" viewBox="0 0 22 30"><path d="M1 1 L1 24 L7 18 L11 28 L15 26 L11 16 L19 16 Z" fill="#fff" stroke="#000" stroke-width="1.6" stroke-linejoin="round"/></svg>';
  p.style.cssText = 'position:fixed;left:-40px;top:-40px;z-index:2147483647;pointer-events:none;filter:drop-shadow(0 2px 3px rgb(0 0 0/.6));transition:none';
  const ring = document.createElement('div');
  ring.style.cssText = 'position:fixed;z-index:2147483646;pointer-events:none;width:34px;height:34px;margin:-17px 0 0 -17px;border-radius:50%;border:3px solid rgb(255 209 0/.9);opacity:0';
  const cap = document.createElement('div');
  cap.id = 'rec-caption';
  cap.style.cssText = 'position:fixed;left:50%;bottom:18px;transform:translateX(-50%);z-index:2147483647;pointer-events:none;max-width:80%;padding:9px 18px;border-radius:10px;background:rgb(10 10 12/.86);color:#fff;font:600 17px "Segoe UI",sans-serif;box-shadow:0 6px 24px rgb(0 0 0/.5);opacity:0;transition:opacity .25s';
  document.body.append(ring, p, cap);
  addEventListener('mousemove', (e) => { p.style.left = e.clientX + 'px'; p.style.top = e.clientY + 'px'; }, true);
  addEventListener('mousedown', (e) => {
    ring.style.left = e.clientX + 'px'; ring.style.top = e.clientY + 'px';
    ring.animate([{ opacity: 1, transform: 'scale(.4)' }, { opacity: 0, transform: 'scale(1.3)' }], { duration: 450, easing: 'ease-out' });
  }, true);
  window.__caption = (text) => { cap.textContent = text; cap.style.opacity = text ? 1 : 0; };
})()`;

let app;
let pos = [700, 450];
// Glide the pointer to an element (a JS expression) like a hand would, then optionally click it.
async function glide(expr, { click = false, button = 'left', dx = 0 } = {}) {
  const to = await app.at(expr);
  if (!to) throw new Error(`not on screen: ${expr}`);
  const [x0, y0] = pos;
  const [x1, y1] = [to[0] + dx, to[1]];
  const steps = Math.max(8, Math.round(Math.hypot(x1 - x0, y1 - y0) / 28));
  for (let i = 1; i <= steps; i++) {
    const k = i / steps;
    const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
    await app.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x0 + (x1 - x0) * e, y: y0 + (y1 - y0) * e });
    await sleep(16);
  }
  pos = [x1, y1];
  if (click) { await sleep(120); await app.mouse(x1, y1, button); }
}
const say = (text) => app.eval(`window.__caption(${JSON.stringify(text)})`);
const chat = (name) => `[...document.querySelectorAll('#projects .chat')].find((c) => c.textContent.includes(${JSON.stringify(name)}))`;
const project = (name) => `[...document.querySelectorAll('#projects .project-name')].find((n) => n.textContent === ${JSON.stringify(name)})`;

// A fresh start: demo chats, the given look, list read every 2 s (so changes show quickly on camera).
async function fresh(look) {
  await app.eval(`localStorage.clear(); localStorage.setItem('skin', '"${look}"'); localStorage.setItem('settings', '{"poll":2}'); localStorage.setItem('sidebarWidth', '340')`);
  await app.reload();
  await app.eval(OVERLAY);
  await app.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pos[0], y: pos[1] });
}

function encode(name, dir, { width = 960, fps = 15 } = {}) {
  const list = join(dir, 'list.ffconcat');
  const gif = join(OUT, `${name}.gif`);
  const mp4 = join(OUT, `${name}.mp4`);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-vf',
    `fps=${fps},scale=${width}:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=200:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle`, gif]);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-vf', 'fps=30,scale=1280:-2:flags=lanczos,format=yuv420p',
    '-c:v', 'libx264', '-crf', '23', '-preset', 'slow', '-movflags', '+faststart', mp4]);
}

const LOOK = { tour: 'wow', folding: 'wow', slash: 'default', sendnow: 'wow', marks: 'wow', search: 'default', settings: 'wow', views: 'wow' };
const CLIPS = {
  // The whole idea in one go: chats by project, a chat opened, a question answered with a click.
  async tour() {
    await say('Every Claude Code background chat, grouped by project');
    await sleep(2200);
    await glide(chat('Inventory drag'), { click: true });
    await say('Open one: the conversation, live: tool calls, diffs, results');
    await sleep(1500);
    await app.eval(`document.querySelector('.view:not([hidden]) .chat-scroll').scrollBy({ top: -420, behavior: 'smooth' })`);
    await sleep(1400);
    await app.eval(`document.querySelector('.view:not([hidden]) .chat-scroll').scrollBy({ top: 2000, behavior: 'smooth' })`);
    await sleep(1200);
    await say('Claude asks something? Answer with a click');
    await glide(`document.querySelector('.view:not([hidden]) .ask-options button')`);
    await sleep(700);
    await app.mouse(pos[0], pos[1]);
    await sleep(800);
    await say('…and it carries on: the pickaxe means it\'s working');
    await sleep(4200);
    await say('');
  },
  // Projects fold like a heavy sheet; right-click a project for its color and icon.
  async folding() {
    await say('Fold a project: it rolls up like a heavy sheet');
    await glide(project('EmberForge'), { click: true });
    await sleep(1300);
    await glide(project('GoldLedger'), { click: true });
    await sleep(1300);
    await say('Folded, it still shows its chats\' marks');
    await sleep(1600);
    await glide(project('EmberForge'), { click: true });
    await sleep(1500);
    await say('Right-click a project: its color and an icon');
    await glide(project('MoonwellShaders'), { click: true, button: 'right' });
    await sleep(900);
    await glide(`document.querySelector('.menu .menu-icon[title="Elements: drop"]')`);
    await sleep(500);
    await glide(`document.querySelector('.menu .menu-icon[title="Lore: gem"]')`, { click: true });
    await sleep(1200);
    await glide(project('GoldLedger'), { click: true, button: 'right' });
    await sleep(700);
    await glide(`document.querySelector('.menu .menu-icon[title="Lore: crown"]')`, { click: true });
    await sleep(1500);
    await say('');
  },
  // "/" lists Claude's own commands; Tab completes.
  async slash() {
    await glide(chat('Save files'), { click: true });
    await sleep(1400);
    await glide(`document.querySelector('.view:not([hidden]) .composer-input')`, { click: true });
    await say('Type / for Claude\'s commands, as in its own terminal');
    await app.type('/co', 180);
    await sleep(1500);
    await app.type('l', 180);
    await sleep(1200);
    await say('Tab completes; this one recolors the chat');
    await app.key('Tab');
    await sleep(500);
    await app.type('purple', 90);
    await sleep(600);
    await app.key('Enter');
    await sleep(2600);
    await say('');
    await sleep(600);
  },
  // While Claude works: Send queues, Send now (Shift+Enter) steers it.
  async sendnow() {
    await glide(chat('Spell cooldown'), { click: true });
    await sleep(1400);
    await say('While Claude works, Send queues your message: it shows grey until Claude takes it');
    await glide(`document.querySelector('.view:not([hidden]) .composer-input')`, { click: true });
    await app.type('Also keep the cooldowns across logouts', 45);
    await sleep(400);
    await app.key('Enter');
    await sleep(2200);
    await say('Send now (or Shift+Enter) sends it at once: Claude stops and carries on from it');
    await glide(`document.querySelector('.view:not([hidden]) .send-now')`);
    await sleep(700);
    await app.mouse(pos[0], pos[1]);
    await sleep(4800);
    await say('');
  },
  // One click: by project, or by state; each chat keeps its project's color.
  async views() {
    await say('One click: chats by project, or by state');
    await sleep(1200);
    await glide(`document.getElementById('view-state')`, { click: true });
    await sleep(1800);
    await say("By state, each chat keeps its project's color and tag");
    await glide(chat('Rounding'));
    await sleep(900);
    await glide(chat('Water caustics'));
    await sleep(1200);
    await glide(`document.querySelector('.state-active .project-name')`, { click: true });
    await sleep(1500);
    await glide(`document.querySelector('.state-active .project-name')`, { click: true });
    await sleep(1300);
    await glide(`document.getElementById('view-project')`, { click: true });
    await sleep(1600);
    await say('');
  },
  // The marks: ! needs you, pickaxe working, ? finished and not read yet.
  async marks() {
    await say('!  needs you      ⛏  working      ?  finished, not read yet');
    await glide(chat('Inventory drag'));
    await sleep(1300);
    await glide(chat('Spell cooldown'));
    await sleep(1300);
    await app.eval(`window.__fake.finish('29768855', 'Spam is down from 200 a day to 3: a hidden honeypot field and a 3-second minimum.')`);
    await glide(chat('Contact form'));
    await sleep(2600);
    if (!(await app.eval(`!!document.querySelector('.chat[data-id="29768855"] .need.unread')`))) throw new Error('marks: no ? on the finished chat');
    await say('Folded projects show them too');
    await glide(project('Stormwind-Site'), { click: true });
    await sleep(1800);
    await say('Open the chat: the ? goes');
    await glide(project('Stormwind-Site'), { click: true });
    await sleep(1200);
    await glide(chat('Contact form'), { click: true });
    await sleep(2400);
    await say('');
  },
  async search() {
    await say('Ctrl+F: filter by name, project, folder or status');
    await app.key('Ctrl+F');
    await sleep(500);
    await app.type('needs input', 90);
    await sleep(1600);
    await app.key('Ctrl+A');
    await app.type('ledger', 120);
    await sleep(1600);
    await say('Enter opens the first one, Esc clears');
    await app.key('Enter');
    await sleep(1800);
    await say('');
  },
  async settings() {
    await say('Settings (⚙ or Ctrl+,): look, zoom, animations, sounds, keys');
    await glide(`document.getElementById('settings-open')`, { click: true });
    await sleep(1600);
    await glide(`document.querySelector('dialog.settings [aria-label="Look: Default"]')`, { click: true });
    await sleep(1300);
    await glide(`document.querySelector('dialog.settings [aria-label="Zoom: 110%"]')`, { click: true });
    await sleep(1200);
    await glide(`document.querySelector('dialog.settings [aria-label="Zoom: 100%"]')`, { click: true });
    await sleep(800);
    await app.eval(`document.querySelector('dialog.settings .set-body').scrollBy({ top: 600, behavior: 'smooth' })`);
    await sleep(1500);
    await glide(`document.querySelector('dialog.settings [aria-label="Look: ⚔ WoW"]')`, { click: true }).catch(async () => {
      await app.eval(`document.querySelector('dialog.settings .set-body').scrollTo({ top: 0, behavior: 'smooth' })`);
      await sleep(700);
      await glide(`document.querySelector('dialog.settings [aria-label="Look: ⚔ WoW"]')`, { click: true });
    });
    await sleep(1500);
    await say('');
  },
};

app = await launch();
try {
  for (const [name, clip] of Object.entries(CLIPS)) {
    if (only && name !== only) continue;
    const dir = join(TMP, name);
    rmSync(dir, { recursive: true, force: true });
    pos = [700, 450];
    await fresh(LOOK[name]);
    const { frames } = await app.record(dir, clip);
    encode(name, dir);
    console.log(`${name}: ${frames} frames`);
  }
  if (!only || only === 'shots') {
    for (const look of ['wow', 'default']) {
      await fresh(look);
      await app.click(chat('Inventory drag'));
      await sleep(1800);
      await app.eval(`document.getElementById('rec-pointer').style.display = 'none'`);
      await app.shot(join(OUT, `${look}.png`));
    }
    console.log('shots: wow.png, default.png');
  }
} finally {
  await app.close();
}
