// Prueba visual: sirve la carpeta, abre Chromium headless y captura cada capítulo en shots/.
// Uso: xvfb-run -a node tools/shot.mjs [url] [--mobile] [--ch=0,3]   (N=lado de la textura, por defecto 256)
import { chromium } from 'playwright-core';
import http from 'http';
import fs from 'fs';
import path from 'path';

const ROOT = path.resolve('.');
const REMOTE = process.argv.find((a) => a.startsWith('http'));
const MOBILE = process.argv.includes('--mobile');
const ONLY = process.argv.find((a) => a.startsWith('--ch='))?.slice(5);
const OUT = path.resolve('shots');
fs.mkdirSync(OUT, { recursive: true });
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg' };
const srv = http.createServer((q, r) => {
  let f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0]));
  if (f.endsWith(path.sep)) f = path.join(f, 'index.html');
  fs.readFile(f, (e, d) => {
    if (e) { r.writeHead(404); r.end(); return; }
    r.writeHead(200, { 'Content-Type': mime[path.extname(f)] || 'application/octet-stream' }); r.end(d);
  });
}).listen(8783);
const base = REMOTE || 'http://localhost:8783/';
const url = base + (base.includes('?') ? '&' : '?') + 'snap&n=' + (process.env.N || 256) + '&scale=' + (process.env.SCALE || 0.6);
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || '/root/.hermes/tools/chromium-1248/chrome-linux64/chrome',
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const errors = [];
const vp = MOBILE ? { width: 390, height: 844 } : { width: 1440, height: 900 };
const page = await browser.newPage({ viewport: vp, deviceScaleFactor: 1 });
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text()); });
await page.goto(url, { waitUntil: 'load' });
try {
  await page.waitForFunction('window.andromeda && window.andromeda.ready', null, { timeout: 180000 });
} catch (e) {
  console.log('NO ARRANCA:', await page.textContent('#loader-text'), errors.join('\n'));
  process.exit(1);
}
const ids = ['intro', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'end'];
for (const [i, id] of ids.entries()) {
  if (ONLY && !ONLY.split(',').includes(String(i))) continue;
  await page.evaluate((id) => {
    const t = document.getElementById(id);
    window.scrollTo(0, id === 'intro' ? 0 : t.offsetTop + t.offsetHeight / 2 - innerHeight / 2);
  }, id);
  await page.waitForTimeout(800);
  for (let r = 0; r < 3; r++) {
    await page.waitForFunction('andromeda.S.k === andromeda.S.kTarget', null, { timeout: 1500000 });
    await page.waitForTimeout(700);
  }
  await page.waitForTimeout(Number(process.env.WAIT || 2500));
  const info = await page.evaluate(() => ({ f: andromeda.S.f.toFixed(2), t: andromeda.simT().toFixed(3), fps: andromeda.S.fps.toFixed(1), sun: andromeda.sun.p.map((x) => x.toFixed(1)).join(',') }));
  const file = path.join(OUT, `${MOBILE ? 'm_' : ''}${i}_${id}.png`);
  await page.screenshot({ path: file, timeout: 120000 });
  console.log(file, JSON.stringify(info));
}
console.log(errors.length ? 'ERRORES:\n' + [...new Set(errors)].join('\n') : 'sin errores de consola');
await browser.close();
srv.close();
