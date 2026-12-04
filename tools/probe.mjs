// Sonda: abre un capítulo y vuelca el estado de la cámara y los halos.
import { chromium } from 'playwright-core';
import http from 'http'; import fs from 'fs'; import path from 'path';
const ROOT = path.resolve('.');
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const srv = http.createServer((q, r) => { let f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0])); if (f.endsWith(path.sep)) f = path.join(f, 'index.html');
  fs.readFile(f, (e, d) => { if (e) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'Content-Type': mime[path.extname(f)] || 'application/octet-stream' }); r.end(d); }); }).listen(8785);
const browser = await chromium.launch({ executablePath: '/root/.hermes/tools/chromium-1248/chrome-linux64/chrome', args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.on('pageerror', (e) => console.log('PAGEERROR', e.stack || e));
await page.goto('http://localhost:8785/?snap&n=128&scale=0.4');
await page.waitForFunction('window.andromeda?.ready', null, { timeout: 120000 });
const id = process.argv[2] || 'c1';
await page.evaluate((id) => { const t = document.getElementById(id); scrollTo(0, t.offsetTop + t.offsetHeight / 2 - innerHeight / 2); }, id);
await page.waitForFunction('andromeda.S.k === andromeda.S.kTarget', null, { timeout: 120000 });
await page.waitForTimeout(3000);
console.log(await page.evaluate(() => JSON.stringify({ cam: andromeda.S.cam, dbg: andromeda.dbg, tags: [...document.querySelectorAll('.tag')].map((t) => [t.id, t.style.opacity, t.style.transform]) }, null, 1)));
await browser.close(); srv.close();
