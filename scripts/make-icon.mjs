// Makes src-tauri/icons/icon.ico (the exe's icon: Explorer, the Start menu, notifications) from ui/icons/wow.svg, drawn
// at each icon size by the test build's page. The running window's icon follows the look by itself (app.js setIcon).
//   powershell -ExecutionPolicy Bypass -File scripts\build-test.ps1   (once)
//   node scripts/make-icon.mjs [preview.png]
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch, REPO } from '../tests/harness/harness.mjs';

const SIZES = [16, 20, 24, 32, 40, 48, 64, 256];

// The PNGs in one .ico (PNG entries: Windows reads them at every size since Vista).
export function ico(pngs) {
  const head = Buffer.alloc(6 + 16 * pngs.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(pngs.length, 4);
  let offset = head.length;
  pngs.forEach(({ size, data }, i) => {
    const e = 6 + 16 * i;
    head[e] = size >= 256 ? 0 : size; // 0 means 256
    head[e + 1] = size >= 256 ? 0 : size;
    head.writeUInt16LE(1, e + 4); // planes
    head.writeUInt16LE(32, e + 6); // bits per pixel
    head.writeUInt32LE(data.length, e + 8);
    head.writeUInt32LE(offset, e + 12);
    offset += data.length;
  });
  return Buffer.concat([head, ...pngs.map((p) => p.data)]);
}

const app = await launch({ port: 9361 });
try {
  const draw = async (svg, sizes) => (await app.eval(`(async () => {
    const img = new Image();
    img.src = 'data:image/svg+xml;base64,' + ${JSON.stringify(Buffer.from(svg).toString('base64'))};
    await img.decode();
    return ${JSON.stringify(sizes)}.map((s) => {
      const c = document.createElement('canvas');
      c.width = c.height = s;
      c.getContext('2d').drawImage(img, 0, 0, s, s);
      return c.toDataURL('image/png').split(',')[1];
    });
  })()`)).map((b64, i) => ({ size: sizes[i], data: Buffer.from(b64, 'base64') }));

  const wow = await draw(readFileSync(join(REPO, 'ui/icons/wow.svg'), 'utf8'), SIZES);
  writeFileSync(join(REPO, 'src-tauri/icons/icon.ico'), ico(wow));
  console.log(`icon.ico: ${SIZES.join(', ')} px`);

  // A preview: both looks at 256, 48, 32, 24 and 16 px, side by side on a dark and a light strip.
  if (process.argv[2]) {
    const def = readFileSync(join(REPO, 'ui/icons/default.svg'), 'utf8');
    const wowSvg = readFileSync(join(REPO, 'ui/icons/wow.svg'), 'utf8');
    const png = await app.eval(`(async () => {
      const load = async (svg) => { const i = new Image(); i.src = 'data:image/svg+xml;base64,' + btoa(svg); await i.decode(); return i; };
      const icons = [await load(${JSON.stringify(wowSvg)}), await load(${JSON.stringify(def)})];
      const c = document.createElement('canvas');
      c.width = 760; c.height = 600;
      const g = c.getContext('2d');
      g.fillStyle = '#202020'; g.fillRect(0, 0, 760, 300);
      g.fillStyle = '#f3f3f3'; g.fillRect(0, 300, 760, 300);
      icons.forEach((img, row) => {
        let x = 20;
        for (const s of [256, 48, 32, 24, 16]) {
          // Small sizes drawn small first, then scaled up without smoothing: what the taskbar shows, magnified.
          const t = document.createElement('canvas'); t.width = t.height = s; t.getContext('2d').drawImage(img, 0, 0, s, s);
          g.imageSmoothingEnabled = s === 256;
          const shown = s === 256 ? 128 : Math.max(s * 3, 48);
          for (const band of [0, 300]) g.drawImage(t, x, band + 20 + row * 140, shown, shown);
          x += shown + 24;
        }
      });
      return c.toDataURL('image/png').split(',')[1];
    })()`);
    writeFileSync(process.argv[2], Buffer.from(png, 'base64'));
    console.log(`preview: ${process.argv[2]}`);
  }
} finally {
  await app.close();
}
