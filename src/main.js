import * as THREE from 'three';
import { loadTuning, DEG } from './tuning.js';
import { Input } from './input.js';
import { Weapon } from './weapon-fsm.js';
import { Recoil } from './recoil.js';
import { Spread, sampleCone, castShot, damageFor } from './ballistics.js';
import { Feedback } from './feedback.js';
import { GunAudio } from './audio.js';
import { Range } from './targets.js';
import { loadWeaponModel } from './weapon-model.js';
import { applyArmsPose } from './arms-pose.js';
import { GROUPS, readSaved, savedGet } from './panel.js';

const LOGIC_DT = 1 / 120;
const canvas = document.getElementById('view');
const hud = {
  ammo: document.getElementById('ammo'),
  state: document.getElementById('state'),
  fps: document.getElementById('fps'),
  dbg: document.getElementById('dbg'),
  hitmarker: document.getElementById('hitmarker'),
  crosshair: document.getElementById('crosshair'),
  spreadRing: document.getElementById('spread-ring'),
  toast: document.getElementById('toast'),
  adsStatus: document.getElementById('ads-status'),
  adsText: document.querySelector('#ads-status .ads-text'),
  panelHint: document.getElementById('panel-hint'),
  panelClose: document.getElementById('panel-close'),
};

const lerp = (a, b, t) => a + (b - a) * t;
const lerp3 = (a, b, t) => new THREE.Vector3(lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t));
const clamp = (v, a, b) => (v < a ? a : (v > b ? b : v));
const setPath = (obj, path, v) => {
  const parent = path.slice(0, -1).reduce((o, k) => o[k], obj);
  parent[path[path.length - 1]] = v;
};
/** 按步长逼近目标，不越过 */
const approach = (cur, target, step) => (cur < target ? Math.min(target, cur + step) : Math.max(target, cur - step));

async function boot() {
  const cfg = await loadTuning('./config/');
  window.__tuning = cfg;
  // 调试用：URL 覆盖摆位，?hipx=&hipy=&hipz=&adsx=&adsy=（轴向目距走 ?eyeRelief=）
  const q = new URLSearchParams(location.search);
  const urlKeys = new Set(q.keys());
  for (const k of ['hipx', 'hipy', 'hipz']) {
    if (q.has(k)) cfg.viewmodel.hipPos[['hipx', 'hipy', 'hipz'].indexOf(k)] = parseFloat(q.get(k));
  }
  // adsPos 只承担开镜左右/上下偏移；轴向目距归 eyeRelief 独占（旧链接里的 adsz 不再解析）
  for (const k of ['adsx', 'adsy']) {
    if (q.has(k)) cfg.viewmodel.adsPos[['adsx', 'adsy'].indexOf(k)] = parseFloat(q.get(k));
  }
  // 角度覆盖（单位：度）：?hipP=俯仰&hipYaw=偏航&hipR=横滚；开镜旋转 ?adsP/adsYaw/adsR=
  cfg.viewmodel.adsRot = [...(cfg.viewmodel.adsRot || [0, 0, 0])];
  const rotKeys = { hipP: 0, hipYaw: 1, hipR: 2 };
  for (const [k, idx] of Object.entries(rotKeys)) {
    if (q.has(k)) cfg.viewmodel.hipRot[idx] = parseFloat(q.get(k)) * Math.PI / 180;
  }
  const adsRotKeys = { adsP: 0, adsYaw: 1, adsR: 2 };
  for (const [k, idx] of Object.entries(adsRotKeys)) {
    if (q.has(k)) cfg.viewmodel.adsRot[idx] = parseFloat(q.get(k)) * Math.PI / 180;
  }
  // 手臂显隐：canonical 查询名 showArms，保留历史别名 arms=1 兼容旧链接
  const armsQKey = q.has('showArms') ? 'showArms' : (q.has('arms') ? 'arms' : null);
  if (armsQKey) { cfg.viewmodel.showArms = q.get(armsQKey) === '1'; urlKeys.add(armsQKey); }
  if (q.has('mz')) cfg.viewmodel.forceMuzzleSign = parseFloat(q.get('mz'));
  if (q.has('gunlen')) cfg.viewmodel.gunLength = parseFloat(q.get('gunlen'));
  if (q.has('k')) cfg.viewmodel.modelScaleK = parseFloat(q.get('k'));
  if (q.has('vmfov')) cfg.viewmodel.vmFov = parseFloat(q.get('vmfov'));
  // 瞄准触发模式：hold（按住进镜，默认）/ toggle（点按切换）
  cfg.adsMode = cfg.adsMode === 'toggle' ? 'toggle' : 'hold';
  if (q.has('adsmode') && ['hold', 'toggle'].includes(q.get('adsmode'))) cfg.adsMode = q.get('adsmode');
  // 姿态预览：开镜/腰射/冲刺三者互斥；配置缺省按 false 兜底
  cfg.adsPreview = cfg.adsPreview === true;
  cfg.hipPreview = cfg.hipPreview === true;
  cfg.sprintPreview = cfg.sprintPreview === true;
  if (q.has('sprintPreview') && !q.has('sprintpreview')) { cfg.sprintPreview = q.get('sprintPreview') === '1'; urlKeys.add('sprintpreview'); }
  // 手臂独立摆位（默认中性，不改动 config 默认手感）
  cfg.viewmodel.armsOffset = [...(cfg.viewmodel.armsOffset || [0, 0, 0])];
  cfg.viewmodel.armsRot = [...(cfg.viewmodel.armsRot || [0, 0, 0])];
  cfg.viewmodel.armsScale = cfg.viewmodel.armsScale ?? 1;
  const armPosKeys = { ax: 0, ay: 1, az: 2 };
  for (const [k, i] of Object.entries(armPosKeys)) if (q.has(k)) cfg.viewmodel.armsOffset[i] = parseFloat(q.get(k));
  const armRotKeys = { ap: 0, ayaw: 1, ar: 2 };
  for (const [k, i] of Object.entries(armRotKeys)) if (q.has(k)) cfg.viewmodel.armsRot[i] = parseFloat(q.get(k)) * Math.PI / 180;
  if (q.has('as')) cfg.viewmodel.armsScale = parseFloat(q.get('as'));
  // 靶子击倒参数覆盖（range.down）
  cfg.range.down = { ...(cfg.range.down || {}) };
  const downKeys = { thp: 'hp', tfall: 'fallMs', tdown: 'downMs', tstand: 'standUpMs', tangle: 'fallAngleDeg' };
  for (const [qk, key] of Object.entries(downKeys)) {
    if (q.has(qk)) cfg.range.down[key] = parseFloat(q.get(qk));
  }
  // 注册表驱动的通用 URL 覆盖：按描述符类型/角度换算解析，新参数自动纳入
  for (const g of GROUPS) {
    for (const d of g.items) {
      const qk = q.has(d.key) ? d.key : (d.aliases || []).find((a) => q.has(a));
      if (!qk) continue;
      urlKeys.add(d.key);
      for (const a of d.aliases || []) if (q.has(a)) urlKeys.add(a);
      const raw = q.get(qk);
      let v;
      if (d.type === 'check') v = raw === '1';
      else if (d.type === 'select') v = d.options.includes(raw) ? raw : d.def;
      else v = d.deg ? parseFloat(raw) * DEG : parseFloat(raw);
      if (d.type !== 'check' && d.type !== 'select' && Number.isNaN(v)) continue;
      setPath(cfg, d.path, v);
    }
  }
  // 三预览互斥兜底：URL 同时带多个时优先级 开镜 > 冲刺 > 腰射
  if (cfg.adsPreview) { cfg.sprintPreview = false; cfg.hipPreview = false; }
  else if (cfg.sprintPreview) { cfg.hipPreview = false; }
  if (location.hash === '#dbg') urlKeys.add('dbg');
  // 持久化存档：URL > localStorage > config 默认；首帧渲染前套上，避免先闪默认值再跳回
  const saved = readSaved();
  let restoredCount = 0;
  for (const g of GROUPS) {
    for (const d of g.items) {
      if (urlKeys.has(d.key) || (d.aliases || []).some((a) => urlKeys.has(a))) continue;
      const sv = savedGet(saved, d.path);
      if (sv === undefined) continue;
      setPath(cfg, d.path, d.type === 'check' ? !!sv : d.deg ? sv * DEG : sv);
      restoredCount += 1;
    }
  }
  if (restoredCount > 0) {
    console.log(`[panel] 已恢复本地存档：${restoredCount} 项（来源：本机存档；URL 显式指定项以网址为准）`);
  }
  // 调试面板只在 ?dbg=1 或 #dbg 时显示；状态落进 cfg 供面板读写
  const showDbg = q.get('dbg') === '1' || location.hash === '#dbg';
  cfg.viewmodel.showDbg = showDbg;
  if (hud.dbg && !showDbg) hud.dbg.style.display = 'none';
  // 面板开关钩子：URL 已显式指定的参数由面板标记为锁定（见 panel.js）
  window.__urlKeys = urlKeys;
  window.__setDbg = (on) => {
    cfg.viewmodel.showDbg = !!on;
    if (hud.dbg) hud.dbg.style.display = on ? '' : 'none';
  };
  const forceAds = q.get('ads') === '1';
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(innerWidth, innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = q.has('exp') ? parseFloat(q.get('exp')) : 1.2;
  renderer.autoClear = false; // 双场景渲染：第二遍不能清掉世界的颜色缓冲
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  // ---------- 世界 ----------
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0d1218);
  scene.fog = new THREE.Fog(0x0d1218, 18, 55);
  scene.add(new THREE.HemisphereLight(0x9fb6c8, 0x2a2f36, 0.55));

  const sun = new THREE.DirectionalLight(0xfff2dd, 1.5);
  sun.position.set(6, 9, 4);
  scene.add(sun);
  const rim = new THREE.DirectionalLight(0x6e9bd8, 0.6);
  rim.position.set(-8, 4, -10);
  scene.add(rim);

  // 环境光（cfg.scene.ambient，URL ?amb= / 面板可调）：0 = 原始暗档，不挂环境光；
  // >0 时补一层冷灰环境光，只提世界漫反射，不动半球光 / 两盏方向光 / 地面色 / 雾。
  let ambientLight = null;
  function syncAmbient() {
    const k = Number(cfg.scene && cfg.scene.ambient) || 0;
    if (k > 0) {
      if (!ambientLight) {
        ambientLight = new THREE.AmbientLight(0x8899aa, k);
        scene.add(ambientLight);
      }
      ambientLight.intensity = k;
    } else if (ambientLight) {
      scene.remove(ambientLight);
      ambientLight.dispose();
      ambientLight = null;
    }
  }
  syncAmbient();

  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(80, 80),
    new THREE.MeshStandardMaterial({ color: 0x1a1f26, roughness: 0.95, metalness: 0.0 }),
  );
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);

  const grid = new THREE.GridHelper(80, 80, 0x2b3540, 0x2a333d);
  grid.position.y = 0.003;
  scene.add(grid);

  const backstop = new THREE.Mesh(
    new THREE.BoxGeometry(14, 4, 0.6),
    new THREE.MeshStandardMaterial({ color: 0x242b33, roughness: 0.9 }),
  );
  backstop.position.set(0, 2, -30);
  scene.add(backstop);

  const range = new Range(cfg, scene);

  // ---------- 主相机 ----------
  const camera = new THREE.PerspectiveCamera(cfg.camera.hipFov, innerWidth / innerHeight, 0.03, 120);
  const eye = new THREE.Vector3(0, cfg.range.eyeHeight, 0);
  camera.position.copy(eye);
  // 移动状态：速度影响散布（speed01）、枪身摆动与脚步 bob
  const mv = cfg.movement;
  const moveState = { vx: 0, vz: 0, speed01: 0 };

  // ---------- viewmodel 场景（独立相机 + 后渲染） ----------
  const vmScene = new THREE.Scene();
  const vmCamera = new THREE.PerspectiveCamera(cfg.viewmodel.vmFov || 70, innerWidth / innerHeight, 0.01, 3);
  vmScene.add(new THREE.HemisphereLight(0xb8c8d8, 0x2a3038, 1.6));
  const vmKey = new THREE.DirectionalLight(0xfff4e2, 4.5); vmKey.position.set(0.6, 1.2, 0.8);
  const vmFill = new THREE.DirectionalLight(0x8fb4ff, 2.0); vmFill.position.set(-0.8, 0.3, 0.5);
  vmScene.add(vmKey, vmFill);

  // 程序化环境光（零素材）：竖向渐变 equirect -> PMREM，给枪身金属件一点反光
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTex = new THREE.DataTexture(skyGradient(64, 32), 64, 32, THREE.RGBAFormat, THREE.UnsignedByteType);
  envTex.mapping = THREE.EquirectangularReflectionMapping;
  envTex.colorSpace = THREE.SRGBColorSpace;
  envTex.needsUpdate = true;
  vmScene.environment = pmrem.fromEquirectangular(envTex).texture;
  pmrem.dispose();

  // ---------- 模块 ----------
  const input = new Input(canvas);
  const weapon = new Weapon(cfg);
  // 失焦统一入口：清掉按住的瞄准/开火并强制退镜。覆盖窗口失焦、页面隐藏、
  // 指针锁丢失三种来源；hold/toggle 都回到 idle，恢复焦点后不自动回镜，必须重新按下。
  const forceExitAds = () => weapon.forceExitAds();
  const handleBlur = () => {
    input.clearHeld();
    forceExitAds();
  };
  window.addEventListener('blur', handleBlur);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) handleBlur();
  });

  // ---------- 面板开合与输入挂起 ----------
  // 唯一真源：panelOpen（main 内）；input.paused 由它镜像，面板 DOM 类名也由它同步。
  let panelOpen = false;
  const panelEl = document.getElementById('panel');
  function refreshHint() {
    if (!hud.panelHint) return;
    if (panelOpen) { hud.panelHint.hidden = false; hud.panelHint.textContent = '面板已开 · 点击画面继续游戏'; }
    else if (!document.pointerLockElement) { hud.panelHint.hidden = false; hud.panelHint.textContent = '点击画面继续游戏'; }
    else hud.panelHint.hidden = true;
  }
  function setPanelOpen(on) {
    panelOpen = on;
    input.paused = on;
    panelEl.classList.toggle('show', on);
    if (on) {
      // 交还光标；清掉按住的开火/瞄准并强制退镜，避免面板里点滑杆走火或卡在 ADS
      input.clearHeld();
      forceExitAds();
      if (document.exitPointerLock) document.exitPointerLock();
    }
    refreshHint();
  }
  window.__setPanelOpen = setPanelOpen;
  document.addEventListener('pointerlockchange', () => {
    if (!document.pointerLockElement) handleBlur();
    refreshHint();
  });
  if (hud.panelClose) hud.panelClose.addEventListener('click', () => setPanelOpen(false));
  addEventListener('keydown', (e) => { if (e.code === 'Escape') setPanelOpen(false); });
  const recoil = new Recoil(cfg);
  const spread = new Spread(cfg);
  const audio = new GunAudio(cfg);
  window.__initAudio = () => { audio.init(); audio.resume(); };
  const feedback = new Feedback(cfg, vmScene, scene, hud);
  const metrics = { adsMs: null, ttkMs: null, shots: 0, hits: 0, headshots: 0, frames: 0, fps: 0, drawCalls: 0 };

  let vm = null;
  let vmReady = false;
  try {
    vm = await loadWeaponModel('./assets/weapon.glb', cfg);
    vmScene.add(vm.root);
    vm.root.position.copy(lerp3(cfg.viewmodel.hipPos, cfg.viewmodel.adsPos, 0));
    vm.root.rotation.set(cfg.viewmodel.hipRot[0], cfg.viewmodel.hipRot[1], cfg.viewmodel.hipRot[2]);
    // 换弹/开火 clip 的 timeScale 按参数回填
    const reloadClip = vm.clips[cfg.anim.reload];
    const shootClip = vm.clips[cfg.anim.shoot];
    if (reloadClip) cfg.animTimeScale.reload = reloadClip.duration / (cfg.timing.reloadMs / 1000);
    if (shootClip) cfg.animTimeScale.shoot = shootClip.duration / 0.16;
    vmReady = true;
    console.log('[weapon]', vm.meta);
  } catch (err) {
    showToast('assets/weapon.glb 没找到或解析失败：' + err.message + '（把 glb 放进 assets/ 再刷新）', 6000);
    console.error('[weapon] load failed', err && err.stack || err);
  }

  // 面板勾选即时回填手臂显隐；帧循环每帧仍会按 cfg 重放一次，这里消除跨帧等待期间读到旧显隐的竞态
  window.__setArmsVisible = (on) => {
    if (vm && vm.armsMeshes) for (const m of vm.armsMeshes) m.visible = !!on;
  };
  // 验收探针：暴露枪模相机，供 CDP 用真实 projectionMatrix / matrixWorldInverse 投影，
  // 不在探针里按固定 fov 手算透视（只读引用，不改相机行为）。
  if (vm && window.__vm) window.__vm.camera = vmCamera;

  // ---------- 姿态状态 ----------
  let yaw = 0, pitch = 0;
  const vmState = {
    pos: lerp3(cfg.viewmodel.hipPos, cfg.viewmodel.adsPos, 0),
    rot: new THREE.Vector3(...cfg.viewmodel.hipRot),
    swayX: 0, swayY: 0, swayVX: 0, swayVY: 0,
    kickZ: 0, kickZV: 0, kickRot: 0, kickRotV: 0,
    bobT: 0,
  };
  let fovPunch = 0;
  let shakePitch = 0, shakeYaw = 0, shakeVX = 0, shakeVY = 0;
  let adsStartAt = null;
  let hitstopBuffer = 0;

  const crosshairBase = 10;
  function updateCrosshair(spreadDeg) {
    const px = Math.min(120, crosshairBase + spreadDeg * 26);
    hud.spreadRing.style.width = `${px}px`;
    hud.spreadRing.style.height = `${px}px`;
  }
  // 开镜隐藏准星：透明度跟着状态机 adsProgress 逐帧走（0=腰射可见，1=完全隐藏），
  // 退镜随进度平滑回到原始不透明；只改 opacity，不碰散布环 width/height 直径动画。
  function updateCrosshairOpacity(adsT) {
    const op = clamp(1 - adsT, 0, 1);
    for (const el of [hud.crosshair, hud.spreadRing]) {
      if (!el) continue;
      if (op >= 0.999) el.style.opacity = ''; // 回到 CSS 原始默认（不透明），不留内联残留
      else el.style.opacity = op.toFixed(3);
    }
  }

  let burstStart = null, burstHits = 0;

  // 与渲染路径同一套相机姿态公式：由当前累积 yaw/pitch + 本帧 recoil/震动偏移写相机。
  // 开火前强制同步一次，避免 fireRound 读到上一帧残留的相机四元数/位置；
  // 只在真正开火时调用，不进每帧热路径（不额外每帧算一遍）。
  function syncCameraPose() {
    const recoilPitchRad = recoil.cameraPitchDeg * DEG;
    const recoilYawRad = recoil.cameraYawDeg * DEG;
    camera.rotation.order = 'YXZ';
    camera.rotation.set(
      pitch + recoilPitchRad * 0.35 + shakePitch * DEG * 0.05,
      yaw + recoilYawRad * 0.35 + shakeYaw * DEG * 0.05,
      0,
    );
    camera.position.copy(eye);
  }

  function fireRound() {
    metrics.shots += 1;
    if (burstStart === null) { burstStart = performance.now(); burstHits = 0; }
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    const spreadDeg = spread.deg({
      ads: weapon.isAds,
      speed01: moveState.speed01,
      airborne: false,
    });
    const d = sampleCone({ x: dir.x, y: dir.y, z: dir.z }, spreadDeg, Math.random);
    const origin = camera.position.clone();

    const res = castShot(origin, d, range.boxes());
    if (res.hit) {
      const dmg = damageFor(cfg, res.part);
      const applied = range.applyHit(res.target.id, res.part, dmg);
      if (!applied.absorbed) {
        metrics.hits += 1;
        if (res.part === 'head') metrics.headshots += 1;
        feedback.onHit(res.part);
        audio.hit();
        burstHits += 1;
        if (metrics.ttkMs === null && burstHits >= 3 && burstStart !== null) {
          metrics.ttkMs = Math.round(performance.now() - burstStart);
        }
      }
      if (applied.killed) audio.down();
    }
    // 枪口焰 + 弹壳 + 曳光
    const muzzleLocal = new THREE.Vector3(0, 0.02, -(cfg.viewmodel.gunLength * 0.5));
    feedback.muzzleFlash(muzzleLocal);
    feedback.shell(new THREE.Vector3(0.03, 0.05, -0.05));
    if (metrics.shots % cfg.feedback.tracerEvery === 0) {
      const to = res.hit ? new THREE.Vector3(res.point.x, res.point.y, res.point.z) : origin.clone().addScaledVector(dir, 40);
      feedback.tracer(origin.clone().addScaledVector(dir, 0.6), to);
    }
    audio.shot({ near: true });
  }

  function handleEvents(events, dtMs) {
    for (const ev of events) {
      if (ev.type === 'shoot') {
        recoil.fire(Math.random);
        fovPunch = cfg.camera.fovPunchDeg;
        const k = cfg.viewmodel;
        vmState.kickZV += k.kickBack * 900;
        vmState.kickRotV += k.kickRotDeg * 60;
        shakeVX += (Math.random() * 2 - 1) * cfg.camera.shakeAmpDeg * 40;
        shakeVY += cfg.camera.shakeAmpDeg * 40;
        // 开火前用当前累积朝向强制同步一次相机姿态，弹道方向/起点不带上一帧残留
        syncCameraPose();
        // 先按当前 bloom 读锥角打这一枪，再把本发膨胀记到下一发（首发不被本发污染）
        fireRound();
        spread.onShot();
        if (vmReady && vm.actions.shoot) {
          const a = vm.actions.shoot;
          a.reset();
          a.timeScale = cfg.animTimeScale.shoot || 1;
          a.setLoop(THREE.LoopOnce, 1);
          a.clampWhenFinished = false;
          a.fadeIn(0.02).play();
        }
      }
      if (ev.type === 'reloadStart') {
        recoil.recenter();
        if (vmReady && vm.actions.reload) {
          const a = vm.actions.reload;
          a.reset();
          a.timeScale = cfg.animTimeScale.reload || 1;
          a.setLoop(THREE.LoopOnce, 1);
          a.clampWhenFinished = true;
          a.fadeIn(0.08).play();
        }
        audio.reload(ev.durationMs);
      }
      if (ev.type === 'reloadEnd' && vmReady && vm.actions.reload) {
        vm.actions.reload.fadeOut(0.12);
      }
      if (ev.type === 'adsDone' && adsStartAt !== null && metrics.adsMs === null) {
        metrics.adsMs = Math.round(performance.now() - adsStartAt);
        adsStartAt = null;
      }
    }
  }

  function onAimPress() { if (adsStartAt === null && metrics.adsMs === null) adsStartAt = performance.now(); }

  // 首次点击：初始化音频 + 锁定指针
  canvas.addEventListener('click', () => {
    audio.init(); audio.resume();
    // 面板关闭后由用户点击画面重新抢锁；面板开着时不自动锁
    if (!panelOpen && !document.pointerLockElement && canvas.requestPointerLock) canvas.requestPointerLock();
  });

  // ---------- 主循环 ----------
  let last = performance.now();
  let acc = 0;
  let simTime = 0;
  let fpsWindow = { t: 0, n: 0 };

  function frame(now) {
    requestAnimationFrame(frame);
    const rawDt = (now - last) / 1000;
    last = now;
    // dtReal 截断到 0.05s，仅用于 bob/sway/shake 等纯视觉量；
    // dtWall 是完整墙钟间隔（上限 0.25s 防爆，避免后台切回补跑一长串），
    // 喂下方物理累加器，卡顿帧在 while 内补跑缺失的物理步。
    let dtReal = Math.min(0.05, rawDt);
    const dtWall = Math.min(0.25, rawDt);

    const inp = input.sample(weapon.adsProgress);
    if (forceAds) inp.aim = true; // 调试：?ads=1 强制开镜，方便截图验收瞄具
    if (inp.aim && adsStartAt === null && metrics.adsMs === null) onAimPress();

    // ---- 移动：WASD 走/Shift 冲刺，速度回落指数式，开镜时减速
    // 水平方向由当前相机 yaw 帧级解算：前向量 (-sin yaw, 0, -cos yaw)，
    // 右向量 = 前向量 × 世界 up；pitch 不参与水平方向。斜向先归一化，避免 √2 倍速。
    // 速度/位置积分并入下方固定步长累加器（LOGIC_DT）：卡顿帧墙钟间隔被截断到
    // 0.05s 后超出部分不再丢弃，低帧率下每墙钟秒位移不缩水；dtReal 仅留给纯视觉量。
    const dir = inp.moving;
    const fwd = -dir.z;            // W=+1，S=-1
    const strafe = dir.x;          // D=+1，A=-1
    const sinY = Math.sin(yaw), cosY = Math.cos(yaw);
    let worldX = fwd * -sinY + strafe * cosY;
    let worldZ = fwd * -cosY + strafe * -sinY;
    const wLen = Math.hypot(worldX, worldZ);
    const hasMove = wLen > 1e-6;
    if (hasMove) { worldX /= wLen; worldZ /= wLen; }
    // 目标速度按当前开镜状态实时取（在每个物理步内读取，贴合状态机节奏）
    const moveTarget = () => {
      const maxSpeed = (inp.sprint && !weapon.isAds)
        ? mv.sprintSpeed
        : mv.walkSpeed * (weapon.isAds ? mv.adsSpeedK : 1);
      return { tx: hasMove ? worldX * maxSpeed : 0, tz: hasMove ? worldZ * maxSpeed : 0 };
    };

    // hitstop：真实时间照常走，逻辑时间放慢
    const scale = feedback.timeScale;
    const dtLogic = dtWall * scale;
    acc += dtLogic;
    while (acc >= LOGIC_DT) {
      handleEvents(weapon.update(LOGIC_DT * 1000, inp), LOGIC_DT * 1000);
      // 兜底：状态机已到满镜但 adsMs 仍未记录（低帧饥饿下 adsDone 事件漏发），补记一次；
      // 不覆盖已有真实值，记完即清起点，避免下一次开镜读到陈旧差值。
      if (weapon.adsProgress >= 1 && metrics.adsMs === null && adsStartAt !== null) {
        metrics.adsMs = Math.round(performance.now() - adsStartAt);
        adsStartAt = null;
      }
      recoil.update(LOGIC_DT);
      spread.update(LOGIC_DT);
      // 物理步：按固定步长逼近目标速度并积分位置；clamp 留在积分之后，贴边不穿墙
      const { tx, tz } = moveTarget();
      const ax = mv.accel * LOGIC_DT;
      const dc = mv.decel * LOGIC_DT;
      moveState.vx = approach(moveState.vx, tx, hasMove ? ax : dc);
      moveState.vz = approach(moveState.vz, tz, hasMove ? ax : dc);
      eye.x = clamp(eye.x + moveState.vx * LOGIC_DT, mv.boundsX[0], mv.boundsX[1]);
      eye.z = clamp(eye.z + moveState.vz * LOGIC_DT, mv.boundsZ[0], mv.boundsZ[1]);
      moveState.speed01 = Math.min(1, Math.hypot(moveState.vx, moveState.vz) / mv.sprintSpeed);
      acc -= LOGIC_DT;
      simTime += LOGIC_DT;
      if (!inp.fire) burstStart = null;
    }

    // ---- 视角
    const sens = inp.sens;
    yaw -= inp.lookDx * sens;
    pitch -= inp.lookDy * sens;
    pitch = Math.max(-1.4, Math.min(1.4, pitch));

    // 屏幕震动（弹簧）
    const kShake = 55, cShake = cfg.camera.shakeDecay * 4;
    shakeVX += (-kShake * shakePitch - cShake * shakeVX) * dtReal;
    shakeVY += (-kShake * shakeYaw - cShake * shakeVY) * dtReal;
    shakePitch += shakeVX * dtReal;
    shakeYaw += shakeVY * dtReal;

    fovPunch = Math.max(0, fovPunch - dtReal * 90);

    syncCameraPose();

    // 构图预览：强制拉满/拉零 ads 进度，仅影响 viewmodel 构图与相机 FOV，不改武器状态机
    const previewAds = cfg.adsPreview ? 1 : (cfg.hipPreview ? 0 : weapon.adsProgress);
    // 冲刺预览：仅强制姿态呈现，不改移动速度、speed01 回灌散布与 bob 幅度
    const poseSprint = weapon.state === 'sprint' || cfg.sprintPreview === true;
    const targetFov = lerp(cfg.camera.hipFov, cfg.camera.adsFov, previewAds) - fovPunch;
    camera.fov = lerp(camera.fov, targetFov, 1 - Math.exp(-dtReal * 18));
    camera.updateProjectionMatrix();

    // ---- viewmodel 姿态
    if (vmReady) {
      const vmCfg = cfg.viewmodel;
      const ads = previewAds;
      // 开镜：adsAdj 是"后照门对准屏幕中心"的兜底基准；面板 adsx/adsy 作为叠加偏移。
      // 基准在模型缩放(k)或枪模视场(vmfov)变化后需要重算，否则调完参数画面对不齐。
      const aim = vm.aimPoint || new THREE.Vector3();
      const adjKey = `${vmCfg.modelScaleK}|${vmCfg.vmFov}`;
      if (!vm.adsAdj || vm._adjKey !== adjKey) {
        // 兜底基准只补偿照门左右/上下到屏幕中心；轴向目距由 eyeRelief 独占
        vm.adsAdj = new THREE.Vector3(-aim.x, -aim.y, 0);
        vm._adjKey = adjKey;
      }
      // eyeRelief = 眼睛到后照门的轴向距离（米，正值）；照门平面落在 -relief，
      // 枪根 z 按照门在 root 系里的局部 z 反推。改 eyeRelief 只动轴向，不动 x/y。
      const relief = Number(vmCfg.eyeRelief ?? 0.117);
      const adsBase = [
        vm.adsAdj.x + vmCfg.adsPos[0],
        vm.adsAdj.y + vmCfg.adsPos[1],
        -relief - aim.z,
      ];
      const basePos = lerp3(vmCfg.hipPos, adsBase, ads);
      const baseRot = lerp3(vmCfg.hipRot, vmCfg.adsRot, ads);

      // sway：鼠标速度驱动，弹簧回中；刚度取面板 swayPosGain
      const swayCap = vmCfg.maxSwayPos;
      const tx = Math.max(-1, Math.min(1, inp.lookDx / 40)) * swayCap;
      const ty = Math.max(-1, Math.min(1, -inp.lookDy / 40)) * swayCap;
      const kSway = vmCfg.swayPosGain || 80, cSway = 14;
      vmState.swayVX += ((tx - vmState.swayX) * kSway - cSway * vmState.swayVX) * dtReal;
      vmState.swayVY += ((ty - vmState.swayY) * kSway - cSway * vmState.swayVY) * dtReal;
      vmState.swayX += vmState.swayVX * dtReal;
      vmState.swayY += vmState.swayVY * dtReal;

      // 开镜稳定系数：1 = 不抑制；ADS 期间按系数压 sway/bob 幅度
      const stabK = vmCfg.adsStabilityK ?? 1;
      const adsDamp = 1 - ads * (1 - stabK);

      // kick 弹簧
      vmState.kickZV += (-120 * vmState.kickZ - 20 * vmState.kickZV) * dtReal;
      vmState.kickZ += vmState.kickZV * dtReal;
      vmState.kickRotV += (-110 * vmState.kickRot - 22 * vmState.kickRotV) * dtReal;
      vmState.kickRot += vmState.kickRotV * dtReal;

      // bob：跟着速度走，冲刺时幅度更大、频率更高
      vmState.bobT += dtReal * (0.2 + 1.8 * moveState.speed01);
      const bob = Math.sin(vmState.bobT * Math.PI * 2 * vmCfg.bobFreq) * vmCfg.bobAmp * (0.12 + 1.1 * moveState.speed01);

      // 旋转 sway：由位置 sway 派生，幅度受 swayRotGain 与 maxSwayRotDeg 约束
      const rotCap = (vmCfg.maxSwayRotDeg ?? 1.2) * DEG;
      const rsX = clamp(vmState.swayY * (vmCfg.swayRotGain || 14) * 0.01, -rotCap, rotCap);
      const rsY = clamp(-vmState.swayX * (vmCfg.swayRotGain || 14) * 0.01, -rotCap, rotCap);

      vm.root.position.set(
        basePos.x + vmState.swayX * adsDamp * (1 - ads * 0.7),
        basePos.y + vmState.swayY * adsDamp * (1 - ads * 0.7) + bob * adsDamp,
        basePos.z + vmState.kickZ * 0.02,
      );
      vm.root.rotation.set(
        baseRot.x + vmState.kickRot * 0.006 + rsX + (poseSprint ? vmCfg.sprintRot[0] : 0),
        baseRot.y + rsY + (poseSprint ? vmCfg.sprintRot[1] : 0),
        baseRot.z + (poseSprint ? vmCfg.sprintRot[2] : 0),
      );
      // 面板实时调参：枪身缩放 / 手臂枢轴 / vm fov 直接回填，不重建几何与材质
      const targetS = (vmCfg.gunLength * (vmCfg.modelScaleK || 1)) / Math.max(vm.meta.gunMeasuredLength, 1e-6);
      if (Math.abs(vm.wrap.scale.x - targetS) > 1e-5) vm.wrap.scale.setScalar(targetS);
      if (Math.abs(vmCamera.fov - vmCfg.vmFov) > 1e-3) { vmCamera.fov = vmCfg.vmFov; vmCamera.updateProjectionMatrix(); }
      vm.mixer.update(dtReal);
      // 手臂显隐 + 面板枢轴微调：可见性实时重放，armsOffset/Rot/Scale 最外层叠加
      applyArmsPose(vm, cfg, weapon.state);
    }

    // ---- IDE 动画权重：跑步/静止
    if (vmReady && vm.actions.idle) {
      const wantRun = poseSprint && vm.actions.run;
      const idleW = wantRun ? 0 : 1;
      const runW = wantRun ? 1 : 0;
      const a = vm.actions.idle, r = vm.actions.run;
      if (a && !a.isRunning()) a.play();
      if (a) a.setEffectiveWeight(lerp(a.getEffectiveWeight(), idleW, 0.15));
      if (r) {
        if (!r.isRunning()) r.play();
        r.setEffectiveWeight(lerp(r.getEffectiveWeight(), runW, 0.15));
      }
    }

    // ---- 世界更新
    range.update(dtReal);
    feedback.update(dtReal);
    syncAmbient();
    updateCrosshair(spread.deg({ ads: weapon.isAds, speed01: moveState.speed01, airborne: false }));
    updateCrosshairOpacity(weapon.adsProgress);

    // ---- HUD
    hud.ammo.textContent = `${weapon.ammo} / ${cfg.mag}`;
    hud.state.textContent = weapon.state.toUpperCase();
    // ADS 只读状态灯：直接绑 weapon.isAds，不可点
    if (hud.adsStatus) {
      const adsOn = weapon.isAds;
      hud.adsStatus.classList.toggle('on', adsOn);
      if (hud.adsText) hud.adsText.textContent = adsOn ? '瞄准中 ●' : '未瞄准';
    }
    // ---- 帧率统计：窗口累加真实墙钟间隔（未夹紧的 rawDt）。
    // 旧实现累加 dtReal（被截到 0.05s），低帧率下分母被压小、fps 被抬高数倍；
    // dtReal 仍只用于 bob/sway/shake/fov 等视觉量，此处不引用。
    // 长卡顿（单帧 rawDt > 0.5s）或页面隐藏时先清空旧采样，避免把卡顿前后的
    // 帧混在同一段窗口里；当前帧计入清空后的新窗口，低帧率下 HUD 仍能出读数。
    if (document.hidden) {
      fpsWindow = { t: 0, n: 0 };
    } else if (rawDt > 0) {
      if (rawDt > 0.5) fpsWindow = { t: 0, n: 0 };
      fpsWindow.n += 1;
      fpsWindow.t += rawDt;
    }
    if (fpsWindow.t >= 0.5) {
      metrics.fps = Math.round(fpsWindow.n / fpsWindow.t);
      hud.fps.textContent = `${metrics.fps} fps · ${renderer.info.render.calls} calls`;
      metrics.drawCalls = metrics.worldCalls;
      if (hud.dbg && showDbg) hud.dbg.textContent = 'cam ' + (yaw * 180 / Math.PI).toFixed(0) + '/' + (pitch * 180 / Math.PI).toFixed(0) + ' · world ' + scene.children.length + ' · targets ' + range.items.length + ' · worldCalls ' + metrics.worldCalls + ' · vmScale ' + (vm ? vm.wrap.scale.x.toFixed(3) : 'n/a') + ' · ads ' + weapon.adsProgress.toFixed(2) + (vm ? ' · ax ' + vm.meta.axisAligned + ' L ' + vm.meta.gunMeasuredLength + ' box ' + vm.meta.gunBoxSize.join('/') + ' n ' + vm.meta.meshCount + ' mz ' + vm.meta.muzzleSign : '') + (vm ? ' · scr ' + screenRect(vm, vmCamera) + ' · aim ' + aimScreen(vm, vmCamera) + ' · m ' + vm.meta.meshInfo.join(' | ') : '');
      fpsWindow = { t: 0, n: 0 };
    }

    // ---- 渲染：世界 -> 清深度 -> viewmodel
    renderer.clear();
    renderer.render(scene, camera);
    metrics.worldCalls = renderer.info.render.calls;
    renderer.clearDepth();
    renderer.render(vmScene, vmCamera);

    metrics.frames += 1;
    window.__metrics = metrics;
  }

  requestAnimationFrame(frame);

  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
    vmCamera.aspect = innerWidth / innerHeight; vmCamera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
  });

  // F2 导出指标
  window.addEventListener('keydown', (e) => {
    if (e.code === 'F2') {
      metrics.patternDriftLeftPct = Math.round((() => {
        const head = cfg.pattern.slice(0, 10).reduce((s, p) => s + p.x, 0);
        const all = cfg.pattern.reduce((s, p) => s + p.x, 0);
        return Math.abs(head / (all || 1)) * 100;
      })());
      const blob = new Blob([JSON.stringify(metrics, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'metrics.json';
      a.click();
      showToast('metrics.json 已导出', 1600);
    }
  });

  function showToast(msg, ms = 2600) {
    hud.toast.textContent = msg;
    hud.toast.classList.add('show');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => hud.toast.classList.remove('show'), ms);
  }
  window.__toast = showToast;

  // ---------- 自动化验收接口（tools/cdp-lab.mjs 用，手测时也能跳过指针锁） ----------
  window.__lab = {
    view: () => ({ yawDeg: yaw / DEG, pitchDeg: pitch / DEG, x: eye.x, z: eye.z, speed01: moveState.speed01 }),
    aimAt(id) {
      const it = range.items.find((i) => i.spec.id === id);
      if (!it) return null;
      // 用靶心世界坐标：横移靶取 rig 当前 x，z 取布局值，y 取牌面中心高度
      const p = { x: it.rig.position.x, y: it.plane.position.y, z: it.spec.z };
      yaw = Math.atan2(-(p.x - eye.x), -(p.z - eye.z));
      pitch = Math.atan2(p.y - eye.y, Math.hypot(p.x - eye.x, p.z - eye.z));
      return { yawDeg: yaw / DEG, pitchDeg: pitch / DEG };
    },
    fire(on) { input.fireHeld = !!on; },
    aim(on) { input.aimHeld = !!on; },
    // 验收钩子：按给定开镜进度（0..1）驱动准星透明度，与帧循环调用同一函数；供 CDP 采过渡中段
    xhairAt(adsT) { weapon.adsProgress = clamp(adsT, 0, 1); updateCrosshairOpacity(weapon.adsProgress); },
    key(code, on) { if (on) input.keys.add(code); else input.keys.delete(code); },
    reload() { input.reloadEdge = true; },
    reset() {
      metrics.shots = 0; metrics.hits = 0; metrics.headshots = 0;
      metrics.ttkMs = null; metrics.adsMs = null;
      adsStartAt = null;
      burstStart = null; burstHits = 0;
    },
    metrics: () => ({
      ...metrics,
      state: weapon.state,
      ammo: weapon.ammo,
      adsProgress: +weapon.adsProgress.toFixed(3),
      speed01: +moveState.speed01.toFixed(3),
      pos: { x: +eye.x.toFixed(2), z: +eye.z.toFixed(2) },
      audio: audio.ctx ? audio.ctx.state : 'none',
      armsMeshCount: vm && vm.armsMeshes ? vm.armsMeshes.length : 0,
      armsVisible: !!(vm && vm.armsMeshes && vm.armsMeshes.some((m) => m.visible)),
      targets: range.status(),
    }),
    debugArms: () => vm && vm.armsMeshes
      ? { count: vm.armsMeshes.length, visible: vm.armsMeshes.map((m) => m.visible), names: vm.armsMeshes.map((m) => m.name) }
      : null,
  };
}

boot().catch((e) => {
  console.error(e);
  const el = document.getElementById('toast');
  if (el) { el.textContent = '启动失败：' + e.message; el.classList.add('show'); }
});

// 生成竖向渐变 equirect 像素数据，作为 viewmodel 的程序化环境光
function skyGradient(w, h) {
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const t = y / (h - 1);              // 0=天顶 1=地面
    const band = Math.exp(-Math.pow((t - 0.18) / 0.12, 2)); // 头顶一条亮带
    const top = [176, 198, 222], bottom = [22, 26, 32];
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const k = 0.55 + 0.45 * band;
      data[i] = Math.min(255, (top[0] * (1 - t) + bottom[0] * t) * k);
      data[i + 1] = Math.min(255, (top[1] * (1 - t) + bottom[1] * t) * k);
      data[i + 2] = Math.min(255, (top[2] * (1 - t) + bottom[2] * t) * k);
      data[i + 3] = 255;
    }
  }
  return data;
}

// 把枪的包围盒投到屏幕上，返回归一化矩形（x0,y0,x1,y1），用于摆位调试
function screenRect(vm, cam) {
  const h = vm.meta.gunBoxSize.map((v) => (v * vm.meta.scaleApplied) / 2);
  const m = vm.root.matrixWorld;
  const corners = [];
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
    const v = new THREE.Vector3(sx * h[0], sy * h[1], sz * h[2]).applyMatrix4(m);
    const p = v.clone().project(cam);
    corners.push([(p.x + 1) / 2, (1 - p.y) / 2]);
  }
  const xs = corners.map((c) => c[0]), ys = corners.map((c) => c[1]);
  return Math.min(...xs).toFixed(2) + ',' + Math.min(...ys).toFixed(2) + '>' + Math.max(...xs).toFixed(2) + ',' + Math.max(...ys).toFixed(2);
}

// 瞄具参考点在屏幕上的归一化坐标（0.50,0.50 = 正中）
function aimScreen(vm, cam) {
  if (!vm.aimPoint) return 'n/a';
  const v = vm.aimPoint.clone().applyMatrix4(vm.root.matrixWorld).project(cam);
  return ((v.x + 1) / 2).toFixed(2) + ',' + ((1 - v.y) / 2).toFixed(2);
}
