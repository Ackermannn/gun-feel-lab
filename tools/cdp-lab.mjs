#!/usr/bin/env node
/**
 * 真机验收：走 CDP 驱动 gun-feel-lab（不需要指针锁，也不依赖人手）
 *
 * 用法：
 *   1) 起服务      node serve.js 8080
 *   2) 起浏览器    msedge --remote-debugging-port=9223 --user-data-dir=<临时目录> http://127.0.0.1:8080/
 *   3) 跑验收      node tools/cdp-lab.mjs [port]
 *
 * 依赖页面里的 window.__lab（src/main.js 暴露的验收接口）。
 * 产出：metrics/cdp-report.json + metrics/shots/*.png
 */
import fs from 'node:fs';
import path from 'node:path';

const CDP = Number(process.argv[2] || 9223);
const OUT = path.resolve('metrics');
const SHOTS = path.join(OUT, 'shots');
fs.mkdirSync(SHOTS, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function pickTarget() {
  for (let i = 0; i < 40; i += 1) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${CDP}/json/list`)).json();
      const page = list.find((t) => t.type === 'page' && /127\.0\.0\.1:8080|localhost:8080/.test(t.url));
      if (page) return page;
    } catch { /* 浏览器还没起 */ }
    await sleep(500);
  }
  throw new Error(`没找到 :${CDP} 上的靶场页面，先确认浏览器带着 --remote-debugging-port 起来了`);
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
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || '页面内报错');
  return r.result.value;
}

async function shot(name) {
  const r = await cdp.send('Page.captureScreenshot', { format: 'png' });
  const file = path.join(SHOTS, name);
  fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
  return path.relative(OUT, file).split(path.sep).join('/');
}

// 先刷一版干净的页面（不带调试参数），等模型加载
await cdp.send('Page.navigate', { url: `http://127.0.0.1:8080/?v=${Date.now()}` });
for (let i = 0; i < 60; i += 1) {
  if (await evaluate('typeof window.__lab === "object"')) break;
  await sleep(500);
}
if (!(await evaluate('typeof window.__lab === "object"'))) throw new Error('window.__lab 没挂上：看 console 有没有 glb/WebGL 报错');

// 真实鼠标点击一次（AudioContext 必须有用户手势才能跑起来）
const size = await evaluate('({ w: innerWidth, h: innerHeight })');
await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: size.w / 2, y: size.h / 2, button: 'left', clickCount: 1 });
await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: size.w / 2, y: size.h / 2, button: 'left', clickCount: 1 });
await evaluate('window.__initAudio && window.__initAudio()');
await evaluate('(() => { const s = document.getElementById("start"); if (s) s.style.display = "none"; })()');
await sleep(200);

const report = { when: new Date().toISOString(), url: page.url };

// ---- 1. 静态指标 + 腰射截图 ----
await evaluate('__lab.reset()');
await sleep(1200);
report.baseline = await evaluate('__lab.metrics()');
report.shots = [await shot('01-hip.png')];

// ---- 2. 开镜：对准 10m 胸靶，量 adsMs ----
report.aim = await evaluate('__lab.aimAt("t10")');
await evaluate('__lab.aim(true)');
let ads = null;
for (let i = 0; i < 40; i += 1) {
  ads = await evaluate('__lab.metrics()');
  if (ads.adsProgress > 0.999) break;
  await sleep(25);
}
await sleep(150);
report.ads = await evaluate('__lab.metrics()');
report.shots.push(await shot('02-ads.png'));

// ---- 3. 三秒连打：量 shots / hits / ttkMs；中途抓一张开枪瞬间 ----
await evaluate('__lab.reset(); __lab.fire(true)');
await sleep(1100);
report.shots.push(await shot('03-firing.png'));
await sleep(1900);
await evaluate('__lab.fire(false)');
await sleep(120);
report.burst3s = await evaluate('__lab.metrics()');
await sleep(2600); // 等自动换弹走完
report.afterReload = await evaluate('__lab.metrics()');

// ---- 4. 移动 / 冲刺：量一秒位移，再看减速回落 ----
await evaluate('__lab.aim(false)');
await sleep(700);
const before = await evaluate('__lab.view()');
await evaluate('__lab.key("KeyW", true)');
await sleep(1000);
const walk = await evaluate('__lab.view()');
await evaluate('__lab.key("ShiftLeft", true)');
await sleep(1000);
const sprint = await evaluate('__lab.view()');
report.shots.push(await shot('04-sprint.png'));
await evaluate('__lab.key("ShiftLeft", false); __lab.key("KeyW", false)');
await sleep(150);
const coast = await evaluate('__lab.view()');
await sleep(1200);
const stopped = await evaluate('__lab.view()');

const dist = (a, b) => Number(Math.hypot(a.x - b.x, a.z - b.z).toFixed(2));
report.movement = {
  walkDistPerSec: dist(before, walk),
  sprintDistPerSec: dist(walk, sprint),
  speed01AtSprint: sprint.speed01,
  speed01After150ms: coast.speed01,
  speed01AfterStop: stopped.speed01,
  trail: { before, walk, sprint, coast, stopped },
};

// ---- 5. 音频上下文状态（只能证明链路活着，听感得人来）----
report.audio = await evaluate('__lab.metrics().audio');

report.console = await evaluate('(window.__errors || []).slice(-8)');
fs.writeFileSync(path.join(OUT, 'cdp-report.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
cdp.close();
