/**
 * 实时摆位面板：拖动滑杆 / 敲数字即时回填 cfg，不刷新、不重建几何材质。
 * 参数命名沿用现有 URL query：k / hipx hipy hipz / hipP hipYaw hipR /
 * adsx adsy adsz / vmfov / arms；手臂新增 ax ay az / as / ap ayaw ar。
 * 旋转在面板里按度显示，cfg 内部仍存弧度。
 */

const DEG = 180 / Math.PI;

// 描述符：path 指向 cfg；key 为 URL 参数名；deg=true 时按度换算；type:'check' 为开关
const GROUPS = [
  {
    title: '开关',
    items: [
      { label: '显示手臂', key: 'arms', path: ['viewmodel', 'showArms'], def: false, type: 'check' },
      { label: '调试行', key: 'dbg', path: ['viewmodel', 'showDbg'], def: false, type: 'check' },
    ],
  },
  {
    title: '枪身缩放',
    items: [
      { label: '缩放 K', key: 'k', path: ['viewmodel', 'modelScaleK'], min: 0.6, max: 2.2, step: 0.01, def: 1.4 },
      { label: '视角 FOV', key: 'vmfov', path: ['viewmodel', 'vmFov'], min: 30, max: 90, step: 1, def: 60 },
    ],
  },
  {
    title: '腰射位置',
    items: [
      { label: 'X', key: 'hipx', path: ['viewmodel', 'hipPos', 0], min: -0.3, max: 0.3, step: 0.005, def: 0.13 },
      { label: 'Y', key: 'hipy', path: ['viewmodel', 'hipPos', 1], min: -0.35, max: 0.1, step: 0.005, def: -0.16 },
      { label: 'Z', key: 'hipz', path: ['viewmodel', 'hipPos', 2], min: -0.9, max: -0.1, step: 0.005, def: -0.8 },
    ],
  },
  {
    title: '腰射旋转（度）',
    items: [
      { label: '俯仰 P', key: 'hipP', path: ['viewmodel', 'hipRot', 0], min: -25, max: 25, step: 0.5, deg: true, def: 4 },
      { label: '偏航 Y', key: 'hipYaw', path: ['viewmodel', 'hipRot', 1], min: -25, max: 25, step: 0.5, deg: true, def: 10 },
      { label: '横滚 R', key: 'hipR', path: ['viewmodel', 'hipRot', 2], min: -25, max: 25, step: 0.5, deg: true, def: -9 },
    ],
  },
  {
    title: '开镜位置',
    items: [
      { label: 'X', key: 'adsx', path: ['viewmodel', 'adsPos', 0], min: -0.15, max: 0.15, step: 0.002, def: 0 },
      { label: 'Y', key: 'adsy', path: ['viewmodel', 'adsPos', 1], min: -0.2, max: 0.1, step: 0.002, def: 0 },
      { label: 'Z', key: 'adsz', path: ['viewmodel', 'adsPos', 2], min: -1.3, max: -0.2, step: 0.005, def: -1.15 },
    ],
  },
  {
    title: '开镜旋转（度）',
    items: [
      { label: '俯仰 P', key: 'adsP', path: ['viewmodel', 'adsRot', 0], min: -25, max: 25, step: 0.5, deg: true, def: 0 },
      { label: '偏航 Y', key: 'adsYaw', path: ['viewmodel', 'adsRot', 1], min: -25, max: 25, step: 0.5, deg: true, def: 0 },
      { label: '横滚 R', key: 'adsR', path: ['viewmodel', 'adsRot', 2], min: -25, max: 25, step: 0.5, deg: true, def: 0 },
    ],
  },
  {
    title: '手臂偏移',
    items: [
      { label: 'X', key: 'ax', path: ['viewmodel', 'armsOffset', 0], min: -0.3, max: 0.3, step: 0.005, def: 0 },
      { label: 'Y', key: 'ay', path: ['viewmodel', 'armsOffset', 1], min: -0.3, max: 0.3, step: 0.005, def: 0 },
      { label: 'Z', key: 'az', path: ['viewmodel', 'armsOffset', 2], min: -0.3, max: 0.3, step: 0.005, def: 0 },
    ],
  },
  {
    title: '手臂缩放 / 旋转',
    items: [
      { label: '手臂缩放', key: 'as', path: ['viewmodel', 'armsScale'], min: 0.5, max: 1.8, step: 0.01, def: 1 },
      { label: '手臂俯仰', key: 'ap', path: ['viewmodel', 'armsRot', 0], min: -30, max: 30, step: 0.5, deg: true, def: 0 },
      { label: '手臂偏航', key: 'ayaw', path: ['viewmodel', 'armsRot', 1], min: -30, max: 30, step: 0.5, deg: true, def: 0 },
      { label: '手臂横滚', key: 'ar', path: ['viewmodel', 'armsRot', 2], min: -30, max: 30, step: 0.5, deg: true, def: 0 },
    ],
  },
  {
    title: '靶子击倒',
    items: [
      { label: '致死血量', key: 'thp', path: ['range', 'down', 'hp'], min: 20, max: 300, step: 5, def: 100 },
      { label: '翻倒 ms', key: 'tfall', path: ['range', 'down', 'fallMs'], min: 100, max: 1000, step: 20, def: 350 },
      { label: '倒地保持 ms', key: 'tdown', path: ['range', 'down', 'downMs'], min: 0, max: 10000, step: 200, def: 4000 },
      { label: '起身 ms', key: 'tstand', path: ['range', 'down', 'standUpMs'], min: 100, max: 2000, step: 20, def: 600 },
      { label: '翻倒角度°', key: 'tangle', path: ['range', 'down', 'fallAngleDeg'], min: 0, max: 120, step: 5, def: 90 },
    ],
  },
];

const get = (obj, path) => path.reduce((o, k) => o[k], obj);
const set = (obj, path, v) => {
  const parent = path.slice(0, -1).reduce((o, k) => o[k], obj);
  parent[path[path.length - 1]] = v;
};

let cfg = null;
let pristine = null;

function readVal(d) {
  const v = get(cfg, d.path);
  if (d.type === 'check') return !!v;
  return d.deg ? v * DEG : v;
}
function writeVal(d, raw) {
  if (d.type === 'check') {
    set(cfg, d.path, !!raw);
    if (d.key === 'dbg' && window.__setDbg) window.__setDbg(!!raw);
    return;
  }
  const v = Number(raw);
  if (Number.isNaN(v)) return;
  set(cfg, d.path, d.deg ? v / DEG : v);
}
function isDefault(d) {
  const cur = readVal(d);
  if (d.type === 'check') return cur === d.def;
  return Math.abs(cur - d.def) < (d.step || 0.01) * 0.5;
}
/** URL 显式带过的参数以 URL 为准，面板控件置灰，只如实反映生效值 */
const urlLocked = (d) => !!(window.__urlKeys && window.__urlKeys.has(d.key));

function checkRow(d) {
  const row = document.createElement('div');
  row.className = 'trow';
  const locked = urlLocked(d);
  const val = readVal(d);
  row.innerHTML = `
    <div class="trow-head">
      <span class="tlabel">${d.label}</span>
      <label class="tcheck"><input type="checkbox" ${val ? 'checked' : ''} ${locked ? 'disabled' : ''} /></label>
      <span class="tval">${val ? '开' : '关'}</span>
      <span class="tdef">默认 ${d.def ? '开' : '关'}</span>
      <button class="treset" title="回默认" ${locked ? 'disabled' : ''}>↺</button>
    </div>`;
  const box = row.querySelector('input[type=checkbox]');
  const valEl = row.querySelector('.tval');
  const reset = row.querySelector('.treset');
  const sync = () => {
    const v = readVal(d);
    box.checked = v;
    valEl.textContent = v ? '开' : '关';
    row.classList.toggle('nondef', !isDefault(d));
  };
  box.addEventListener('change', () => { writeVal(d, box.checked); sync(); });
  reset.addEventListener('click', () => { writeVal(d, d.def); sync(); });
  sync();
  return row;
}

function numRow(d) {
  const row = document.createElement('div');
  row.className = 'trow';
  const locked = urlLocked(d);
  const val = readVal(d);
  row.innerHTML = `
    <div class="trow-head">
      <span class="tlabel">${d.label}</span>
      <span class="tval"><input type="number" step="${d.step}" min="${d.min}" max="${d.max}" value="${(+val).toFixed(3)}" ${locked ? 'disabled' : ''} /></span>
      <span class="tdef">默认 ${(+d.def).toFixed(3)}</span>
      <button class="treset" title="回默认" ${locked ? 'disabled' : ''}>↺</button>
    </div>
    <input type="range" min="${d.min}" max="${d.max}" step="${d.step}" value="${(+val).toFixed(4)}" ${locked ? 'disabled' : ''} />`;

  const slider = row.querySelector('input[type=range]');
  const num = row.querySelector('input[type=number]');
  const reset = row.querySelector('.treset');

  const sync = () => {
    const v = readVal(d);
    slider.value = v;
    num.value = (+v).toFixed(3);
    row.classList.toggle('nondef', !isDefault(d));
  };
  slider.addEventListener('input', () => { writeVal(d, slider.value); sync(); });
  num.addEventListener('input', () => { writeVal(d, num.value); sync(); });
  num.addEventListener('blur', sync);
  reset.addEventListener('click', () => { set(cfg, d.path, d.deg ? d.def / DEG : d.def); sync(); });
  sync();
  return row;
}

function rowEl(d) {
  return d.type === 'check' ? checkRow(d) : numRow(d);
}

function build() {
  const box = document.getElementById('panel-rows');
  box.innerHTML = '';
  for (const g of GROUPS) {
    const title = document.createElement('div');
    title.className = 'tgroup';
    title.textContent = g.title;
    box.appendChild(title);
    for (const d of g.items) box.appendChild(rowEl(d));
  }

  // 导出区
  const exp = document.createElement('div');
  exp.className = 'texport';
  exp.innerHTML = `
    <div class="tgroup">导出当前摆位</div>
    <div class="tbtns">
      <button id="exp-url">复制 URL 参数</button>
      <button id="exp-json">复制 JSON 片段</button>
      <button id="exp-save">落地 JSON 文件</button>
    </div>
    <textarea id="exp-out" rows="7" spellcheck="false"></textarea>
    <div class="thint">URL 只带非默认值；JSON 片段含 viewmodel 段与 range.down 段，可直接写回 config/weapon.config.json。旋转 JSON 内为弧度。</div>`;
  box.appendChild(exp);

  document.getElementById('exp-url').addEventListener('click', () => { const e = finalizeExport(); copyText(e.url); });
  document.getElementById('exp-json').addEventListener('click', () => { const e = finalizeExport(); copyText(e.json); });
  document.getElementById('exp-save').addEventListener('click', saveFile);
}

function allDescriptors() { return GROUPS.flat((g) => g.items); }

function buildUrl() {
  const q = new URLSearchParams();
  for (const d of allDescriptors()) {
    if (d.type === 'check') {
      if (readVal(d)) q.set(d.key, '1');
    } else if (!isDefault(d)) {
      q.set(d.key, (+readVal(d)).toFixed(4));
    }
  }
  const s = q.toString();
  return s ? `?${s}` : '（全部为默认值，无需参数）';
}

function assignPath(obj, path, v) {
  let o = obj;
  for (let i = 0; i < path.length - 1; i += 1) {
    const k = path[i];
    o[k] = o[k] || {};
    o = o[k];
  }
  o[path[path.length - 1]] = v;
}
const roundNum = (v) => (typeof v === 'number' ? +v.toFixed(4) : v);

function buildJson() {
  const out = {};
  for (const d of allDescriptors()) {
    const raw = get(cfg, d.path);
    assignPath(out, d.path, d.type === 'check' ? !!raw : roundNum(raw));
  }
  return JSON.stringify(out, null, 2);
}

/** 汇总最近一次导出，供脚本读取；URL/JSON 各自纯函数，不互相回写 */
function finalizeExport() {
  const url = buildUrl();
  const json = buildJson();
  window.__lastPanelExport = { url, json };
  return { url, json };
}

async function copyText(text) {
  const ta = document.getElementById('exp-out');
  ta.value = text;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    ta.select(); document.execCommand('copy');
  }
}

function saveFile() {
  const { json } = finalizeExport();
  const blob = new Blob([json], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'panel-export.json';
  a.click();
  URL.revokeObjectURL(a.href);
}

// 等 main 把 cfg 挂上来；默认值从原始 config 拉一份做对照
const wait = setInterval(async () => {
  if (window.__tuning) {
    clearInterval(wait);
    cfg = window.__tuning;
    try { pristine = await fetch('./config/weapon.config.json').then((r) => r.json()); } catch { pristine = null; }
    build();
  }
}, 60);
setTimeout(() => clearInterval(wait), 12000);

// P 开关面板；URL ?panel=1 开场即展开
addEventListener('keydown', (e) => {
  if (e.code === 'KeyP') document.getElementById('panel').classList.toggle('show');
});
if (new URLSearchParams(location.search).get('panel') === '1') {
  document.getElementById('panel').classList.add('show');
}

// 开场层（沿用既有行为）
const start = document.getElementById('start');
const btn = document.getElementById('start-btn');
function enter() {
  start.style.display = 'none';
  document.getElementById('view').requestPointerLock();
  if (window.__initAudio) window.__initAudio();
}
btn.addEventListener('click', (e) => { e.stopPropagation(); enter(); });
start.addEventListener('click', enter);
