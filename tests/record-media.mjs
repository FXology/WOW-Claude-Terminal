// Records the README's GIFs, videos and screenshots from a test build of the app on the fake backend's demo chats
// (never anyone's real ones), with a drawn pointer and a caption for each step. Needs ffmpeg on PATH.
//   powershell -ExecutionPolicy Bypass -File scripts\build-test.ps1
//   node tests\record-media.mjs [clip]          → docs\media\
// The clips have no sound. The tutorial (node tests\record-media.mjs tutorial, only when named) is a 1600×900 video
// with the WoW sounds the app plays along the way, taken from the folder WOW_SOUNDS names (an installed copy's sounds
// folder): Blizzard's, so they're never in the repository, only in the video, under the Blizzard Video Policy.
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { launch, sleep, REPO, TEST_EXE } from './harness/harness.mjs';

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
  const tag = document.createElement('div');
  tag.style.cssText = 'position:fixed;right:22px;top:64px;z-index:2147483647;pointer-events:none;padding:6px 14px;border-radius:8px;background:rgb(10 10 12/.82);color:#ffd100;font:700 14px "Segoe UI",sans-serif;letter-spacing:.06em;text-transform:uppercase;opacity:0;transition:opacity .3s';
  const card = document.createElement('div');
  card.style.cssText = 'position:fixed;inset:0;z-index:2147483645;pointer-events:none;display:grid;place-content:center;gap:14px;text-align:center;background:radial-gradient(circle at 50% 45%,rgb(40 24 10/.94),rgb(6 4 2/.97));opacity:0;transition:opacity .6s';
  card.innerHTML = '<div style="font:700 64px Cinzel,Georgia,serif;color:#ffd100;text-shadow:0 2px 6px #000,0 0 24px rgb(255 190 60/.35)"></div><div style="font:500 24px &quot;Segoe UI&quot;,sans-serif;color:#f3e7c4"></div>';
  document.body.append(tag, card);
  window.__chapter = (text) => { tag.textContent = text; tag.style.opacity = text ? 1 : 0; };
  window.__title = (title, sub = '') => { card.children[0].textContent = title; card.children[1].textContent = sub; card.style.opacity = title ? 1 : 0; };
  window.__sounds = [];
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () {
    const file = decodeURIComponent(this.src).split(/[\\\\/]/).pop();
    if (!/\\.wav$/i.test(file)) return play.call(this);
    window.__sounds.push({ file, t: Date.now() / 1000, volume: this.volume });
    return Promise.resolve();
  };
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
const chapter = (text) => app.eval(`window.__chapter(${JSON.stringify(text)})`);
const title = (text, sub) => app.eval(`window.__title(${JSON.stringify(text)}, ${JSON.stringify(sub ?? '')})`);
const view = (sel) => `document.querySelector('.view:not([hidden]) ${sel}')`;
const scrollChat = (top) => app.eval(`${view('.chat-scroll')}.scrollBy({ top: ${top}, behavior: 'smooth' })`);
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

// The tutorial: the clips' frames with the sounds the page logged, mixed in where they played; and a GIF of it.
function encodeTutorial(dir, t0, sounds, soundDir) {
  const mp4 = join(OUT, 'tutorial.mp4');
  const args = ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', join(dir, 'list.ffconcat')];
  const played = sounds.filter((x) => x.t >= t0 && existsSync(join(soundDir, x.file)));
  for (const x of played) args.push('-i', join(soundDir, x.file));
  let graph = '[0:v]fps=30,scale=1600:900:flags=lanczos,format=yuv420p[v]';
  if (played.length) {
    graph += ';' + played.map((x, i) => { const ms = Math.round((x.t - t0) * 1000); return `[${i + 1}:a]adelay=${ms}|${ms},volume=${x.volume.toFixed(2)}[s${i}]`; }).join(';');
    graph += ';' + played.map((_, i) => `[s${i}]`).join('') + `amix=inputs=${played.length}:normalize=0:dropout_transition=0,apad[a]`;
  }
  execFileSync('ffmpeg', [...args, '-filter_complex', graph, '-map', '[v]', ...(played.length ? ['-map', '[a]', '-c:a', 'aac', '-b:a', '160k', '-shortest'] : []),
    '-c:v', 'libx264', '-crf', '22', '-preset', 'slow', '-movflags', '+faststart', mp4]);
  // The sounds play at the app's volume, quiet for a video: its loudest moment brought to -1 dB (the picture copied).
  if (played.length) {
    const { stderr } = spawnSync('ffmpeg', ['-i', mp4, '-af', 'volumedetect', '-vn', '-f', 'null', '-'], { encoding: 'utf8' });
    const peak = Number(/max_volume: (-?[\d.]+) dB/.exec(stderr)?.[1] ?? 0);
    if (peak < -2) {
      const louder = join(dir, 'louder.mp4');
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', mp4, '-c:v', 'copy', '-af', `volume=${(-1 - peak).toFixed(1)}dB`, '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', louder]);
      cpSync(louder, mp4);
    }
  }
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', mp4, '-vf',
    'fps=6,scale=720:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle', join(OUT, 'tutorial.gif')]);
  return played.length;
}

const LOOK = { tutorial: 'wow', folding: 'wow', slash: 'default', sendnow: 'wow', marks: 'wow', search: 'default', settings: 'wow', views: 'wow' };
const CLIPS = {
  // A guided tour of everything, chapter by chapter, with the game sounds: the README's video.
  async tutorial() {
    await title('Fantasy Terminal for Claude Code', 'Your Claude Code chats, by project, as real chats. A quick tour.');
    await sleep(3600);
    await title('');
    await sleep(700);

    await chapter('1 · Your chats');
    await say('Every Claude Code background chat, grouped by project');
    await glide(project('DruidNotes'));
    await sleep(600);
    await glide(project('GoldLedger'));
    await sleep(900);
    await say('Fold a project: it rolls up like a heavy sheet; its marks stay on the header');
    await glide(project('EmberForge'), { click: true });
    await sleep(1600);
    await glide(project('EmberForge'), { click: true });
    await sleep(1600);
    await say('Right-click a project: its color and an icon');
    await glide(project('MoonwellShaders'), { click: true, button: 'right' });
    await sleep(1000);
    await glide(`document.querySelector('.menu .menu-icon[title="Lore: gem"]')`, { click: true });
    await sleep(1400);
    await say('Drag chats and projects to reorder them; the app remembers');
    await sleep(2400);

    await chapter('2 · Read and answer');
    await say('Open a chat: the conversation, live, as a chat');
    await glide(chat('Inventory drag'), { click: true });
    await sleep(1800);
    await scrollChat(-460);
    await sleep(1600);
    await say('Tool calls fold to one line; diffs, images and links are all there');
    await scrollChat(2400);
    await sleep(2200);
    await say('Claude asks something? Answer with a click');
    await glide(view('.ask-options button'));
    await sleep(900);
    await app.mouse(pos[0], pos[1]);
    await sleep(1200);
    await say('…and it carries on: the pickaxe means it\'s working');
    await glide(chat('Inventory drag'));
    await sleep(2600);

    await chapter('3 · Claude\'s status');
    await glide(chat('Spell cooldown'), { click: true });
    await sleep(1800);
    await say('While Claude works, its working line sits at the end of the chat: time, tokens, thinking');
    await glide(view('.working-line .wl-verb'));
    await sleep(2600);
    await say('Mods\' rows become bands on the message box, and their buttons work');
    await glide(view('.st-dial .st-step:last-child'), { click: true });
    await sleep(1400);
    await glide(view('.st-ponytail .st-btn'));
    await sleep(1200);
    await say('The permission mode: click it to switch, like Shift+Tab');
    for (let i = 0; i < 4; i++) {
      await glide(view('.mode-btn'), { click: true });
      await sleep(1300);
    }
    await say('Hide extras when you want it quiet');
    await glide(view('.extras-toggle'), { click: true });
    await sleep(1800);
    await glide(view('.extras-toggle'), { click: true });
    await sleep(1400);

    await chapter('4 · Talk to Claude');
    await say('While Claude works, Send queues your message: grey until Claude takes it');
    await glide(view('.composer-input'), { click: true });
    await app.type('Also keep the cooldowns across logouts', 40);
    await sleep(400);
    await app.key('Enter');
    await sleep(2400);
    await say('Send now (Shift+Enter) interrupts: Claude carries on from your message');
    await glide(view('.send-now'));
    await sleep(700);
    await app.mouse(pos[0], pos[1]);
    await sleep(4200);

    await chapter('5 · What changed');
    await say('Changes: what Claude changed since the last commit, file by file');
    await glide(`document.getElementById('mode-changes')`, { click: true });
    await sleep(2600);
    await say('Click a line to point Claude at it');
    await glide(`[...document.querySelectorAll('.view:not([hidden]) .changed .diff > .add')].find((d) => d.textContent.includes('c.start(FROST_NOVA'))`);
    await sleep(900);
    await app.mouse(pos[0], pos[1]);
    await sleep(800);
    await app.type('also cover a hearthstone', 45);
    await sleep(1800);
    await app.eval(`${view('.composer-input')}.value = ''`);

    await chapter('6 · Slash commands');
    await glide(chat('Save files'), { click: true });
    await sleep(1600);
    await glide(view('.composer-input'), { click: true });
    await say('Type / for Claude\'s own commands; Tab completes');
    await app.type('/col', 170);
    await sleep(1500);
    await app.key('Tab');
    await sleep(500);
    await app.type('purple', 90);
    await sleep(500);
    await app.key('Enter');
    await sleep(2400);

    await chapter('7 · What needs you');
    await say('!  needs you      ⛏  working      ?  finished, not read yet');
    await glide(chat('Rounding'));
    await sleep(1300);
    await glide(chat('Contact form'));
    await app.eval(`window.__fake.finish('29768855', 'Spam is down from 200 a day to 3: a hidden honeypot field and a 3-second minimum.')`);
    await sleep(2800);
    await say('In the background, a Windows notification tells you; a click opens the chat');
    await sleep(2800);

    await chapter('8 · Find and sort');
    await say('Ctrl+F filters by name, project, folder or status');
    await app.key('Ctrl+F');
    await sleep(400);
    await app.type('needs input', 80);
    await sleep(1800);
    await app.key('Escape');
    await sleep(600);
    await say('One click: by project, or by state');
    await glide(`document.getElementById('view-state')`, { click: true });
    await sleep(2600);
    await glide(`document.getElementById('view-project')`, { click: true });
    await sleep(1400);

    await chapter('9 · Limits and names');
    await say("Your plan's limits, as Fantasy Widget shows them: when each resets, or fills first at this pace");
    await glide(`document.querySelector('#usage .usage-row')`);
    await sleep(2800);
    await say('Right-click a chat to rename it: type, Enter');
    await glide(chat('Shader cache'), { click: true, button: 'right' });
    await sleep(900);
    await glide(`[...document.querySelectorAll('.menu button')].find((b) => b.textContent === 'Rename…')`, { click: true });
    await sleep(600);
    await app.type('Shader cache, warm on load', 60);
    await sleep(500);
    await app.key('Enter');
    await sleep(2200);

    await chapter('10 · Make it yours');
    await say('Settings (⚙ or Ctrl+,): the look, zoom, sounds, keys, notifications');
    await glide(`document.getElementById('settings-open')`, { click: true });
    await sleep(1600);
    await glide(`document.querySelector('dialog.settings [aria-label="Look: Default"]')`, { click: true });
    await sleep(2200);
    await glide(`document.querySelector('dialog.settings [aria-label="Look: ⚔ Fantasy"]')`, { click: true });
    await sleep(1800);
    await app.key('Escape');
    await sleep(800);
    await chapter('');
    await say('');
    await title('Fantasy Terminal for Claude Code', 'Free and open source · github.com/FXology/fantasy-terminal-for-claude-code');
    await sleep(4200);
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
    await glide(`document.querySelector('dialog.settings [aria-label="Look: ⚔ Fantasy"]')`, { click: true }).catch(async () => {
      await app.eval(`document.querySelector('dialog.settings .set-body').scrollTo({ top: 0, behavior: 'smooth' })`);
      await sleep(700);
      await glide(`document.querySelector('dialog.settings [aria-label="Look: ⚔ Fantasy"]')`, { click: true });
    });
    await sleep(1500);
    await say('');
  },
};

// The tutorial's sounds: the test build plays what's in its own sounds folder; a copy for the recording, then gone.
const soundDir = join(TEST_EXE, '..', 'sounds');
// The app makes an empty folder by itself, so it's borrowed whenever it has no .wav in it.
const borrowSounds = only === 'tutorial' && process.env.WOW_SOUNDS && !(existsSync(soundDir) && readdirSync(soundDir).some((n) => n.toLowerCase().endsWith('.wav')));
if (borrowSounds) cpSync(process.env.WOW_SOUNDS, soundDir, { recursive: true });
app = await launch();
try {
  for (const [name, clip] of Object.entries(CLIPS)) {
    if (only ? name !== only : name === 'tutorial') continue;
    const dir = join(TMP, name);
    rmSync(dir, { recursive: true, force: true });
    pos = [700, 450];
    if (name === 'tutorial') await app.call('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
    await fresh(LOOK[name]);
    const { frames, t0 } = await app.record(dir, clip);
    if (name === 'tutorial') {
      const mixed = encodeTutorial(dir, t0, await app.eval('window.__sounds'), soundDir);
      console.log(`tutorial: ${frames} frames, ${mixed} sounds${existsSync(soundDir) && readdirSync(soundDir).length ? '' : ' (no sounds folder: set WOW_SOUNDS)'}`);
      continue;
    }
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
    // Claude's status: a working chat, from its working line to the message box (ponytail's metrics open in the default look).
    await app.call('Emulation.setDeviceMetricsOverride', { width: 1060, height: 600, deviceScaleFactor: 0, mobile: false });
    for (const look of ['wow', 'default']) {
      await fresh(look);
      await app.click(chat('Spell cooldown'));
      await sleep(2500);
      if (look === 'default') {
        await app.click(`[...document.querySelectorAll('.view:not([hidden]) .claude-status button')].find((b) => b.textContent === 'Details')`);
        await sleep(1200);
      }
      await app.eval(`document.getElementById('rec-pointer').style.display = 'none'`);
      const area = await app.eval(`(() => { const v = document.querySelector('.view:not([hidden])').getBoundingClientRect(); const top = document.querySelector('.view:not([hidden]) .working-line').getBoundingClientRect().top; return { x: v.x, y: top - 110, width: v.width, height: v.bottom - top + 110 }; })()`);
      await app.shot(join(OUT, `status-${look}.png`), area);
    }
    // The Changes tab.
    await app.call('Emulation.setDeviceMetricsOverride', { width: 1180, height: 640, deviceScaleFactor: 0, mobile: false });
    for (const look of ['wow', 'default']) {
      await fresh(look);
      await app.click(chat('Spell cooldown'));
      await sleep(1500);
      await app.click(`document.getElementById('mode-changes')`);
      await sleep(1200);
      await app.eval(`document.getElementById('rec-pointer').style.display = 'none'`);
      await app.shot(join(OUT, `changes-${look}.png`));
    }
    await app.call('Emulation.clearDeviceMetricsOverride');
    console.log('shots: wow, default, status-wow, status-default, changes-wow, changes-default (.png)');
  }
} finally {
  await app.close();
  if (borrowSounds) rmSync(soundDir, { recursive: true, force: true });
}
