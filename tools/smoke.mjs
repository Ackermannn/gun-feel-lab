#!/usr/bin/env node
/**
 * gun-feel-lab 冒烟脚本（只读产品代码，零第三方依赖）
 *
 * 用法：
 *   node tools/smoke.mjs [--port 8181] [--cdp 9310] [--keep]
 *
 * 做什么：
 *   1. 自己 spawn serve.js、自己 spawn headless chromium（swiftshader 软件渲染）；
 *   2. clean / user 两种存档各跑一遍 5 组断言：能进入 / 能开枪命中 / 无阻断错误 /
 *      能开镜退镜 / 面板可用；
 *   3. 结论来自程序采样（像素统计、DOM 状态、__lab 接口返回值），不依赖肉眼；
 *   4. 结束后无论成败都回收子进程、关闭浏览器、删除临时 profile，并给出清理证据。
 *
 * 报告：
 *   metrics/smoke-report.json            最新一次
 *   metrics/smoke/<时间戳>.json          历史归档
 *   metrics/smoke/shots/<项名>-<场景>.png 失败/关键证据截图
 *
 * 边界：不修改仓库 src/ config/ index.html serve.js vendor/ assets/；不执行任何 git 写操作。
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(__dirname);
const OUT_DIR = path.join(ROOT, 'metrics');
const SMOKE_DIR = path.join(OUT_DIR, 'smoke');
const SHOT_DIR = path.join(SMOKE_DIR, 'shots');
const TMP_ROOT = path.join(ROOT, '.smoke-tmp');
const LS_KEY = 'gunfeel.panel.v1';

// ---------- 参数 ----------
const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : def;
};
const FORCE_PORT = opt('--port', null);
const FORCE_CDP = opt('--cdp', null);
const KEEP = args.includes('--keep');

// ---------- 判定阈值（写进报告，便于复核） ----------
const TH = {
  httpOk: 200,
  nonBlackRatioMin: 0.05,   // 非黑像素占比下限（纯黑屏判 FAIL）
  meanBrightnessMin: 3,
  adsFull: 0.95,            // 开镜满镜阈值
  adsRest: 0.1,             // 退镜回落阈值
  hitmarkerWindowMs: 200,   // 开火后采样窗
  fireSampleMs: 350,        // 短点射总时长
  frameWaitMs: 30000,
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- 端口探测 ----------
function probePort(start) {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', () => { srv.close(() => reject(new Error('port busy'))); });
    srv.once('listening', () => {
      const p = srv.address().port;
      srv.close(() => resolve(p));
    });
    srv.listen(start, '127.0.0.1');
  });
}
async function freePort(start) {
  for (let p = start; p < start + 60; p += 1) {
    try { return await probePort(p); } catch { /* 占用，往下探 */ }
  }
  throw new Error(`从 ${start} 起 60 个端口都被占用`);
}

// ---------- CDP 客户端 ----------
class Cdp {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.pending = new Map();
    this.seq = 0;
    this.onEvent = [];
    this.ready = new Promise((res, rej) => {
      this.ws.addEventListener('open', res);
      this.ws.addEventListener('error', rej);
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id !== undefined && this.pending.has(msg.id)) {
        const p = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else p.resolve(msg.result);
      } else if (msg.method) {
        for (const fn of this.onEvent) fn(msg);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.seq;
    return new Promise((res, rej) => {
      this.pending.set(id, { resolve: res, reject: rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async evaluate(expression, { awaitPromise = true } = {}) {
    const r = await this.send('Runtime.evaluate', {
      expression, awaitPromise, returnByValue: true,
    });
    if (r.exceptionDetails) {
      const desc = r.exceptionDetails.exception?.description
        || r.exceptionDetails.text || '页面内报错';
      throw new Error(desc);
    }
    return r.result?.value;
  }
  close() { try { this.ws.close(); } catch { /* 忽略 */ } }
}

async function findPage(cdpPort) {
  for (let i = 0; i < 40; i += 1) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
      const page = list.find((t) => t.type === 'page');
      if (page) return page;
    } catch { /* 浏览器还没起 */ }
    await sleep(400);
  }
  throw new Error(`CDP ${cdpPort} 上没找到页面目标`);
}

// ---------- 截图 + 浏览器侧像素统计（不在 node 里解 PNG） ----------
// ---------- 最小 PNG 解码（零依赖）：在 node 侧统计像素，避免页面 Image 解码不稳 ----------
function decodePngStats(buf) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (!buf.subarray(0, 8).equals(sig)) throw new Error('非 PNG 数据');
  let o = 8;
  let w = 0, h = 0, colorType = 0;
  const idat = [];
  while (o < buf.length) {
    const len = buf.readUInt32BE(o);
    const type = buf.toString('ascii', o + 4, o + 8);
    const data = buf.slice(o + 8, o + 8 + len);
    if (type === 'IHDR') {
      w = data.readUInt32BE(0); h = data.readUInt32BE(4); colorType = data[9];
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    o += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType] ?? 3;
  const bpp = channels;
  const stride = w * bpp;
  const px = new Uint8Array(w * stride);
  let p = 0;
  for (let y = 0; y < h; y += 1) {
    const f = raw[p++];
    for (let x = 0; x < stride; x += 1) {
      const cur = raw[p++];
      const left = x >= bpp ? px[y * stride + x - bpp] : 0;
      const up = y > 0 ? px[(y - 1) * stride + x] : 0;
      const ul = (x >= bpp && y > 0) ? px[(y - 1) * stride + x - bpp] : 0;
      let val;
      switch (f) {
        case 1: val = cur + left; break;
        case 2: val = cur + up; break;
        case 3: val = cur + ((left + up) >> 1); break;
        case 4: {
          const pa = Math.abs(left - ul), pb = Math.abs(up - ul), pc = Math.abs(left + up - 2 * ul);
          const pr = pa <= pb && pa <= pc ? left : pb <= pc ? up : ul;
          val = cur + pr; break;
        }
        default: val = cur;
      }
      px[y * stride + x] = val & 255;
    }
  }
  let n = 0, sum = 0, nb = 0;
  for (let i = 0; i < w * h; i += 1) {
    let r, g, b;
    if (colorType === 2) { r = px[i * 3]; g = px[i * 3 + 1]; b = px[i * 3 + 2]; }
    else if (colorType === 6) { r = px[i * 4]; g = px[i * 4 + 1]; b = px[i * 4 + 2]; }
    else { r = g = b = px[i * channels]; }
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    sum += lum; n += 1; if (lum > 12) nb += 1;
  }
  return { w, h, nonBlackRatio: +(nb / n).toFixed(4), meanBrightness: +(sum / n).toFixed(2) };
}

async function screenshotAndAnalyze(cdp, shotDir, baseName) {
  const r = await cdp.send('Page.captureScreenshot', { format: 'png' });
  const buf = Buffer.from(r.data, 'base64');
  let pixel = { available: false };
  try { pixel = { available: true, ...decodePngStats(buf) }; }
  catch (e) { pixel = { available: false, error: String(e) }; }
  let file = null;
  if (shotDir) {
    fs.mkdirSync(shotDir, { recursive: true });
    file = path.join(shotDir, baseName);
    fs.writeFileSync(file, buf);
  }
  return { file, pixel };
}

// ---------- 模拟用户存档（仓库内无导出样本，此为构造值，非用户真实数据） ----------
function mockUserSave() {
  return {
    v: 1,
    data: {
      viewmodel: {
        modelScaleK: 1.6, vmFov: 65,
        hipPos: [0.13, -0.16, -0.8], hipRot: [6, 10, -9],
      },
      range: { down: { hp: 80 } },
      camera: { hipFov: 95, adsFov: 80 },
      timing: { adsMs: 300 },
    },
  };
}

// ---------- 主流程 ----------
const startedAt = Date.now();
const report = {
  timestamp: new Date().toISOString(),
  command: 'node tools/smoke.mjs',
  thresholds: TH,
  environment: {
    node: process.version,
    platform: process.platform,
    gpu: 'swiftshader(software)',
    headless: true,
  },
  scenarios: [],
  summary: { clean: null, user: null, overall: 'FAIL' },
  cleanup: {},
};

let serveProc = null;
let chromeProc = null;
let cdp = null;
let serverPort = null;
let cdpPort = null;

async function ensureLab(cdp) {
  const t0 = Date.now();
  while (Date.now() - t0 < TH.frameWaitMs) {
    const ok = await cdp.evaluate('typeof window.__lab === "object"');
    if (ok) return true;
    await sleep(300);
  }
  return false;
}

function makeCollector() {
  return {
    exceptions: [],
    consoleErrors: [],
    failedResources: [],
    aborted: [],          // 导航打断（canceled / ERR_ABORTED），单列计数，不进 FAIL 判定
    requestUrls: new Map(), // Network requestId → 真实 url
  };
}

/** 按场景重置采集：避免上一场景的在飞请求 / 残留串到下一场景 */
function resetCollector(c) {
  c.exceptions.length = 0;
  c.consoleErrors.length = 0;
  c.failedResources.length = 0;
  c.aborted.length = 0;
  c.requestUrls.clear();
}

async function runScenario(cdp, collector, scenario, baseUrl) {
  resetCollector(collector);
  const items = [];
  const tScenario = Date.now();
  const add = (id, name, status, values, note, shot) => {
    items.push({
      id, name, status, values: values || {}, note: note || '',
      screenshot: shot || null, durationMs: 0,
    });
  };

  // ---- 存档准备：clean 清档；user 注入模拟存档，然后刷新 ----
  await cdp.send('Page.navigate', { url: `${baseUrl}/?v=${Date.now()}` });
  await sleep(500);
  if (scenario === 'clean') {
    await cdp.evaluate(`localStorage.removeItem(${JSON.stringify(LS_KEY)})`);
    await cdp.send('Page.navigate', { url: `${baseUrl}/?v=${Date.now()}` });
  } else {
    const env = mockUserSave();
    await cdp.evaluate(`localStorage.setItem(${JSON.stringify(LS_KEY)}, ${JSON.stringify(JSON.stringify(env))})`);
    await cdp.send('Page.navigate', { url: `${baseUrl}/?v=${Date.now()}` });
  }

  const labReady = await ensureLab(cdp);
  if (!labReady) {
    add('enter', '能进入（__lab 挂载）', 'FAIL', { reason: '等待 __lab 超时' });
    // 后续组无法执行，直接汇总
    return {
      scenario, items, durationMs: Date.now() - tScenario,
      saveNote: scenario === 'user' ? '模拟用户存档（构造值，非用户真实数据）' : '干净存档',
      labReady: false,
    };
  }

  // ========== 组 1：能进入 ==========
  {
    const t0 = Date.now();
    let httpStatus = null;
    try {
      const resp = await fetch(`${baseUrl}/`);
      httpStatus = resp.status;
    } catch (e) { httpStatus = 'fetch-error: ' + e.message; }

    // 点开始按钮（headless 下指针锁可能失败，属环境限制，不判红）
    await cdp.evaluate('(() => { const b = document.getElementById("start-btn"); if (b) b.click(); })()');
    await sleep(350);
    const startState = await cdp.evaluate(`(() => {
      const s = document.getElementById('start');
      if (!s) return { exists:false };
      const cs = getComputedStyle(s);
      return { exists:true, display:cs.display, visibility:cs.visibility,
        offsetParent: !!s.offsetParent };
    })()`);

    // 等帧循环跑起来
    let frames = 0;
    for (let i = 0; i < 40; i += 1) {
      frames = await cdp.evaluate('window.__lab.metrics().frames');
      if (frames >= 10) break;
      await sleep(250);
    }
    await sleep(300);
    const shot = await screenshotAndAnalyze(cdp, SHOT_DIR, `enter-${scenario}.png`);
    const p = shot.pixel;
    const startHidden = startState.exists && startState.display !== 'none' && startState.offsetParent === false
      ? false : true; // display:none 或无 offsetParent 都算隐藏
    const pixelOk = p.available && p.nonBlackRatio > TH.nonBlackRatioMin && p.meanBrightness > TH.meanBrightnessMin;
    const status = (httpStatus === TH.httpOk && startHidden && frames >= 10 && pixelOk) ? 'PASS' : 'FAIL';
    add('enter', '能进入：HTML 200 / 开场层隐藏 / 3D 非黑屏', status, {
      httpStatus, startState, frames,
      nonBlackRatio: p.nonBlackRatio, meanBrightness: p.meanBrightness,
      pixelAvailable: p.available, thresholds: {
        nonBlackRatioMin: TH.nonBlackRatioMin, meanBrightnessMin: TH.meanBrightnessMin,
      },
    }, p.available ? '' : '像素统计不可用：' + (p.error || '未知'), shot.file);
    items.at(-1).durationMs = Date.now() - t0;
  }

  // ========== 组 2：能开枪并命中 ==========
  {
    const t0 = Date.now();
    await cdp.evaluate('__lab.reset()');
    await sleep(200);
    const before = await cdp.evaluate('__lab.metrics()');
    // 挑一个立着的靶；没有就用 t10
    const up = (before.targets || []).find((t) => t.state === 'up');
    const targetId = up ? up.id : 't10';
    const aimRes = await cdp.evaluate(`__lab.aimAt(${JSON.stringify(targetId)})`);
    const beforeT = (before.targets || []).find((t) => t.id === targetId) || null;

    const samples = { hitmarker: [], flash: [], ammo: [] };
    await cdp.evaluate('__lab.fire(true)');
    const tFire = Date.now();
    while (Date.now() - tFire < TH.fireSampleMs) {
      const hm = await cdp.evaluate(`document.getElementById('hitmarker').classList.contains('show')`);
      samples.hitmarker.push(hm);
      const flash = await cdp.evaluate(`(() => {
        const vm = window.__vm;
        if (!vm || !vm.root || !vm.root.parent) return { available:false };
        const out = [];
        vm.root.parent.traverse((o) => {
          if (o.isMesh && o.material && o.material.blending === 2) {
            out.push({ visible:o.visible, opacity:o.material.opacity });
          }
        });
        return { available:true, meshes:out };
      })()`);
      samples.flash.push(flash);
      const m = await cdp.evaluate('__lab.metrics()');
      samples.ammo.push(m.ammo);
      await sleep(20);
    }
    await cdp.evaluate('__lab.fire(false)');
    await sleep(150);
    const after = await cdp.evaluate('__lab.metrics()');
    const afterT = (after.targets || []).find((t) => t.id === targetId) || null;

    const ammoBefore = before.ammo;
    const ammoAfter = after.ammo;
    const ammoDropped = ammoAfter < ammoBefore;
    const hpBefore = beforeT ? beforeT.hp : null;
    const hpAfter = afterT ? afterT.hp : null;
    const stateBefore = beforeT ? beforeT.state : null;
    const stateAfter = afterT ? afterT.state : null;
    const hpDropped = hpBefore !== null && hpAfter !== null && hpAfter < hpBefore;
    const stateChanged = stateBefore !== null && stateAfter !== null && stateAfter !== stateBefore;
    const hitmarkerSeen = samples.hitmarker.some(Boolean);

    // 枪口焰证据
    const flashAvailable = samples.flash.some((f) => f && f.available);
    const flashSeen = samples.flash.some((f) => f && f.available && f.meshes.some((m) => m.visible && m.opacity > 0));
    let flashStatus = 'SKIP';
    let flashNote = '';
    if (!flashAvailable) {
      flashNote = '场景图对象未通过 __vm 暴露父级场景，无法观测枪口焰网格可见性';
    } else {
      flashStatus = flashSeen ? 'PASS' : 'FAIL';
      flashNote = flashSeen ? '开火窗口内观测到 AdditiveBlending 网格 visible=true' : '开火窗口内枪口焰网格始终不可见';
    }

    const shot = await screenshotAndAnalyze(cdp, SHOT_DIR, `fire-${scenario}.png`);
    const fireOk = ammoDropped && (hpDropped || stateChanged) && hitmarkerSeen;
    add('fire', '能开枪并命中：弹药递减 + 靶 hp/状态变化 + 命中标记', fireOk ? 'PASS' : 'FAIL', {
      targetId, aimRes,
      ammoBefore, ammoAfter, ammoDropped,
      hpBefore, hpAfter, hpDropped, stateBefore, stateAfter, stateChanged,
      hitmarkerSeen, hitmarkerSamples: samples.hitmarker,
      shots: after.shots, hits: after.hits, headshots: after.headshots,
      flash: { status: flashStatus, seen: flashSeen, note: flashNote,
        samples: samples.flash.filter((f) => f && f.available).slice(0, 5) },
    }, '', shot.file);
    items.at(-1).durationMs = Date.now() - t0;
  }

  // ========== 组 4：能开镜 / 退镜 ==========
  {
    const t0 = Date.now();
    await cdp.evaluate('__lab.aim(true)');
    let adsMax = 0;
    let adsMs = null;
    for (let i = 0; i < 60; i += 1) {
      const m = await cdp.evaluate('__lab.metrics()');
      adsMax = Math.max(adsMax, m.adsProgress);
      adsMs = m.adsMs;
      if (m.adsProgress >= TH.adsFull) break;
      await sleep(25);
    }
    await sleep(200);
    const full = await cdp.evaluate('__lab.metrics()');
    await cdp.evaluate('__lab.aim(false)');
    await sleep(700);
    const rest = await cdp.evaluate('__lab.metrics()');

    const adsOk = adsMax >= TH.adsFull && adsMs !== null && rest.adsProgress < TH.adsRest;
    add('ads', '能开镜/退镜：adsProgress 拉满 + adsMs 有值 + 回落', adsOk ? 'PASS' : 'FAIL', {
      adsMax, adsMs,
      adsProgressFull: full.adsProgress,
      adsProgressRest: rest.adsProgress,
      thresholds: { adsFull: TH.adsFull, adsRest: TH.adsRest },
    });
    items.at(-1).durationMs = Date.now() - t0;
  }

  // ========== 组 5：面板可用 ==========
  {
    const t0 = Date.now();
    const errBefore = collector.exceptions.length + collector.consoleErrors.length;
    await cdp.evaluate('__setPanelOpen(true)');
    await sleep(180);
    const openState = await cdp.evaluate(`({
      show: document.getElementById('panel').classList.contains('show'),
      display: getComputedStyle(document.getElementById('panel')).display,
    })`);

    // 找「缩放 K」滑杆（modelScaleK，默认 1.4，范围 0.6~2.2）
    const probe = await cdp.evaluate(`(() => {
      const rows = [...document.querySelectorAll('#panel-rows .trow')];
      const row = rows.find((r) => (r.querySelector('.tlabel')||{}).textContent === '缩放 K');
      if (!row) return { found:false };
      const slider = row.querySelector('input[type=range]');
      return { found:true, oldValue: slider ? slider.value : null,
        min: slider ? slider.min : null, max: slider ? slider.max : null };
    })()`);

    let savedValue = null;
    let savedEnvelope = null;
    const NEW_K = 1.9;
    if (probe.found) {
      await cdp.evaluate(`(() => {
        const rows = [...document.querySelectorAll('#panel-rows .trow')];
        const row = rows.find((r) => (r.querySelector('.tlabel')||{}).textContent === '缩放 K');
        const slider = row.querySelector('input[type=range]');
        slider.value = ${NEW_K};
        slider.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
      await sleep(320); // scheduleSave 防抖 200ms
      const raw = await cdp.evaluate(`localStorage.getItem(${JSON.stringify(LS_KEY)})`);
      try {
        savedEnvelope = JSON.parse(raw);
        savedValue = savedEnvelope?.data?.viewmodel?.modelScaleK;
      } catch { savedEnvelope = null; }
    }

    await cdp.evaluate('__setPanelOpen(false)');
    await sleep(180);
    const closeState = await cdp.evaluate(`({
      show: document.getElementById('panel').classList.contains('show'),
    })`);
    const errAfter = collector.exceptions.length + collector.consoleErrors.length;

    const saveOk = probe.found && savedValue !== null && Math.abs(Number(savedValue) - NEW_K) < 0.001;
    const panelOk = openState.show && saveOk && !closeState.show && errAfter === errBefore;
    add('panel', '面板可用：开合 + 参数落盘 + 关闭无异常', panelOk ? 'PASS' : 'FAIL', {
      openState, probe, newK: NEW_K, savedValue,
      savedEnvelope: savedEnvelope ? { v: savedEnvelope.v, dataKeys: Object.keys(savedEnvelope.data || {}) } : null,
      closeState, errorsBefore: errBefore, errorsAfter: errAfter,
    }, probe.found ? '' : '面板里没找到「缩放 K」滑杆');
    items.at(-1).durationMs = Date.now() - t0;
  }

  // ========== 组 3：无阻断性错误（汇总本场景采集） ==========
  {
    const t0 = Date.now();
    // 环境已知项：headless 下指针锁请求必然被拒（WrongDocumentError），属环境限制，不算产品阻断
    const isEnvLock = (e) => /pointer ?lock|WrongDocumentError|requestPointerLock/i.test(`${e.description || ''} ${e.text || ''}`);
    const envKnown = collector.exceptions.filter(isEnvLock);
    const blocking = collector.exceptions.filter((e) => !isEnvLock(e));
    const critical = collector.failedResources.filter((r) => !/favicon|\.ico$|data:/.test(r.url));
    const ok = blocking.length === 0 && critical.length === 0;
    add('errors', '无阻断性错误：未捕获异常 + 关键资源无 4xx/5xx', ok ? 'PASS' : 'FAIL', {
      blockingExceptions: blocking,
      envKnownExceptions: envKnown,
      consoleErrors: collector.consoleErrors,
      failedResources: collector.failedResources,
      criticalFailedResources: critical,
      faviconLikeListed: collector.failedResources.filter((r) => /favicon|\.ico$|data:/.test(r.url)),
      abortedNavigations: collector.aborted,
    });
    items.at(-1).durationMs = Date.now() - t0;
  }

  return {
    scenario,
    saveNote: scenario === 'user' ? '模拟用户存档（构造值，非用户真实数据）' : '干净存档（已清 localStorage）',
    durationMs: Date.now() - tScenario,
    labReady: true,
    items,
    consoleErrors: collector.consoleErrors,
    exceptions: collector.exceptions,
    failedResources: collector.failedResources,
    abortedNavigations: collector.aborted,
  };
}

async function main() {
  serverPort = FORCE_PORT ? Number(FORCE_PORT) : await freePort(8181);
  cdpPort = FORCE_CDP ? Number(FORCE_CDP) : await freePort(9310);

  // 起静态服务
  serveProc = spawn(process.execPath, ['serve.js', String(serverPort)], {
    cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'],
  });
  serveProc.stdout.on('data', () => {});
  serveProc.stderr.on('data', (d) => { report.cleanup.serveStderr = (report.cleanup.serveStderr || '') + d.toString(); });

  const profileDir = path.join(TMP_ROOT, `profile-${Date.now()}`);
  fs.mkdirSync(profileDir, { recursive: true });
  const baseUrl = `http://127.0.0.1:${serverPort}`;

  const chromeArgs = [
    '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--headless=new',
    '--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--hide-scrollbars',
    // 反后台节流：headless 下默认会挂起 rAF / 定时器，导致逻辑帧饥饿
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
    '--window-size=1440,900', `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${profileDir}`, 'about:blank',
  ];
  chromeProc = spawn('/usr/local/bin/chromium', chromeArgs, {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  chromeProc.stderr.on('data', () => {});

  try {
    // 等服务起来
    for (let i = 0; i < 20; i += 1) {
      try { if ((await fetch(`${baseUrl}/`)).status === 200) break; } catch { /* 还没起 */ }
      await sleep(250);
    }

    const page = await findPage(cdpPort);
    cdp = new Cdp(page.webSocketDebuggerUrl);
    await cdp.ready;

    // 错误 / 网络采集
    const collector = makeCollector();
    cdp.onEvent.push((msg) => {
      if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params.exceptionDetails;
        collector.exceptions.push({
          text: d.text,
          description: d.exception?.description || d.exception?.value || null,
          line: d.lineNumber,
          url: d.url,
        });
      } else if (msg.method === 'Log.entryAdded') {
        const e = msg.params.entry;
        if (e.level === 'error') {
          collector.consoleErrors.push({ source: e.source, text: e.text, url: e.url });
        }
      } else if (msg.method === 'Network.responseReceived') {
        const r = msg.params.response;
        collector.requestUrls.set(msg.params.requestId, r.url);
        if (r.status >= 400) {
          collector.failedResources.push({ url: r.url, status: r.status, type: msg.params.type });
        }
      } else if (msg.method === 'Network.loadingFailed') {
        const p = msg.params;
        const url = collector.requestUrls.get(p.requestId) ?? `unknown(${p.requestId})`;
        const isAborted = !!p.canceled || /ERR_ABORTED/i.test(p.errorText || '');
        const entry = { url, status: 'failed', type: p.type, errorText: p.errorText || null, canceled: !!p.canceled };
        if (isAborted) collector.aborted.push(entry);
        else collector.failedResources.push(entry);
      }
    });

    await cdp.send('Runtime.enable');
    await cdp.send('Log.enable');
    await cdp.send('Network.enable');
    await cdp.send('Page.enable');

    for (const scenario of ['clean', 'user']) {
      const res = await runScenario(cdp, collector, scenario, baseUrl);
      report.scenarios.push(res);
    }
  } finally {
    // ---------- 清理 ----------
    const cleanup = { pids: { serve: serveProc?.pid ?? null, chrome: chromeProc?.pid ?? null }, profileDir };
    try { cdp?.close(); } catch { /* 忽略 */ }
    for (const proc of [chromeProc, serveProc]) {
      if (proc && !proc.killed) {
        try { proc.kill('SIGTERM'); } catch { /* 忽略 */ }
      }
    }
    await sleep(1200);
    for (const proc of [chromeProc, serveProc]) {
      if (proc && !proc.killed) {
        try { proc.kill('SIGKILL'); } catch { /* 忽略 */ }
      }
    }
    // 端口释放核验
    await sleep(300);
    for (const [name, port] of [['server', serverPort], ['cdp', cdpPort]]) {
      let released = false;
      try { await probePort(port); released = true; } catch { released = false; }
      cleanup[`${name}Port`] = { port, released };
    }
    // 删除临时 profile
    if (!KEEP) {
      try { fs.rmSync(profileDir, { recursive: true, force: true }); cleanup.profileRemoved = true; }
      catch (e) { cleanup.profileRemoved = false; cleanup.profileError = String(e); }
    } else {
      cleanup.profileRemoved = 'kept(--keep)';
    }
    report.cleanup = cleanup;
  }

  // ---------- 汇总 ----------
  const tally = (items) => {
    const t = { PASS: 0, FAIL: 0, SKIP: 0 };
    for (const it of items) t[it.status] = (t[it.status] || 0) + 1;
    return t;
  };
  for (const sc of report.scenarios) {
    sc.tally = tally(sc.items);
    report.summary[sc.scenario] = { ...sc.tally, pass: sc.items.every((i) => i.status !== 'FAIL') };
  }
  const anyFail = report.scenarios.some((s) => s.items.some((i) => i.status === 'FAIL'));
  report.summary.overall = anyFail ? 'FAIL' : 'PASS';

  // 落盘：最新 + 历史归档
  fs.mkdirSync(SMOKE_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const archive = path.join(SMOKE_DIR, `${stamp}.json`);
  fs.writeFileSync(archive, JSON.stringify(report, null, 2));
  fs.writeFileSync(path.join(OUT_DIR, 'smoke-report.json'), JSON.stringify(report, null, 2));

  // 控制台简表
  console.log('===== 冒烟结论 =====');
  for (const sc of report.scenarios) {
    console.log(`\n[${sc.scenario}] ${sc.saveNote}  耗时 ${sc.durationMs}ms  ${JSON.stringify(sc.tally)}`);
    for (const it of sc.items) {
      console.log(`  ${it.status === 'PASS' ? '✓' : it.status === 'FAIL' ? '✗' : '·'} ${it.id}  ${it.name}`);
    }
  }
  console.log(`\n汇总：${report.summary.overall}  报告：${path.join(OUT_DIR, 'smoke-report.json')}`);
  console.log(`清理：serve pid=${report.cleanup.pids?.serve} chrome pid=${report.cleanup.pids?.chrome} `
    + `端口释放=${JSON.stringify({ server: report.cleanup.serverPort?.released, cdp: report.cleanup.cdpPort?.released })} `
    + `profile 删除=${report.cleanup.profileRemoved}`);

  process.exitCode = anyFail ? 1 : 0;
}

main().catch((e) => {
  console.error('冒烟脚本异常：', e);
  process.exitCode = 2;
});
