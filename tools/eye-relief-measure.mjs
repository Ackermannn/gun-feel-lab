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
 *   A. 默认 ADS 完成态：照门缺口内宽/视宽 %，两立柱屏幕中点偏差（px），补偿基准点投影。
 *   B. eyeRelief 五点扫表（0.06 / 0.09 / 0.117 / 0.16 / 0.24），每点记录 adsProgress、
 *      帧计数与 root.z 收敛判据；缺口占比随 relief 单调，两端盖住 4%–14%。
 *   C. 旧存档/旧 URL 携带 adsPos.z=-1.15 实测：只丢 adsPos.z，modelScaleK / adsPos.x 等保留，
 *      目距仍由 eyeRelief 决定。
 *   D. 同机位截图：腰射一张、ADS 完成态一张（先 1280×720，再 1920×1080 复测偏差）。
 *
 * 像素口径（全脚本唯一一套）：锚点为后照门两立柱内缘顶角（outer 系，几何扫描固定），
 * 经 vm.root.matrixWorld 投到 viewmodel 相机屏幕；u/v ∈ [0,1]，中点偏差按视口宽/高换算 px。
 * 投影前在页内手动 updateMatrixWorld(true)，不依赖软件渲染帧率是否追上。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CDP = Number(process.env.CDP_PORT || 9240);
const PORT = Number(process.env.SERVER_PORT || 8103);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = process.env.OUT || path.join(ROOT, 'metrics', 'shots', 'eye-relief');
fs.mkdirSync(OUT, { recursive: true });

// 后照门两立柱内缘顶角（outer/root 系；来自 tools/probe-geo 几何扫描，模型未改；本探针不改此常量）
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

const SWEEP_POINTS = [0.06, 0.09, 0.117, 0.16, 0.24];
const VIEWPORTS = [
  { w: 1280, h: 720, tag: '720' },
  { w: 1920, h: 1080, tag: '1080' },
];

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

async function setViewport(w, h) {
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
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

async function aimSteady() {
  await evaluate('__lab.aimAt("t10")');
  await evaluate('__lab.aim(true)');
  let last = null;
  for (let i = 0; i < 60; i += 1) {
    last = await evaluate('__lab.metrics()');
    if (last.adsProgress > 0.999) break;
    await sleep(30);
  }
  await sleep(300);
  return evaluate('__lab.metrics()');
}

// 测量探针：锚点投影 + 补偿基准点投影；返回缺口占比、中点偏差、世界坐标
const PROBE = `(() => {
  const vm = window.__vm;
  const cfg = window.__tuning.viewmodel;
  vm.root.updateMatrixWorld(true);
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

// 设 relief 后轮询 root.z 收敛（不依赖渲染帧率），返回稳定后的采样
async function sampleRelief(relief) {
  await evaluate(`__tuning.viewmodel.eyeRelief = ${relief}; 'ok'`);
  const aimZ = await evaluate('window.__vm.aimPoint.z');
  const expectZ = -relief - aimZ;
  let converged = false;
  let frames = 0;
  let adsProgress = 0;
  for (let i = 0; i < 40; i += 1) {
    await sleep(50);
    const m = await evaluate('__lab.metrics()');
    frames = m.frames; adsProgress = m.adsProgress;
    const rootZ = await evaluate('window.__vm.root.position.z');
    if (adsProgress > 0.999 && Math.abs(rootZ - expectZ) < 0.002) { converged = true; break; }
  }
  const probe = await evaluate(PROBE);
  return {
    eyeRelief: relief,
    gapWidthPctW: probe.gapWidthPctW,
    pillarMidDxPx: probe.pillarMid.dxPx,
    pillarMidDyPx: probe.pillarMid.dyPx,
    aimWz: probe.aim.wz,
    adsProgress,
    frames,
    converged,
    expectRootZ: +expectZ.toFixed(4),
    rootZ: probe.rootPos[2],
  };
}

const report = { when: new Date().toISOString(), viewports: VIEWPORTS };

// ---- 720p：腰射截图 + 默认 ADS + 五点扫表 + ADS 截图 ----
await setViewport(1280, 720);
await navigate(`http://127.0.0.1:${PORT}/?v=${Date.now()}`);
await evaluate('__lab.reset()');
await sleep(800);
report.hipMetrics = await evaluate('__lab.metrics()');
report.hipShot = await shot('eye-relief-hip.png');

report.adsDefault720 = await aimSteady();
report.default720 = await evaluate(PROBE);

report.sweep = [];
for (const relief of SWEEP_POINTS) report.sweep.push(await sampleRelief(relief));
// 还原默认值
await evaluate(`__tuning.viewmodel.eyeRelief = ${report.default720.cfg.eyeRelief}; 'ok'`);
await sleep(200);
report.adsShot720 = await shot('eye-relief-ads.png');

// ---- 1080p：重载后复测默认 ADS 偏差 ----
await setViewport(1920, 1080);
await navigate(`http://127.0.0.1:${PORT}/?v=${Date.now()}`);
await aimSteady();
report.default1080 = await evaluate(PROBE);
report.adsShot1080 = await shot('eye-relief-ads-1080.png');

// ---- 旧存档兼容实测（720p）----
await setViewport(1280, 720);
// C1. 注入带 adsPos.z=-1.15 的老存档，重载后目距必须仍由 eyeRelief 决定
await evaluate(`localStorage.setItem('gunfeel.panel.v1', ${JSON.stringify(JSON.stringify(LEGACY_SAVE))}); 'ok'`);
await navigate(`http://127.0.0.1:${PORT}/?v=${Date.now()}`);
const legacy = {};
legacy.cfgAfterLoad = await evaluate('(() => ({ eyeRelief: __tuning.viewmodel.eyeRelief, adsPos: [...__tuning.viewmodel.adsPos], modelScaleK: __tuning.viewmodel.modelScaleK, hipPos: [...__tuning.viewmodel.hipPos] }))()');
await aimSteady();
legacy.measured = await evaluate(PROBE);
report.legacySave = legacy;

// C2. 旧 URL 参数 ?adsz=-1.15：不得解析、不得覆盖 eyeRelief
await evaluate(`localStorage.removeItem('gunfeel.panel.v1'); 'ok'`);
await navigate(`http://127.0.0.1:${PORT}/?v=${Date.now()}&adsz=-1.15`);
const legacyUrl = {};
legacyUrl.cfgAfterLoad = await evaluate('(() => ({ eyeRelief: __tuning.viewmodel.eyeRelief, adsPos: [...__tuning.viewmodel.adsPos] }))()');
await aimSteady();
legacyUrl.measured = await evaluate(PROBE);
report.legacyUrl = legacyUrl;

// ---- 判定汇总 ----
const d720 = report.default720;
const d1080 = report.default1080;
const gapOk = d720.gapWidthPctW >= 6 && d720.gapWidthPctW <= 10;
const mid720 = Math.hypot(d720.pillarMid.dxPx, d720.pillarMid.dyPx) <= 1;
const mid1080 = Math.hypot(d1080.pillarMid.dxPx, d1080.pillarMid.dyPx) <= 1;
const gaps = report.sweep.map((s) => s.gapWidthPctW);
const monotonic = gaps.every((g, i) => i === 0 || gaps[i - 1] >= g - 1e-6);
const bracketsFourteen = gaps[0] >= 14;
const bracketsFour = gaps[gaps.length - 1] <= 4;
const allConverged = report.sweep.every((s) => s.converged);
// 旧 z 不覆盖目距：照门世界 z 落在默认 relief 附近，而不是老摆位的 -0.565
const legacyReliefOk = Math.abs(legacy.measured.aim.wz - (-d720.cfg.eyeRelief)) <= 0.02
  && Math.abs(legacyUrl.measured.aim.wz - (-d720.cfg.eyeRelief)) <= 0.02;
// 只丢 adsPos.z：modelScaleK、adsPos.x 等旧值保留；adsPos[2] 回到 0
const legacyKeepsOld = legacy.cfgAfterLoad.modelScaleK === 1.62
  && Math.abs(legacy.cfgAfterLoad.adsPos[0] - 0.028) < 1e-6
  && Math.abs(legacy.cfgAfterLoad.adsPos[2]) < 1e-6;

report.verdict = {
  defaultGapPct: d720.gapWidthPctW,
  defaultGapInTolerance6to10: gapOk,
  pillarMid720: d720.pillarMid,
  pillarMid1080: d1080.pillarMid,
  pillarMidWithin1px720: mid720,
  pillarMidWithin1px1080: mid1080,
  sweepMonotonic: monotonic,
  sweepAllConverged: allConverged,
  sweepBrackets: { nearRelief: report.sweep[0], farRelief: report.sweep[report.sweep.length - 1], coversFourteenPct: bracketsFourteen, coversFourPct: bracketsFour },
  legacyZDoesNotOverrideRelief: legacyReliefOk,
  legacyKeepsOldValues: legacyKeepsOld,
};

fs.writeFileSync(path.join(OUT, 'eye-relief-report.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report.verdict, null, 2));
console.log('产物目录：', OUT);
cdp.close();
