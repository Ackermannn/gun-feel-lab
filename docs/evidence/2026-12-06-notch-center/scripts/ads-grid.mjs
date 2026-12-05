#!/usr/bin/env node
/**
 * adsPos 网格扫描截图：同机位 / 同帧数 / 同亮度，每组 ADS 完成态截整帧，
 * 落盘供 PIL 拼 3×3 contact sheet 人眼比对。
 *
 * 用法：
 *   node tools/ads-grid.mjs ref    # 参考图，实测 adsPos→像素换算系数
 *   node tools/ads-grid.mjs grid   # 3×3 粗扫
 *
 * 产出：docs/evidence/2026-12-06-notch-center/grid/<phase>/<tag>.png + manifest.json
 * 冻结参数（adsRot / eyeRelief / adsFov / hipPos / ambient）不覆盖；只经 URL 调 adsx/adsy。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CDP = Number(process.env.CDP_PORT || 9240);
const PORT = Number(process.env.SERVER_PORT || 8103);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'docs', 'evidence', '2026-12-06-notch-center', 'grid');
const phase = process.argv[2] || 'grid';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const X0 = -0.058, Y0 = -0.02;
const DX = Number(process.env.GRID_DX || 0.002);
const DY = Number(process.env.GRID_DY || 0.002);

function variants() {
  if (phase === 'ref') {
    return [
      { tag: 'ref-x0', adsx: X0, adsy: Y0 },
      { tag: 'ref-x01', adsx: X0 + 0.01, adsy: Y0 },
      { tag: 'ref-y01', adsx: X0, adsy: Y0 + 0.01 },
    ];
  }
  const xs = [X0 - DX, X0, X0 + DX];
  const ys = [Y0 - DY, Y0, Y0 + DY];
  const out = [];
  for (const adsy of ys) for (const adsx of xs) out.push({ tag: `x${adsx}_y${adsy}`, adsx, adsy });
  return out;
}

const list = await (await fetch(`http://127.0.0.1:${CDP}/json/list`)).json();
const page = list.find((t) => t.type === 'page');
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
async function setViewport(w, h) {
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
  await evaluate('window.dispatchEvent(new Event("resize"))');
  await sleep(120);
}
await setViewport(1440, 900);
const shot = async (file) => {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
};

const outDir = path.join(OUT, phase);
fs.mkdirSync(outDir, { recursive: true });
const manifest = [];

for (const v of variants()) {
  const url = `http://127.0.0.1:${PORT}/?v=${Date.now()}&amb=12&showArms=0&adsx=${v.adsx}&adsy=${v.adsy}`;
  await send('Page.navigate', { url });
  for (let i = 0; i < 50; i += 1) {
    if (await evaluate('typeof window.__lab === "object"')) break;
    await sleep(400);
  }
  await evaluate('(() => { const s = document.getElementById("start"); if (s) s.style.display = "none"; })()');
  await sleep(900);
  await evaluate('__lab.aimAt("t10")');
  await sleep(500);
  await evaluate('__lab.aim(true)');
  // 轮询 adsProgress>0.999（超时兜底 60×30ms），不靠纯 sleep 估时
  for (let i = 0; i < 60; i += 1) {
    const m = await evaluate('__lab.metrics()');
    if (m && m.adsProgress > 0.999) break;
    await sleep(30);
  }
  await sleep(700); // 静止 ≥700ms
  const file = path.join(outDir, `${v.tag}.png`);
  await shot(file);
  const state = await evaluate('(() => ({ ads: __lab.metrics().adsProgress, rootZ: window.__vm.root.position.z, cfg: { adsPos: [...window.__tuning.viewmodel.adsPos], eyeRelief: window.__tuning.viewmodel.eyeRelief, vmFov: window.__tuning.viewmodel.vmFov, modelScaleK: window.__tuning.viewmodel.modelScaleK } }))()');
  manifest.push({ tag: v.tag, adsx: v.adsx, adsy: v.adsy, file: path.relative(ROOT, file), adsProgress: +state.ads.toFixed(4), rootZ: +state.rootZ.toFixed(4), cfg: state.cfg, takenAt: new Date().toISOString() });
  console.log('shot', v.tag, `ads=${state.ads.toFixed(3)} rootZ=${state.rootZ.toFixed(4)}`);
}
fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify({ phase, variants: manifest }, null, 2));
console.log('manifest:', path.join(outDir, 'manifest.json'));
ws.close();
