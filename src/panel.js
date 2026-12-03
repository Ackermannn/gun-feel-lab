/** 参数面板：直接改 main 里那份 cfg 对象，拖动即刻生效 */
const SLIDERS = [
  { label: '腰射 X', path: ['viewmodel', 'hipPos', 0], min: -0.3, max: 0.3, step: 0.005 },
  { label: '腰射 Y', path: ['viewmodel', 'hipPos', 1], min: -0.35, max: 0.05, step: 0.005 },
  { label: '腰射 Z', path: ['viewmodel', 'hipPos', 2], min: -0.6, max: -0.15, step: 0.005 },
  { label: '腰射偏航', path: ['viewmodel', 'hipRot', 1], min: -0.4, max: 0.4, step: 0.01 },
  { label: '开镜 X', path: ['viewmodel', 'adsPos', 0], min: -0.12, max: 0.12, step: 0.002 },
  { label: '开镜 Y', path: ['viewmodel', 'adsPos', 1], min: -0.16, max: 0.05, step: 0.002 },
  { label: '开镜 Z', path: ['viewmodel', 'adsPos', 2], min: -0.5, max: -0.1, step: 0.005 },
  { label: '后坐准心占比', path: ['recoil', 'patternShare'], min: 0, max: 1, step: 0.05 },
  { label: '随机抖动 °', path: ['recoil', 'jitterDeg'], min: 0, max: 0.4, step: 0.01 },
  { label: '弹簧刚度', path: ['recoil', 'stiffness'], min: 40, max: 260, step: 5 },
  { label: '枪身后顶', path: ['viewmodel', 'kickBack'], min: 0, max: 0.1, step: 0.002 },
  { label: 'FOV punch °', path: ['camera', 'fovPunchDeg'], min: 0, max: 3, step: 0.1 },
  { label: 'Hitstop ms', path: ['feedback', 'hitstopMs'], min: 0, max: 120, step: 5 },
];

function get(obj, path) {
  return path.reduce((o, k) => o[k], obj);
}
function set(obj, path, v) {
  const parent = path.slice(0, -1).reduce((o, k) => o[k], obj);
  parent[path[path.length - 1]] = v;
}

function build(cfg) {
  const box = document.getElementById('panel-rows');
  for (const s of SLIDERS) {
    const row = document.createElement('div');
    row.className = 'row';
    const val = get(cfg, s.path);
    row.innerHTML = `<label><span>${s.label}</span><span class="v">${(+val).toFixed(3)}</span></label>
      <input type="range" min="${s.min}" max="${s.max}" step="${s.step}" value="${val}" />`;
    const input = row.querySelector('input');
    const out = row.querySelector('.v');
    input.addEventListener('input', () => {
      const v = parseFloat(input.value);
      set(cfg, s.path, v);
      out.textContent = (+v).toFixed(3);
    });
    box.appendChild(row);
  }
}

// 等 main 把 cfg 挂上来
const wait = setInterval(() => {
  if (window.__tuning) {
    clearInterval(wait);
    build(window.__tuning);
  }
}, 60);
setTimeout(() => clearInterval(wait), 12000);

// P 开关面板
addEventListener('keydown', (e) => {
  if (e.code === 'KeyP') document.getElementById('panel').classList.toggle('show');
});

// 开场层
const start = document.getElementById('start');
const btn = document.getElementById('start-btn');
function enter() {
  start.style.display = 'none';
  document.getElementById('view').requestPointerLock();
  if (window.__initAudio) window.__initAudio();
}
btn.addEventListener('click', (e) => { e.stopPropagation(); enter(); });
start.addEventListener('click', enter);
