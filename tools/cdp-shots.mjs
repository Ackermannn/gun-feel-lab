#!/usr/bin/env node
/**
 * 摆位 A/B 截图：一次跑多组 URL 参数，出腰射 + 开镜两张，放在一起比
 *
 * 用法：node tools/cdp-shots.mjs "k=1.0&eyeRelief=0.08" "k=1.4&eyeRelief=0.117"
 * 产出：metrics/ab/<标签>-hip.png / -ads.png
 */
import fs from 'node:fs';
import path from 'node:path';

const CDP = Number(process.env.CDP_PORT || 9223);
const variants = process.argv.slice(2);
if (!variants.length) {
  console.error('至少给一组参数，例如 node tools/cdp-shots.mjs "k=1.0&eyeRelief=0.08"');
  process.exit(1);
}

const OUT = path.resolve('metrics/ab');
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const list = await (await fetch(`http://127.0.0.1:${CDP}/json/list`)).json();
const page = list.find((t) => t.type === 'page' && /127\.0\.0\.1:8080|localhost:8080/.test(t.url));
if (!page) throw new Error(`:${CDP} 上没有靶场页面`);

const ws = new WebSocket(page.webSocketDebuggerUrl);
const pending = new Map();
let seq = 0;
await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  const p = pending.get(m.id);
  if (!p) return;
  pending.delete(m.id);
  if (m.error) p.reject(new Error(m.error.message));
  else p.resolve(m.result);
});
const send = (method, params = {}) => {
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
};
const evaluate = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  return r.result && r.result.value;
};
const shot = async (file) => {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
};

const rows = [];
for (const v of variants) {
  const label = v.replace(/[^a-z0-9=._-]+/gi, '_') || 'base';
  await send('Page.navigate', { url: `http://127.0.0.1:8080/?v=${Date.now()}&${v}` });
  for (let i = 0; i < 40; i += 1) {
    if (await evaluate('typeof window.__lab === "object"')) break;
    await sleep(400);
  }
  // 跳过开场层（没人点按钮，直接进靶场）
  await evaluate('(() => { const s = document.getElementById("start"); if (s) s.style.display = "none"; })()');
  await sleep(900);
  await evaluate('__lab.aimAt("t10")');
  await sleep(600);
  await shot(path.join(OUT, `${label}-hip.png`));
  await evaluate('__lab.aim(true)');
  await sleep(600);
  await shot(path.join(OUT, `${label}-ads.png`));
  await evaluate('__lab.aim(false)');
  rows.push({ variant: v, hip: `metrics/ab/${label}-hip.png`, ads: `metrics/ab/${label}-ads.png` });
}
console.log(JSON.stringify(rows, null, 2));
ws.close();
