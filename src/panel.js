/**
 * 实时摆位面板：拖动滑杆 / 敲数字即时回填 cfg，不刷新、不重建几何材质。
 * 参数命名沿用现有 URL query：k / hipx hipy hipz / hipP hipYaw hipR /
 * adsx adsy / eyeRelief / vmfov / arms；手臂新增 ax ay az / as / ap ayaw ar。
 * 旋转在面板里按度显示，cfg 内部仍存弧度。
 */

const DEG = 180 / Math.PI;

export const LS_KEY = 'gunfeel.panel.v1';

// 描述符：path 指向 cfg；key 为 URL 参数名；deg=true 时按度换算；type:'check' 为开关
export const GROUPS = [
  {
    title: '开关',
    items: [
      { label: '显示手臂', key: 'arms', aliases: ['showArms'], path: ['viewmodel', 'showArms'], def: false, type: 'check' },
      { label: '调试行', key: 'dbg', path: ['viewmodel', 'showDbg'], def: false, type: 'check' },
      { label: '瞄准触发', key: 'adsmode', path: ['adsMode'], type: 'select', options: ['hold', 'toggle'], optionLabels: { hold: '按住右键瞄准', toggle: '点击切换瞄准' }, def: 'hold' },
      { label: '开镜预览', key: 'adsPreview', path: ['adsPreview'], type: 'check', exclusive: 'preview', def: false },
      { label: '腰射预览', key: 'hipPreview', path: ['hipPreview'], type: 'check', exclusive: 'preview', def: false },
      { label: '冲刺预览', key: 'sprintpreview', path: ['sprintPreview'], type: 'check', exclusive: 'preview', def: false, hint: '仅预览姿态，不改速度与散布' },
    ],
  },
  {
    title: '场景灯光',
    items: [
      { label: '环境光强度', key: 'amb', path: ['scene', 'ambient'], min: 0, max: 24, step: 0.5, def: 6, hint: '0 = 原始暗档（地面 18.5）；默认 6（地面 27.2）；只提世界漫反射，不影响枪身视角光；超过 20 会过曝' },
    ],
  },
  {
    title: '枪身缩放',
    items: [
      { label: '缩放 K', key: 'k', path: ['viewmodel', 'modelScaleK'], min: 0.6, max: 3.0, step: 0.01, def: 1.4 },
      { label: '视角 FOV', key: 'vmfov', path: ['viewmodel', 'vmFov'], min: 30, max: 120, step: 1, def: 60 },
    ],
  },
  {
    title: '腰射位置',
    items: [
      { label: 'X', key: 'hipx', path: ['viewmodel', 'hipPos', 0], min: -0.6, max: 0.6, step: 0.005, def: 0.13 },
      { label: 'Y', key: 'hipy', path: ['viewmodel', 'hipPos', 1], min: -0.6, max: 0.6, step: 0.005, def: -0.16 },
      { label: 'Z', key: 'hipz', path: ['viewmodel', 'hipPos', 2], min: -1.2, max: 0.2, step: 0.005, def: -0.8 },
    ],
  },
  {
    title: '腰射旋转（度）',
    items: [
      { label: '俯仰 P', key: 'hipP', path: ['viewmodel', 'hipRot', 0], min: -60, max: 60, step: 0.5, deg: true, def: 4, hint: '±60° 之外枪身出画' },
      { label: '偏航 Y', key: 'hipYaw', path: ['viewmodel', 'hipRot', 1], min: -60, max: 60, step: 0.5, deg: true, def: 10 },
      { label: '横滚 R', key: 'hipR', path: ['viewmodel', 'hipRot', 2], min: -60, max: 60, step: 0.5, deg: true, def: -9 },
    ],
  },
  {
    title: '瞄准模型位置',
    groupReset: true,
    items: [
      { label: '左右', key: 'adsx', path: ['viewmodel', 'adsPos', 0], min: -0.4, max: 0.4, step: 0.002, def: 0, hint: '数值变大往右移' },
      { label: '上下', key: 'adsy', path: ['viewmodel', 'adsPos', 1], min: -0.4, max: 0.4, step: 0.002, def: 0, hint: '数值变大往上移' },
      { label: '前后', key: 'eyeRelief', path: ['viewmodel', 'eyeRelief'], min: 0.03, max: 0.45, step: 0.005, def: 0.117, hint: '数值越小越贴近眼睛、视野越窄；小于 0.05 会穿模（枪怼脸）；0.117 时缺口约占屏宽 8%' },
    ],
  },
  {
    title: '开镜旋转（度）',
    items: [
      { label: '俯仰 P', key: 'adsP', path: ['viewmodel', 'adsRot', 0], min: -60, max: 60, step: 0.5, deg: true, def: 0, hint: '±60° 之外枪身出画' },
      { label: '偏航 Y', key: 'adsYaw', path: ['viewmodel', 'adsRot', 1], min: -60, max: 60, step: 0.5, deg: true, def: 0 },
      { label: '横滚 R', key: 'adsR', path: ['viewmodel', 'adsRot', 2], min: -60, max: 60, step: 0.5, deg: true, def: 0 },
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
      { label: '手臂缩放', key: 'as', path: ['viewmodel', 'armsScale'], min: 0.5, max: 2.0, step: 0.01, def: 1 },
      { label: '手臂俯仰', key: 'ap', path: ['viewmodel', 'armsRot', 0], min: -60, max: 60, step: 0.5, deg: true, def: 0, hint: '±60° 之外枪身出画' },
      { label: '手臂偏航', key: 'ayaw', path: ['viewmodel', 'armsRot', 1], min: -60, max: 60, step: 0.5, deg: true, def: 0 },
      { label: '手臂横滚', key: 'ar', path: ['viewmodel', 'armsRot', 2], min: -60, max: 60, step: 0.5, deg: true, def: 0 },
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
  {
    title: '相机视场',
    items: [
      { label: '腰射 FOV', key: 'hipFov', path: ['camera', 'hipFov'], min: 30, max: 120, step: 1, def: 90 },
      { label: '开镜 FOV', key: 'adsFov', path: ['camera', 'adsFov'], min: 30, max: 120, step: 1, def: 82 },
      { label: '开镜过渡 ms', key: 'adsMs', path: ['timing', 'adsMs'], min: 80, max: 600, step: 10, def: 240 },
    ],
  },
  {
    title: '晃动与呼吸',
    items: [
      { label: '位置 sway 增益', key: 'swayPosGain', path: ['viewmodel', 'swayPosGain'], min: 0, max: 200, step: 1, def: 90 },
      { label: '旋转 sway 增益', key: 'swayRotGain', path: ['viewmodel', 'swayRotGain'], min: 0, max: 100, step: 1, def: 14 },
      { label: '位置 sway 上限', key: 'maxSwayPos', path: ['viewmodel', 'maxSwayPos'], min: 0, max: 0.1, step: 0.005, def: 0.02 },
      { label: '旋转 sway 上限°', key: 'maxSwayRotDeg', path: ['viewmodel', 'maxSwayRotDeg'], min: 0, max: 10, step: 0.1, def: 1.2 },
      { label: '呼吸幅度', key: 'bobAmp', path: ['viewmodel', 'bobAmp'], min: 0, max: 0.05, step: 0.002, def: 0.012 },
      { label: '呼吸频率', key: 'bobFreq', path: ['viewmodel', 'bobFreq'], min: 0, max: 5, step: 0.1, def: 1.7 },
      { label: '开镜稳定系数', key: 'adsStabilityK', path: ['viewmodel', 'adsStabilityK'], min: 0, max: 2, step: 0.05, def: 1 },
    ],
  },
  {
    title: '后坐位移',
    items: [
      { label: '后坐位移', key: 'kickBack', path: ['viewmodel', 'kickBack'], min: 0, max: 0.2, step: 0.005, def: 0.035 },
      { label: '后坐旋转°', key: 'kickRotDeg', path: ['viewmodel', 'kickRotDeg'], min: 0, max: 10, step: 0.1, def: 2.4 },
    ],
  },
  {
    title: '冲刺姿态',
    items: [
      { label: '俯仰 P', key: 'sprintP', path: ['viewmodel', 'sprintRot', 0], min: -60, max: 60, step: 0.5, deg: true, def: 12.6, hint: '±60° 之外枪身出画' },
      { label: '偏航 Y', key: 'sprintYaw', path: ['viewmodel', 'sprintRot', 1], min: -60, max: 60, step: 0.5, deg: true, def: -31.5 },
      { label: '横滚 R', key: 'sprintR', path: ['viewmodel', 'sprintRot', 2], min: -60, max: 60, step: 0.5, deg: true, def: 5.7 },
    ],
  },
  {
    title: '枪身长度',
    items: [
      { label: '枪身长度', key: 'gunLength', path: ['viewmodel', 'gunLength'], min: 0.3, max: 1.5, step: 0.01, def: 0.75 },
    ],
  },
];

const get = (obj, path) => {
  if (!Array.isArray(path)) return undefined;
  let o = obj;
  for (const k of path) {
    if (o == null || typeof o !== 'object') return undefined;
    o = o[k];
  }
  return o;
};
const set = (obj, path, v) => {
  let o = obj;
  for (let i = 0; i < path.length - 1; i += 1) {
    const k = path[i];
    if (o[k] == null || typeof o[k] !== 'object') o[k] = {};
    o = o[k];
  }
  o[path[path.length - 1]] = v;
};

// ---------- localStorage 存档：版本信封 { v:1, data:{...} }，data 内为面板单位（角度存度） ----------
const SAVE_VERSION = 1;
export function readSaved() {
  let raw = null;
  try { raw = JSON.parse(localStorage.getItem(LS_KEY)); } catch { raw = null; }
  // 仅接受本版本信封；旧版无版本号结构、脏数据一律丢弃并清档
  if (raw && typeof raw === 'object' && raw.v === SAVE_VERSION && raw.data && typeof raw.data === 'object') {
    return raw.data;
  }
  try { localStorage.removeItem(LS_KEY); } catch { /* 忽略 */ }
  return {};
}
export function savedGet(saved, path) {
  let o = saved;
  for (const k of path) {
    if (o == null || typeof o !== 'object') return undefined;
    o = o[k];
  }
  return o;
}
export function savedHasPath(saved, path) { return savedGet(saved, path) !== undefined; }
function savedSet(saved, path, v) {
  let o = saved;
  for (let i = 0; i < path.length - 1; i += 1) {
    const k = path[i];
    if (o[k] == null || typeof o[k] !== 'object') o[k] = {};
    o = o[k];
  }
  o[path[path.length - 1]] = v;
}
/** 整份快照：统一走面板显示单位（角度为度），与读档换算口径一致 */
function snapshot() {
  const saved = {};
  for (const d of allDescriptors()) savedSet(saved, d.path, readVal(d));
  return saved;
}
function writeSaved() {
  try { localStorage.setItem(LS_KEY, JSON.stringify({ v: SAVE_VERSION, data: snapshot() })); } catch { /* 隐私模式等写不进就忽略 */ }
}
let saveTimer = null;
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(writeSaved, 200);
}

let cfg = null;
let pristine = null;
let saved = {};

function readVal(d) {
  const v = get(cfg, d.path);
  if (d.type === 'check') return !!v;
  if (d.type === 'select') return v ?? d.def;
  return d.deg ? v * DEG : v;
}
function writeVal(d, raw) {
  if (d.type === 'check') {
    set(cfg, d.path, !!raw);
    if (d.key === 'dbg' && window.__setDbg) window.__setDbg(!!raw);
    if (d.key === 'arms' && window.__setArmsVisible) window.__setArmsVisible(!!raw);
    return;
  }
  if (d.type === 'select') { set(cfg, d.path, raw); return; }
  const v = Number(raw);
  if (Number.isNaN(v)) return;
  set(cfg, d.path, d.deg ? v / DEG : v);
}
function isDefault(d) {
  const cur = readVal(d);
  if (d.type === 'check' || d.type === 'select') return cur === d.def;
  return Math.abs(cur - d.def) < (d.step || 0.01) * 0.5;
}
/** URL 显式带过的参数以 URL 为准，面板控件置灰，只如实反映生效值；别名同样视为锁定 */
const urlLocked = (d) => !!(window.__urlKeys && (window.__urlKeys.has(d.key) || (d.aliases || []).some((a) => window.__urlKeys.has(a))));
/** 来源：URL > 已保存(localStorage) > 默认(config) */
function sourceOf(d) {
  if (urlLocked(d)) return 'URL';
  if (savedHasPath(saved, d.path)) return '已保存';
  return '默认';
}
function paintSource(el, d) {
  const s = sourceOf(d);
  el.textContent = s;
  el.className = `tsrc src-${s === 'URL' ? 'url' : s === '已保存' ? 'saved' : 'def'}`;
}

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
      <span class="tsrc"></span>
      <button class="treset" title="回默认" ${locked ? 'disabled' : ''}>↺</button>
    </div>`;
  const box = row.querySelector('input[type=checkbox]');
  const valEl = row.querySelector('.tval');
  const reset = row.querySelector('.treset');
  const srcEl = row.querySelector('.tsrc');
  if (d.hint) {
    const hintEl = document.createElement('div');
    hintEl.className = 'thint';
    hintEl.textContent = d.hint;
    row.appendChild(hintEl);
  }
  const sync = () => {
    const v = readVal(d);
    box.checked = v;
    valEl.textContent = v ? '开' : '关';
    row.classList.toggle('nondef', !isDefault(d));
    paintSource(srcEl, d);
  };
  box.addEventListener('change', () => {
    writeVal(d, box.checked);
    if (d.exclusive && box.checked) {
      for (const other of allDescriptors().filter((x) => x.exclusive === d.exclusive && x !== d)) writeVal(other, false);
    }
    scheduleSave();
    build(); // 互斥对侧勾选状态需整表刷新
  });
  reset.addEventListener('click', () => { writeVal(d, d.def); scheduleSave(); sync(); });
  sync();
  return row;
}

function selectRow(d) {
  const row = document.createElement('div');
  row.className = 'trow';
  const locked = urlLocked(d);
  const val = readVal(d);
  const opts = d.options.map((o) => `<option value="${o}" ${o === val ? 'selected' : ''}>${(d.optionLabels && d.optionLabels[o]) || o}</option>`).join('');
  row.innerHTML = `
    <div class="trow-head">
      <span class="tlabel">${d.label}</span>
      <span class="tval"><select ${locked ? 'disabled' : ''}>${opts}</select></span>
      <span class="tdef">默认 ${d.def}</span>
      <span class="tsrc"></span>
      <button class="treset" title="回默认" ${locked ? 'disabled' : ''}>↺</button>
    </div>`;
  const sel = row.querySelector('select');
  const reset = row.querySelector('.treset');
  const srcEl = row.querySelector('.tsrc');
  const sync = () => {
    const v = readVal(d);
    sel.value = v;
    row.classList.toggle('nondef', !isDefault(d));
    paintSource(srcEl, d);
  };
  sel.addEventListener('change', () => { writeVal(d, sel.value); scheduleSave(); sync(); });
  reset.addEventListener('click', () => { writeVal(d, d.def); scheduleSave(); sync(); });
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
      <span class="tsrc"></span>
      <button class="treset" title="回默认" ${locked ? 'disabled' : ''}>↺</button>
    </div>
    <input type="range" min="${d.min}" max="${d.max}" step="${d.step}" value="${(+val).toFixed(4)}" ${locked ? 'disabled' : ''} />`;

  const slider = row.querySelector('input[type=range]');
  const num = row.querySelector('input[type=number]');
  const reset = row.querySelector('.treset');
  const srcEl = row.querySelector('.tsrc');

  const sync = () => {
    const v = readVal(d);
    slider.value = v;
    num.value = (+v).toFixed(3);
    row.classList.toggle('nondef', !isDefault(d));
    paintSource(srcEl, d);
  };
  slider.addEventListener('input', () => { writeVal(d, slider.value); scheduleSave(); sync(); });
  num.addEventListener('input', () => { writeVal(d, num.value); scheduleSave(); sync(); });
  num.addEventListener('blur', sync);
  if (d.hint) {
    const hintEl = document.createElement('div');
    hintEl.className = 'thint';
    hintEl.textContent = d.hint;
    row.appendChild(hintEl);
  }
  reset.addEventListener('click', () => { set(cfg, d.path, d.deg ? d.def / DEG : d.def); scheduleSave(); sync(); });
  sync();
  return row;
}

function rowEl(d) {
  if (d.type === 'check') return checkRow(d);
  if (d.type === 'select') return selectRow(d);
  return numRow(d);
}

function build() {
  const box = document.getElementById('panel-rows');
  box.innerHTML = '';
  for (const g of GROUPS) {
    const title = document.createElement('div');
    title.className = 'tgroup';
    const tlabel = document.createElement('span');
    tlabel.textContent = g.title;
    title.appendChild(tlabel);
    if (g.groupReset) {
      const rb = document.createElement('button');
      rb.className = 'treset tgroup-reset';
      rb.title = '三轴一起回默认';
      rb.textContent = '↺ 复位';
      rb.addEventListener('click', () => {
        for (const d of g.items) {
          if (urlLocked(d)) continue; // URL 优先，不被默认覆盖
          set(cfg, d.path, d.deg ? d.def / DEG : d.def);
        }
        scheduleSave();
        build();
      });
      title.appendChild(rb);
    }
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
      <button id="exp-reset">恢复默认</button>
    </div>
    <textarea id="exp-out" rows="7" spellcheck="false"></textarea>
    <div class="thint">URL 只带非默认值；JSON 片段含 viewmodel 段与 range.down 段，可直接写回 config/weapon.config.json。旋转 JSON 内为弧度。优先级：URL 参数 &gt; 本机存档 &gt; config 默认。</div>`;
  box.appendChild(exp);

  document.getElementById('exp-url').addEventListener('click', () => { const e = finalizeExport(); copyText(e.url); });
  document.getElementById('exp-json').addEventListener('click', () => { const e = finalizeExport(); copyText(e.json); });
  document.getElementById('exp-save').addEventListener('click', saveFile);
  document.getElementById('exp-reset').addEventListener('click', () => resetDefaults(document.getElementById('exp-reset')));
}

// 全局恢复默认：清 localStorage 回到 config 默认；URL 显式带过的参数仍以 URL 为准
let resetArmed = false;
let resetTimer = null;
function resetDefaults(btn) {
  if (!resetArmed) {
    resetArmed = true;
    btn.textContent = '再点一次确认';
    btn.classList.add('armed');
    resetTimer = setTimeout(() => {
      resetArmed = false;
      btn.textContent = '恢复默认';
      btn.classList.remove('armed');
    }, 3000);
    return;
  }
  clearTimeout(resetTimer);
  resetArmed = false;
  btn.textContent = '恢复默认';
  btn.classList.remove('armed');
  try { localStorage.removeItem(LS_KEY); } catch { /* 忽略 */ }
  saved = {};
  for (const d of allDescriptors()) {
    if (urlLocked(d)) continue; // URL 优先，不被默认覆盖
    set(cfg, d.path, d.type === 'check' ? d.def : d.deg ? d.def / DEG : d.def);
  }
  build();
}

function allDescriptors() { return GROUPS.flatMap((g) => g.items); }

function buildUrl() {
  const q = new URLSearchParams();
  for (const d of allDescriptors()) {
    if (d.type === 'check') {
      if (readVal(d)) q.set(d.key, '1');
    } else if (d.type === 'select') {
      if (!isDefault(d)) q.set(d.key, readVal(d));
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
    saved = readSaved();
    try { pristine = await fetch('./config/weapon.config.json').then((r) => r.json()); } catch { pristine = null; }
    build();
  }
}, 60);
setTimeout(() => clearInterval(wait), 12000);

// P 开关面板；URL ?panel=1 开场即展开。开合状态统一交给 main 钩子（唯一真源）。
const setPanelOpenUi = (on) => {
  if (typeof window.__setPanelOpen === 'function') window.__setPanelOpen(on);
  else document.getElementById('panel').classList.toggle('show', on);
};
addEventListener('keydown', (e) => {
  if (e.code === 'KeyP') setPanelOpenUi(!document.getElementById('panel').classList.contains('show'));
});
if (new URLSearchParams(location.search).get('panel') === '1') {
  const t = setInterval(() => {
    if (typeof window.__setPanelOpen === 'function') { clearInterval(t); setPanelOpenUi(true); }
  }, 60);
  setTimeout(() => clearInterval(t), 12000);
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
