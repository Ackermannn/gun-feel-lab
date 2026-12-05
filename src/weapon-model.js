import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

/**
 * 载入 viewmodel（vector0 那套 FPS 视角 M4A1 + 手部骨骼）
 * 流程：挑出枪身网格 -> 最长轴对齐到 Z -> 判枪口朝向 -> 缩放到枪长 -> 居中
 * 手臂默认隐藏：蒙皮骨架和枪身网格的绑定原点不一致，同时显示会错位。
 */
export async function loadWeaponModel(url, cfg) {
  const loader = new GLTFLoader();
  const gltf = await new Promise((res, rej) => loader.load(url, res, undefined, rej));

  const root = gltf.scene;
  root.updateWorldMatrix(true, true);

  const showArms = cfg.viewmodel.showArms === true;
  // 手臂蒙皮网格单独收集；初始可见性由 cfg 决定，不在此处永久写死 false，
  // 后续面板切换在帧循环里实时重放 visible。
  const armsMeshes = [];
  root.traverse((o) => {
    if (o.isSkinnedMesh) {
      armsMeshes.push(o);
      o.visible = showArms;
    }
  });

  // 尺度和朝向永远只按枪身算：手臂的 bind-pose 会把包围盒撑到十几倍
  const gun = selectGun(root, false);
  const size = gun.box.getSize(new THREE.Vector3());
  const center = gun.box.getCenter(new THREE.Vector3());

  const outer = new THREE.Group(); // 外层：由 main 摆位
  const wrap = new THREE.Group();  // 内层：负责居中/缩放/翻向
  outer.add(wrap); wrap.add(root);

  // 1) 最长轴对齐到 Z
  const axis = ['x', 'y', 'z'].reduce((m, a) => (size[a] > size[m] ? a : m), 'z');
  if (axis === 'x') root.rotation.y = Math.PI / 2;
  if (axis === 'y') root.rotation.x = Math.PI / 2;
  root.position.sub(center);

  const size2 = selectGun(wrap, false).box.getSize(new THREE.Vector3());

  // 2) 判枪口朝向：本模型原生枪口已朝 -Z（侧视截图确认），检测结果为 1 时不翻
  const muzzleSign = cfg.viewmodel.forceMuzzleSign != null ? cfg.viewmodel.forceMuzzleSign : detectMuzzleSign(gun.meshes);
  if (muzzleSign < 0) wrap.rotation.y = Math.PI;

  // 3) 缩放到参数里的枪长
  const s = (cfg.viewmodel.gunLength * (cfg.viewmodel.modelScaleK || 1)) / Math.max(size2.z, 1e-6);
  wrap.scale.setScalar(s);

  // 4) 以枪身包围盒中心为原点
  const box3 = selectGun(wrap, false).box;
  const c3 = box3.getCenter(new THREE.Vector3());
  wrap.position.set(-c3.x, -c3.y, -c3.z);

  // 4.5) 收集手臂骨骼（武器关节排除）。骨架父子链保持原样不重排，
  // 手臂偏移/缩放/旋转在帧循环里按骨骼世界矩阵叠加，避免重排导致蒙皮错位。
  const armBones = [];
  root.traverse((o) => { if (o.isBone && !/^weapon/.test(o.name || '')) armBones.push(o); });

  wrap.traverse((o) => {
    if (o.isMesh || o.isSkinnedMesh) {
      o.frustumCulled = false;
      o.castShadow = false;
      o.receiveShadow = false;
      if (o.material) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) { m.fog = false; m.envMapIntensity = 1.0; }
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

  // 5.5) 以后续稳态实际播放的 Idle 姿态采样后照门参考点。
  // gltf 静止骨架姿态与 Idle 片段里 weapon / weapon.001 骨骼的常驻姿态并不一致
  // （片段首帧即一套偏移姿态，首尾帧基本重合，不是来回摆动）；若按加载瞬间的
  // 静止骨架采样，开镜时 -aim.x / -aim.y 的补偿会对到画面上并不存在的点，
  // 瞄具随之偏出屏幕中心、枪身被顶到近前。这里先把 Idle 姿态烘焙到骨骼上再取点。
  const idleAction = actions.idle;
  if (idleAction) {
    idleAction.play();
    idleAction.setEffectiveWeight(1);
    idleAction.time = 0;
    mixer.update(0);
  }
  outer.updateMatrixWorld(true);
  // 开镜对准基准：优先取照门缺口中心（左右立柱内缘顶角中点）；分簇失败退回
  // 后带上缘单点兜底。notch 结构同时挂到 __vm，探针从运行时活值读数，不另存几何常量。
  const notch = findNotchPoint(gun.meshes, wrap);
  const aimPoint = notch ? notch.center.clone() : findAimPoint(gun.meshes, wrap);

  const meta = {
    triangles: countTris(wrap),
    bones: countBones(wrap),
    armsVisible: showArms,
    meshCount: gun.meshes.length,
    meshInfo: gun.meshes.map((o) => {
      const g = o.geometry; if (!g.boundingBox) g.computeBoundingBox();
      const b = g.boundingBox.clone().applyMatrix4(o.matrixWorld);
      const s = b.getSize(new THREE.Vector3());
      return o.name + ':' + s.x.toFixed(2) + '/' + s.y.toFixed(2) + '/' + s.z.toFixed(2);
    }),
    gunBoxSize: [+size.x.toFixed(3), +size.y.toFixed(3), +size.z.toFixed(3)],
    gunMeasuredLength: +size2.z.toFixed(4),
    scaleApplied: +s.toFixed(4),
    axisAligned: axis,
    muzzleSign,
  };

  // 枪身非蒙皮网格：供探针/后续锚点参考（不参与手臂蒙皮）
  const gunMeshes = gun.meshes;

  // 调试/探针：把实例挂到全局，便于 CDP 读取骨骼世界矩阵与包围盒（不影响渲染）
  // notch 为缺口中心取点结果（center/left/right 均 outer 系）；兜底时为 null，
  // aimSource 标明当前 aimPoint 来自缺口中心还是上缘单点兜底，探针据此选口径。
  const notchPub = notch
    ? { center: notch.center.clone(), left: notch.left.clone(), right: notch.right.clone(), clusterCount: notch.clusterCount }
    : null;
  if (typeof window !== 'undefined') {
    window.__vm = { root: outer, wrap, armBones, armsMeshes, gunMeshes, mixer, actions, aimPoint, notch: notchPub, aimSource: notch ? 'notch-center' : 'aimpoint-fallback', meta };
  }

  return { root: outer, wrap, armBones, armsMeshes, gunMeshes, mixer, actions, meta, aimPoint, notch: notchPub, aimSource: notch ? 'notch-center' : 'aimpoint-fallback', clips };
}

/**
 * 从模型里挑出「枪身」网格：先按包围盒对角线长度排序，取最大那块，
 * 再只保留离它 2.5 个身长以内的网格（排除模型里零散的远距离碎件）。
 */
function selectGun(obj, includeArms) {
  obj.updateWorldMatrix(true, true);
  const items = [];
  obj.traverse((o) => {
    if (!o.isMesh) return;
    if (o.isSkinnedMesh && !includeArms) return;
    const g = o.geometry;
    if (!g.boundingBox) g.computeBoundingBox();
    const b = g.boundingBox.clone().applyMatrix4(o.matrixWorld);
    const d = b.getSize(new THREE.Vector3()).length();
    items.push({ o, b, d });
  });
  if (!items.length) {
    const box = new THREE.Box3().setFromObject(obj);
    return { meshes: [], box };
  }
  items.sort((a, b) => b.d - a.d);
  const mainC = items[0].b.getCenter(new THREE.Vector3());
  const tol = Math.max(items[0].d * 2.5, 1e-3);
  const kept = items.filter((it) => it.b.getCenter(new THREE.Vector3()).distanceTo(mainC) <= tol);
  const box = new THREE.Box3();
  for (const it of kept) box.union(it.b);
  return { meshes: kept.map((it) => it.o), box };
}

function detectMuzzleSign(meshes) {
  const pts = [];
  const v = new THREE.Vector3();
  for (const o of meshes) {
    const attr = o.geometry.getAttribute('position');
    if (!attr) continue;
    const step = Math.max(1, Math.floor(attr.count / 400));
    for (let i = 0; i < attr.count; i += step) {
      v.fromBufferAttribute(attr, i).applyMatrix4(o.matrixWorld);
      pts.push(v.clone());
    }
  }
  if (!pts.length) return -1;
  const zs = pts.map((p) => p.z);
  const zmin = Math.min(...zs), zmax = Math.max(...zs);
  const span = Math.max(zmax - zmin, 1e-6);
  const nearMin = pts.filter((p) => p.z < zmin + span * 0.12);
  const nearMax = pts.filter((p) => p.z > zmax - span * 0.12);
  const radii = (arr) => arr.reduce((s, p) => s + Math.hypot(p.x, p.y), 0) / (arr.length || 1);
  return radii(nearMin) < radii(nearMax) ? -1 : 1;
}

/**
 * 后照门参考点：取枪身最靠后 20%（+Z 一端）的顶点里 Y 最高的那个。
 * 返回 outer（vm.root）坐标系下的点，供开镜时把瞄具对齐到屏幕中心。
 */
function findAimPoint(meshes, wrap) {
  const v = new THREE.Vector3();
  const box = new THREE.Box3();
  const pts = [];
  for (const o of meshes) {
    const attr = o.geometry.getAttribute('position');
    if (!attr) continue;
    for (let i = 0; i < attr.count; i += 1) {
      v.fromBufferAttribute(attr, i).applyMatrix4(o.matrixWorld);
      pts.push(v.clone());
      box.expandByPoint(v);
    }
  }
  if (!pts.length) return new THREE.Vector3();
  const zmax = box.max.z;
  const band = box.max.z - (box.max.z - box.min.z) * 0.2;
  const rear = pts.filter((p) => p.z >= band);
  let best = rear[0] || pts[0];
  for (const p of rear) if (p.y > best.y) best = p;
  // 直接取该最高顶点自身的 X：本模型后照门偏在枪身中线一侧，
  // 此前套整枪包围盒中线会把瞄具顶偏到画面左边。
  return new THREE.Vector3(best.x, best.y, best.z);
}

/**
 * 照门缺口参考点（outer 系）：
 * 1) 取后带（最靠后 20%，+Z 一端）顶点；
 * 2) 只留顶端一档（距后带最高点 ≤3mm），排除下沿机匣、导轨侧翼与护翼；
 * 3) 按 x 聚簇（相邻间隔 >6mm 分簇），最左 / 最右簇即两根立柱，中间簇为缺口中柱，丢弃；
 * 4) 每簇取自身最上一档顶点的平均，作为立柱内缘顶角；缺口中心 = 两顶角中点。
 * 返回 { center, left, right, clusterCount }：center 供开镜补偿，left/right 供探针
 * 在真实相机屏幕上复核立柱中点；不再取单个极值顶点（那只是缺口的一个角）。样本不足返回 null。
 * 注：本模型没有专用瞄具骨骼/网格标记，后带启发式只能圈到瞄具附近上缘；
 * 真正的立柱几何归属属于下一轮 loader 侧改进（见《织码-第二轮技术调研.md》）。
 */
function findNotchPoint(meshes) {
  const v = new THREE.Vector3();
  const box = new THREE.Box3();
  const pts = [];
  for (const o of meshes) {
    const attr = o.geometry.getAttribute('position');
    if (!attr) continue;
    for (let i = 0; i < attr.count; i += 1) {
      v.fromBufferAttribute(attr, i).applyMatrix4(o.matrixWorld);
      pts.push(v.clone());
      box.expandByPoint(v);
    }
  }
  if (pts.length < 4) return null;
  const band = box.max.z - (box.max.z - box.min.z) * 0.2;
  const rear = pts.filter((p) => p.z >= band);
  if (rear.length < 4) return null;

  const yMax = Math.max(...rear.map((p) => p.y));
  const top = rear.filter((p) => p.y >= yMax - 0.003);
  if (top.length < 4) return null;

  const xs = top.map((p) => p.x).sort((a, b) => a - b);
  const clusters = [[xs[0]]];
  for (let i = 1; i < xs.length; i += 1) {
    if (xs[i] - xs[i - 1] > 0.006) clusters.push([]);
    clusters[clusters.length - 1].push(xs[i]);
  }
  if (clusters.length < 2) return null;

  const avg = (a) => a.reduce((s, x) => s + x, 0) / a.length;
  const corner = (xc) => {
    const members = top.filter((p) => Math.abs(p.x - xc) <= 0.004);
    const cyMax = Math.max(...members.map((p) => p.y));
    const hi = members.filter((p) => p.y >= cyMax - 0.002);
    return new THREE.Vector3(
      xc,
      hi.reduce((s, p) => s + p.y, 0) / hi.length,
      hi.reduce((s, p) => s + p.z, 0) / hi.length,
    );
  };
  const left = corner(avg(clusters[0]));
  const right = corner(avg(clusters[clusters.length - 1]));
  const center = new THREE.Vector3((left.x + right.x) / 2, (left.y + right.y) / 2, (left.z + right.z) / 2);
  return { center, left, right, clusterCount: clusters.length };
}

function countTris(root) {
  let n = 0;
  root.traverse((o) => {
    if (!o.isMesh || !o.visible) return;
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
