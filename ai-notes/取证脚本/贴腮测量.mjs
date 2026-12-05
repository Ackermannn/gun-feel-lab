#!/usr/bin/env node
/**
 * 照门缺口居中 + 贴腮距离（eyeRelief）解耦验收测量 —— 可复跑探针 v2。
 *
 * 前置环境（脚本不替你起浏览器/服务，沿用仓库 CDP 先例）：
 *   1) 静态服务：  node serve.js 8103
 *   2) 独立 profile 的 chromium：
 *      chromium --headless=new --no-sandbox --enable-unsafe-swiftshader \
 *        --use-gl=angle --use-angle=swiftshader \
 *        --remote-debugging-port=9240 --user-data-dir=.probe-profile about:blank
 *   3) 采证：      node ai-notes/取证脚本/贴腮测量.mjs
 *
 * 环境变量：CDP_PORT（默认 9240）、SERVER_PORT（默认 8103）、OUT（输出目录）。
 *
 * 口径（全项目唯一一把尺，代码与探针共用同一来源）：
 *   - 缺口中心 = 后照门左右两立柱（findNotchPoint 聚簇）屏幕投影中点；兜底为上缘单点。
 *     探针不从本地几何常量取锚点，全部从运行时 window.__vm 读活值（notch.center/left/right）。
 *   - 投影走真实枪模相机 vmCamera：root.matrixWorld → camera.matrixWorldInverse →
 *     camera.projectionMatrix → NDC → 像素；不在探针里按固定 fov 手算 1/tan。
 *
 * 采证内容：
 *   A. 三档分辨率（1440×900 判定档；1280×720 / 1920×1080 参考）ADS 完成态：
 *      缺口内宽占视宽 %、立柱屏幕中点 dx/dy/欧氏距离（px）、缺口中心世界坐标。
 *   B. eyeRelief 六点扫表（0.06 / 0.09 / 0.117 / 0.16 / 0.20 / 0.24）：
 *      每点同时记录写入值与读回值（一致才算生效）、帧号、adsProgress、root.z 收敛判据；
 *      缺口占比随 relief 单调，两端盖住 4%–14%。
 *   C. 旧存档/旧 URL 携带 adsPos.z=-1.15 实测：只丢 adsPos.z，modelScaleK / adsPos.x 保留，
 *      目距仍由 eyeRelief 决定；cfgAfterLoad 必须非空。
 *   D. 各档 ADS 完成态截图。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CDP = Number(process.env.CDP_PORT || 9240);
const PORT = Number(process.env.SERVER_PORT || 8103);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = process.env.OUT || path.join(ROOT, 'docs', 'evidence', '2026-12-06-notch-center');
fs.mkdirSync(OUT, { recursive: true });

// 旧存档样本：沿用仓库 ads2 取证里的老用户摆位，adsPos 第三分量 = -1.15（面板单位：角度存度）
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

const SWEEP_POINTS = [0.06, 0.09, 0.117, 0.16, 0.20, 0.24];
const VIEWPORTS = [
  { w: 1440, h: 900, tag: '900' },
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
  // 触发 main.js 的 resize 钩子，把相机 aspect / renderer 尺寸同步到新视口
  await evaluate('window.dispatchEvent(new Event("resize"))');
  await sleep(120);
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
  // 等两帧，确认读到的是收敛当帧的矩阵与摆位
  await evaluate('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
  return evaluate('__lab.metrics()');
}

/**
 * 页内探针：唯一取点来源是 __vm.notch（代码 findNotchPoint 活值）；
 * 投影走 vmCamera 真实矩阵。返回缺口占比、立柱中点偏差（px）、世界坐标与 cfg 快照。
 */
const PROBE = `(() => {
  const vm = window.__vm;
  const cam = vm.camera;
  const cfg = window.__tuning.viewmodel;
  vm.root.updateMatrixWorld(true);
  cam.updateMatrixWorld(true);
  const mul4 = (me, p) => {
    const e = me.elements;
    return {
      x: e[0]*p.x + e[4]*p.y + e[8]*p.z + e[12],
      y: e[1]*p.x + e[5]*p.y + e[9]*p.z + e[13],
      z: e[2]*p.x + e[6]*p.y + e[10]*p.z + e[14],
      w: e[3]*p.x + e[7]*p.y + e[11]*p.z + e[15],
    };
  };
  const project = (local) => {
    const world = mul4(vm.root.matrixWorld, local);
    const view = mul4(cam.matrixWorldInverse, world);
    const clip = mul4(cam.projectionMatrix, view);
    const n = clip.w; // PerspectiveCamera: clip.w = -view.z
    const nx = clip.x / n, ny = clip.y / n;
    return { u: +((nx + 1) / 2).toFixed(4), v: +(1 - (ny + 1) / 2).toFixed(4),
      world: { x: +world.x.toFixed(4), y: +world.y.toFixed(4), z: +world.z.toFixed(4) } };
  };
  const src = vm.notch
    ? { center: vm.notch.center, left: vm.notch.left, right: vm.notch.right }
    : { center: vm.aimPoint, left: vm.aimPoint, right: vm.aimPoint };
  const C = project(src.center);
  const L = project(src.left);
  const R = project(src.right);
  const W = innerWidth, H = innerHeight;
  const midU = (L.u + R.u) / 2;
  const midV = (L.v + R.v) / 2;
  const dx = (midU - 0.5) * W;
  const dy = (midV - 0.5) * H;
  const gapU = Math.abs(R.u - L.u);
  const arr = (p) => p.toArray().map((v) => +v.toFixed(4));
  return {
    aimSource: vm.aimSource,
    clusterCount: vm.notch ? vm.notch.clusterCount : null,
    view: { w: W, h: H },
    camera: { fov: cam.fov, aspect: +cam.aspect.toFixed(4) },
    local: { center: arr(src.center), left: arr(src.left), right: arr(src.right) },
    screen: { C, L, R },
    gapWidthPctW: +(gapU * 100).toFixed(3),
    pillarMid: {
      u: +midU.toFixed(4), v: +midV.toFixed(4),
      dxPx: +dx.toFixed(3), dyPx: +dy.toFixed(3),
      distPx: +Math.hypot(dx, dy).toFixed(3),
    },
    rootPos: vm.root.position.toArray().map((v) => +v.toFixed(4)),
    cfg: {
      eyeRelief: cfg.eyeRelief, adsPos: [...cfg.adsPos], adsRot: [...cfg.adsRot],
      vmFov: cfg.vmFov, modelScaleK: cfg.modelScaleK, hipPos: [...cfg.hipPos],
    },
  };
})()`;

// 设 relief：记录写入值与读回值；等两帧再轮询 root.z 收敛（不依赖渲染帧率估算）
async function sampleRelief(relief) {
  const framesBefore = await evaluate('__lab.metrics().frames');
  await evaluate(`__tuning.viewmodel.eyeRelief = ${relief}; 'ok'`);
  const readback = await evaluate('__tuning.viewmodel.eyeRelief');
  await evaluate('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
  const aimZ = await evaluate('window.__vm.aimPoint.z');
  const expectZ = -relief - aimZ;
  let converged = false;
  let frames = 0;
  let adsProgress = 0;
  let rootZ = 0;
  for (let i = 0; i < 60; i += 1) {
    await sleep(40);
    const m = await evaluate('__lab.metrics()');
    frames = m.frames; adsProgress = m.adsProgress;
    rootZ = await evaluate('window.__vm.root.position.z');
    if (adsProgress > 0.999 && Math.abs(rootZ - expectZ) < 0.002) { converged = true; break; }
  }
  const probe = await evaluate(PROBE);
  return {
    requested: relief,
    readback: +readback,
    writeMatchesReadback: Math.abs(Number(readback) - relief) < 1e-9,
    gapWidthPctW: probe.gapWidthPctW,
    pillarMidDxPx: probe.pillarMid.dxPx,
    pillarMidDyPx: probe.pillarMid.dyPx,
    pillarMidDistPx: probe.pillarMid.distPx,
    aimWz: probe.screen.C.world.z,
    adsProgress,
    frames,
    framesBefore,
    converged,
    expectRootZ: +expectZ.toFixed(4),
    rootZ: +rootZ.toFixed(4),
  };
}

const report = {
  when: new Date().toISOString(),
  probeVersion: 'v2-live-matrices',
  ruler: 'ADS 完成态；缺口中心=左右立柱屏幕投影中点；真实 vmCamera 矩阵投影；1440×900 欧氏偏差 ≤1px，垂直另守屏高 1% 红线',
  viewports: VIEWPORTS,
};

// ---- 三档分辨率：逐档重载，默认 ADS 完成态实测 + 截图 ----
for (const vp of VIEWPORTS) {
  await setViewport(vp.w, vp.h);
  await navigate(`http://127.0.0.1:${PORT}/?v=${Date.now()}`);
  await evaluate('__lab.reset()');
  await sleep(500);
  await aimSteady();
  report[`ads${vp.tag}`] = await evaluate(PROBE);
  report[`shot${vp.tag}`] = await shot(`ads-${vp.w}x${vp.h}.png`);
}

// ---- 六点扫表（判定档 1440×900）----
await setViewport(1440, 900);
await navigate(`http://127.0.0.1:${PORT}/?v=${Date.now()}`);
await aimSteady();
report.sweep = [];
for (const relief of SWEEP_POINTS) report.sweep.push(await sampleRelief(relief));
// 还原默认目距
const defaultRelief = report.ads900.cfg.eyeRelief;
await evaluate(`__tuning.viewmodel.eyeRelief = ${defaultRelief}; 'ok'`);
await evaluate('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');

// ---- 旧存档兼容实测（1440×900）----
const LS_KEY = 'gunfeel.panel.v1';
// C1. 注入带 adsPos.z=-1.15 的老存档（单层 JSON 编码），重载后目距必须仍由 eyeRelief 决定
await evaluate(`localStorage.setItem('${LS_KEY}', JSON.stringify(${JSON.stringify(LEGACY_SAVE)})); 'ok'`);
await navigate(`http://127.0.0.1:${PORT}/?v=${Date.now()}`);
const legacy = {};
legacy.cfgAfterLoad = await evaluate(`(() => {
  const vm = window.__tuning.viewmodel;
  return { keys: Object.keys(vm), eyeRelief: vm.eyeRelief, adsPos: [...vm.adsPos],
    modelScaleK: vm.modelScaleK, hipPos: [...vm.hipPos] };
})()`);
await aimSteady();
legacy.measured = await evaluate(PROBE);
report.legacySave = legacy;

// C2. 旧 URL 参数 ?adsz=-1.15：不得解析、不得覆盖 eyeRelief
await evaluate(`localStorage.removeItem('${LS_KEY}'); 'ok'`);
await navigate(`http://127.0.0.1:${PORT}/?v=${Date.now()}&adsz=-1.15`);
const legacyUrl = {};
legacyUrl.cfgAfterLoad = await evaluate(`(() => {
  const vm = window.__tuning.viewmodel;
  return { eyeRelief: vm.eyeRelief, adsPos: [...vm.adsPos] };
})()`);
await aimSteady();
legacyUrl.measured = await evaluate(PROBE);
report.legacyUrl = legacyUrl;

// ---- 判定汇总 ----
const d900 = report.ads900;
const d720 = report.ads720;
const d1080 = report.ads1080;
const gapOk = d900.gapWidthPctW >= 6 && d900.gapWidthPctW <= 10;
const mid900 = d900.pillarMid;
const within1px = Math.hypot(mid900.dxPx, mid900.dyPx) <= 1;
// 垂直红线：屏高 1%（1440×900 ≈ 9px；720p ≈ 7.2px；1080p ≈ 10.8px）
const redLinePct = 0.01;
const redLinePx = (h) => h * redLinePct;
const verticalClear900 = Math.abs(mid900.dyPx) < redLinePx(900);
const gaps = report.sweep.map((s) => s.gapWidthPctW);
const monotonic = gaps.every((g, i) => i === 0 || gaps[i - 1] >= g - 1e-6);
const bracketsFourteen = gaps[0] >= 14;
const bracketsFour = gaps[gaps.length - 1] <= 4;
const allConverged = report.sweep.every((s) => s.converged);
const allWriteMatch = report.sweep.every((s) => s.writeMatchesReadback);
// 旧 z 不覆盖目距：缺口中心世界 z 落在 -eyeRelief 附近，而不是老摆位的 -0.565
const legacyReliefOk = Math.abs(legacy.measured.screen.C.world.z - (-d900.cfg.eyeRelief)) <= 0.02
  && Math.abs(legacyUrl.measured.screen.C.world.z - (-d900.cfg.eyeRelief)) <= 0.02;
// 只丢 adsPos.z：modelScaleK、adsPos.x 等旧值保留；adsPos[2] 回到 0
const legacyKeepsOld = legacy.cfgAfterLoad.modelScaleK === 1.62
  && Math.abs(legacy.cfgAfterLoad.adsPos[0] - 0.028) < 1e-6
  && Math.abs(legacy.cfgAfterLoad.adsPos[2]) < 1e-6;
const legacyCfgNonEmpty = Array.isArray(legacy.cfgAfterLoad.keys) && legacy.cfgAfterLoad.keys.length > 0;

report.verdict = {
  ruler: '1440×900 缺口中心欧氏偏差 ≤1px；垂直另守屏高 1% 红线',
  defaultGapPct: d900.gapWidthPctW,
  defaultGapInTolerance6to10: gapOk,
  notchSource: d900.aimSource,
  midpoint900: mid900,
  within1px900: within1px,
  verticalRedLinePx900: +redLinePx(900).toFixed(2),
  verticalClearRedLine900: verticalClear900,
  midpoint720: d720.pillarMid,
  midpoint1080: d1080.pillarMid,
  sweepMonotonic: monotonic,
  sweepAllConverged: allConverged,
  sweepAllWriteMatchesReadback: allWriteMatch,
  sweepBrackets: {
    nearRelief: report.sweep[0],
    farRelief: report.sweep[report.sweep.length - 1],
    coversFourteenPct: bracketsFourteen,
    coversFourPct: bracketsFour,
  },
  legacyCfgAfterLoadNonEmpty: legacyCfgNonEmpty,
  legacyZDoesNotOverrideRelief: legacyReliefOk,
  legacyKeepsOldValues: legacyKeepsOld,
};

fs.writeFileSync(path.join(OUT, 'notch-center-report.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report.verdict, null, 2));
console.log('产物目录：', OUT);
cdp.close();
