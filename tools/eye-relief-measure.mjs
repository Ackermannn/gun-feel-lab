#!/usr/bin/env node
/**
 * 贴腮距离（eyeRelief）解耦验收测量 —— 可复跑探针。
 *
 * 前置环境（脚本不替你起浏览器/服务，沿用仓库 CDP 先例）：
 *   1) 静态服务：  node serve.js 8103
 *   2) 独立 profile 的 chromium（共享 9222 不要动）：
 *      chromium --headless=new --no-sandbox --enable-unsafe-swiftshader \
 *        --use-gl=angle --use-angle=swiftshader \
 *        --remote-debugging-port=9240 --user-data-dir=.cdp-profile about:blank
 *   3) 采证：      node tools/eye-relief-measure.mjs
 *
 * 环境变量：CDP_PORT（默认 9240）、SERVER_PORT（默认 8103）、OUT（输出目录）。
 *
 * 采证内容：
 *   A. 默认 ADS 完成态（adsProgress=1、state=ads）：照门缺口内宽/视宽 %，
 *      两立柱屏幕中点偏差（px，1280×720），补偿基准点投影位置。
 *   B. eyeRelief 从面板量程最小到最大扫一遍，缺口占比变化表，证明量程覆盖 4%–14%。
 *   C. 旧存档/旧 URL 携带 adsPos.z=-1.15 实测：目距仍由 eyeRelief 决定，未被旧 z 覆盖。
 *   D. 同机位截图：腰射一张、ADS 完成态一张（1280×720，出生原位，默认手臂显隐）。
 *
 * 像素口径（全脚本唯一一套）：锚点为后照门两立柱内缘顶角（outer 系，几何扫描固定），
 * 经 vm.root.matrixWorld 投到 viewmodel 相机屏幕；u/v ∈ [0,1]，中点偏差按 1280 宽 / 720 高换算 px。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CDP = Number(process.env.CDP_PORT || 9240);
const PORT = Number(process.env.SERVER_PORT || 8103);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = process.env.OUT || path.join(ROOT, 'metrics', 'shots', 'eye-relief');
const W = 1280;
const H = 720;
fs.mkdirSync(OUT, { recursive: true });

// 后照门两立柱内缘顶角（outer/root 系；来自 tools/probe-geo 几何扫描，模型未改）
const ANCHORS = {
  L: { x: -0.0607, y: 0.0911, z: 0.5842 },
  R: { x: -0.0416, y: 0.0910, z: 0.5860 },
};
// 旧存档样本：沿用仓库 ads2 取证里的老用户摆位，adsPos 第三分量 = -1.15
const LEGACY_SAVE = {
  v: 1,
  data: {
    viewmodel: {
      armsOffset: [-0.015, -0.02, -0.05],
      armsRot: [-1.5, -5, -3],
      armsScale: 1,
      showArms: true,
      modelScaleK: 1.62,
      hipPos: [0.13, -0.155, -0.735],
      adsPos: [0.028, 0, -1.15],
      adsRot: [7, 3.5, 2],
    },
  },
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function pickTarget() {
  for (let i = 0; i < 40; i += 1) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${CDP}/json/list`)).json();
      const page = list.find((t) => t.type === 'page');
      if (page) return page;
    } catch { /* 浏览器未就绪 */ }
    await sleep(500);
  }
  throw new Error(`:${CDP} 上没有可用页面`);
}

function connect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const pending = new Map();
    let seq = 0;
    ws.addEventListener('open', () => resolve({ send, close: () => ws.close() }));
    ws.addEventListener('error', reject);
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      const p = pending.get(msg.id);
      if (!p) return;
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message));
      else p.resolve(msg.result);
    });
    function send(method, params = {}) {
      const id = ++seq;
      return new Promise((res, rej) => {
        pending.set(id, { resolve: res, reject: rej });
        ws.send(JSON.stringify({ id, method, params }));
      });
    }
  });
}

const page = await pickTarget();
const cdp = await connect(page.webSocketDebuggerUrl);

async function evaluate(expression) {
  const r = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || JSON.stringify(r.exceptionDetails));
  return r.result.value;
}

async function navigate(url) {
  await cdp.send('Page.navigate', { url });
  for (let i = 0; i < 60; i += 1) {
    if (await evaluate('typeof window.__lab === "object"')) break;
    await sleep(500);
  }
  if (!(await evaluate('typeof window.__lab === "object"'))) throw new Error('window.__lab 未挂上：看 console 是否有 glb/WebGL 报错');
  await evaluate('(() => { const s = document.getElementById("start"); if (s) s.style.display = "none"; })()');
  await sleep(700);
}

async function shot(name) {
  const r = await cdp.send('Page.captureScreenshot', { format: 'png' });
  const file = path.join(OUT, name);
  fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
  return file;
}

async function waitAdsSteady() {
  await evaluate('__lab.aimAt("t10")');
  await evaluate('__lab.aim(true)');
  for (let i = 0; i < 60; i += 1) {
    const m = await evaluate('__lab.metrics()');
    if (m.adsProgress > 0.999) break;
    await sleep(30);
  }
  await sleep(300);
  return evaluate('__lab.metrics()');
}

// 测量探针：锚点投影 + 补偿基准点投影；返回缺口占比、中点偏差、世界坐标
const PROBE = `(() => {
  const vm = window.__vm;
  const cfg = window.__tuning.viewmodel;
  const rm = vm.root.matrixWorld.elements;
  const applyM = (p) => ({
    x: rm[0]*p.x + rm[4]*p.y + rm[8]*p.z + rm[12],
    y: rm[1]*p.x + rm[5]*p.y + rm[9]*p.z + rm[13],
    z: rm[2]*p.x + rm[6]*p.y + rm[10]*p.z + rm[14],
  });
  const fov = cfg.vmFov || 60;
  const aspect = innerWidth / innerHeight;
  const f = 1 / Math.tan(fov * Math.PI / 360);
  const proj = (w) => {
    const cw = -w.z;
    const nx = (f / aspect * w.x) / cw;
    const ny = (f * w.y) / cw;
    return { u: (nx + 1) / 2, v: 1 - (ny + 1) / 2 };
  };
  const A = ${JSON.stringify(ANCHORS)};
  const pts = {};
  for (const [k, p] of Object.entries(A)) {
    const w = applyM(p);
    const s = proj(w);
    pts[k] = { u: +s.u.toFixed(4), v: +s.v.toFixed(4), wx: +w.x.toFixed(4), wy: +w.y.toFixed(4), wz: +w.z.toFixed(4) };
  }
  const gapU = Math.abs(pts.R.u - pts.L.u);
  const midU = (pts.R.u + pts.L.u) / 2;
  const midV = (pts.R.v + pts.L.v) / 2;
  const aimW = applyM(vm.aimPoint);
  const aimS = proj(aimW);
  return {
    anchors: pts,
    gapWidthPctW: +(gapU * 100).toFixed(3),
    pillarMid: {
      u: +midU.toFixed(4), v: +midV.toFixed(4),
      dxPx: +((midU - 0.5) * innerWidth).toFixed(3),
      dyPx: +((midV - 0.5) * innerHeight).toFixed(3),
      distPx: +Math.hypot((midU - 0.5) * innerWidth, (midV - 0.5) * innerHeight).toFixed(3),
    },
    aim: { u: +aimS.u.toFixed(4), v: +aimS.v.toFixed(4), wx: +aimW.x.toFixed(4), wy: +aimW.y.toFixed(4), wz: +aimW.z.toFixed(4) },
    rootPos: vm.root.position.toArray().map((v) => +v.toFixed(4)),
    cfg: { eyeRelief: cfg.eyeRelief, adsPos: [...cfg.adsPos], vmFov: cfg.vmFov, modelScaleK: cfg.modelScaleK },
    view: { w: innerWidth, h: innerHeight },
  };
})()`;

await cdp.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });

const report = { when: new Date().toISOString(), url: `http://127.0.0.1:${PORT}/`, viewport: { w: W, h: H } };

// ---- D1. 腰射截图（出生原位、默认手臂显隐） ----
await navigate(`http://127.0.0.1:${PORT}/?v=${Date.now()}`);
await evaluate('__lab.reset()');
await sleep(800);
report.hipMetrics = await evaluate('__lab.metrics()');
report.hipShot = await shot('eye-relief-hip.png');

// ---- A. 默认 ADS 完成态测量 ----
report.adsDefault = await waitAdsSteady();
report.default = await evaluate(PROBE);

// ---- B. eyeRelief 量程扫表 ----
const RELIEF_SWEEP = [0.06, 0.09, 0.117, 0.16, 0.20, 0.24];
report.sweep = [];
for (const relief of RELIEF_SWEEP) {
  await evaluate(`__tuning.viewmodel.eyeRelief = ${relief}; 'ok'`);
  await sleep(250);
  const m = await evaluate(PROBE);
  report.sweep.push({ eyeRelief: relief, gapWidthPctW: m.gapWidthPctW, pillarMidDxPx: m.pillarMid.dxPx, aimWz: m.aim.wz });
}
// 还原默认值
await evaluate(`__tuning.viewmodel.eyeRelief = ${report.default.cfg.eyeRelief}; 'ok'`);
await sleep(200);

// ---- D2. ADS 完成态截图（默认配置） ----
report.adsShot = await shot('eye-relief-ads.png');

// ---- C. 旧存档 / 旧 URL 兼容实测 ----
// C1. 注入带 adsPos.z=-1.15 的老存档，重载后目距必须仍由 eyeRelief 默认值决定
await evaluate(`localStorage.setItem('gunfeel.panel.v1', ${JSON.stringify(JSON.stringify(LEGACY_SAVE))}); 'ok'`);
await navigate(`http://127.0.0.1:${PORT}/?v=${Date.now()}`);
const legacy = {};
legacy.cfgAfterLoad = await evaluate('(() => ({ eyeRelief: __tuning.viewmodel.eyeRelief, adsPos: [...__tuning.viewmodel.adsPos] }))');
await waitAdsSteady();
legacy.measured = await evaluate(PROBE);
report.legacySave = legacy;

// C2. 旧 URL 参数 ?adsz=-1.15：不得解析、不得覆盖 eyeRelief
await evaluate(`localStorage.removeItem('gunfeel.panel.v1'); 'ok'`);
await navigate(`http://127.0.0.1:${PORT}/?v=${Date.now()}&adsz=-1.15`);
const legacyUrl = {};
legacyUrl.cfgAfterLoad = await evaluate('(() => ({ eyeRelief: __tuning.viewmodel.eyeRelief, adsPos: [...__tuning.viewmodel.adsPos] }))');
await waitAdsSteady();
legacyUrl.measured = await evaluate(PROBE);
report.legacyUrl = legacyUrl;

// ---- 判定汇总 ----
const def = report.default;
const gapOk = def.gapWidthPctW >= 6 && def.gapWidthPctW <= 10;
const midOk = def.pillarMid.distPx <= 1;
const sweepBrackets = {
  minRelief: report.sweep[0],
  maxRelief: report.sweep[report.sweep.length - 1],
  coversFourteenPct: report.sweep[0].gapWidthPctW >= 14,
  coversFourPct: report.sweep[report.sweep.length - 1].gapWidthPctW <= 4,
};
// 旧 z 不覆盖目距：照门世界 z 应落在默认 relief 附近（-0.117），而不是老摆位的 -0.565
const legacyReliefOk = Math.abs(legacy.measured.aim.wz - (-def.cfg.eyeRelief)) <= 0.02
  && Math.abs(legacyUrl.measured.aim.wz - (-def.cfg.eyeRelief)) <= 0.02;

report.verdict = {
  defaultGapPct: def.gapWidthPctW,
  defaultGapInTolerance6to10: gapOk,
  pillarMidPx: def.pillarMid,
  pillarMidWithin1px: midOk,
  sweepBrackets,
  legacyZDoesNotOverrideRelief: legacyReliefOk,
};

fs.writeFileSync(path.join(OUT, 'eye-relief-report.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report.verdict, null, 2));
console.log('产物目录：', OUT);
cdp.close();
