import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

/**
 * 载入 viewmodel（vector0 那套 EFT/COD 风格 M4A1 + 手部骨骼）
 * 做四件事：量尺寸 -> 转成枪口朝 -Z -> 缩放到参数长度 -> 建 AnimationMixer
 */
export async function loadWeaponModel(url, cfg) {
  const loader = new GLTFLoader();
  const gltf = await new Promise((res, rej) => loader.load(url, res, undefined, rej));

  const root = gltf.scene;
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());

  // 1) 最长轴对齐到 Z
  const axis = ['x', 'y', 'z'].reduce((m, a) => (size[a] > size[m] ? a : m), 'z');
  const outer = new THREE.Group(); // 外层：由 main 摆位
  const wrap = new THREE.Group();  // 内层：负责居中/缩放/翻向
  outer.add(wrap); wrap.add(root);
  if (axis === 'x') root.rotation.y = Math.PI / 2;
  if (axis === 'y') root.rotation.x = Math.PI / 2;
  root.position.sub(center); // 先回到原点，绕轴转
  const box2 = new THREE.Box3().setFromObject(wrap);
  const size2 = box2.getSize(new THREE.Vector3());

  // 2) 判断哪端是枪口：端部截面更细的那头
  const muzzleSign = detectMuzzleSign(root);
  if (muzzleSign > 0) wrap.rotation.y = Math.PI; // 让枪口朝 -Z

  // 3) 缩放到参数里的枪长
  const gunLength = cfg.viewmodel.gunLength;
  const s = gunLength / Math.max(size2.z, 1e-6);
  wrap.scale.setScalar(s);

  // 4) 以包围盒中心为原点，后面用 hipPos / adsPos 摆放
  const box3 = new THREE.Box3().setFromObject(wrap);
  const c3 = box3.getCenter(new THREE.Vector3());
  wrap.position.set(-c3.x, -c3.y, -c3.z);

  // 蒙皮网格关掉视锥剔除，避免手部动画时整把枪闪掉
  wrap.traverse((o) => {
    if (o.isMesh || o.isSkinnedMesh) {
      o.frustumCulled = false;
      o.castShadow = false;
      o.receiveShadow = false;
      // viewmodel 不要被雾影响
      if (o.material) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) {
          m.fog = false;
          m.envMapIntensity = 1.0;
        }
      }
    }
  });

  // 5) 动画
  const mixer = new THREE.AnimationMixer(root);
  const clips = {};
  for (const clip of gltf.animations) clips[clip.name] = clip;
  const actions = {};
  for (const [key, name] of Object.entries(cfg.anim)) {
    const clip = clips[name] || gltf.animations.find((c) => c.name.toLowerCase() === name.toLowerCase());
    if (!clip) continue;
    const a = mixer.clipAction(clip);
    a.clampWhenFinished = key === 'shoot' || key === 'reload' || key === 'switch';
    a.loop = key === 'idle' || key === 'run' ? THREE.LoopRepeat : THREE.LoopOnce;
    actions[key] = a;
  }

  const meta = {
    triangles: countTris(wrap),
    bones: countBones(wrap),
    clips: gltf.animations.map((c) => ({ name: c.name, duration: +c.duration.toFixed(3) })),
    lengthM: +size2.z.toFixed(4),
    scaleApplied: +s.toFixed(4),
    muzzleSign,
  };

  return { root: outer, wrap, mixer, actions, meta, clips };
}

function detectMuzzleSign(root) {
  const posA = [];
  const v = new THREE.Vector3();
  root.updateWorldMatrix(true, true);
  root.traverse((o) => {
    if (!o.isMesh) return;
    const geo = o.geometry;
    const attr = geo.getAttribute('position');
    if (!attr) return;
    const step = Math.max(1, Math.floor(attr.count / 400));
    for (let i = 0; i < attr.count; i += step) {
      v.fromBufferAttribute(attr, i).applyMatrix4(o.matrixWorld);
      posA.push(v.clone());
    }
  });
  if (!posA.length) return -1;
  const zs = posA.map((p) => p.z);
  const zmin = Math.min(...zs), zmax = Math.max(...zs);
  const span = zmax - zmin;
  const nearMin = posA.filter((p) => p.z < zmin + span * 0.12);
  const nearMax = posA.filter((p) => p.z > zmax - span * 0.12);
  const radii = (arr) => arr.reduce((s, p) => s + Math.hypot(p.x, p.y), 0) / arr.length;
  // 截面半径小的那头是枪口
  return radii(nearMin) < radii(nearMax) ? -1 : 1;
}

function countTris(root) {
  let n = 0;
  root.traverse((o) => {
    if (!o.isMesh) return;
    const g = o.geometry;
    n += g.index ? g.index.count / 3 : g.getAttribute('position').count / 3;
  });
  return Math.round(n);
}

function countBones(root) {
  let n = 0;
  root.traverse((o) => { if (o.isBone) n += 1; });
  return n;
}
