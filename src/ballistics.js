import { DEG } from './tuning.js';

/** 散布模型：基础 + 连发膨胀 + 移动/滞空惩罚，膨胀会按 recoverDegPerSec 自动回收 */
export class Spread {
  constructor(cfg) {
    this.cfg = cfg;
    this.bloom = 0;
  }
  reset() { this.bloom = 0; }
  onShot() {
    const s = this.cfg.spread;
    this.bloom = Math.min(s.capDeg, this.bloom + s.perShotDeg);
  }
  update(dt) {
    const s = this.cfg.spread;
    this.bloom = Math.max(0, this.bloom - s.recoverDegPerSec * dt);
  }
  /** state: { ads, speed01, airborne } */
  deg(state) {
    const s = this.cfg.spread;
    const base = state.ads ? s.adsDeg : s.hipDeg;
    const move = s.moveDeg * (state.speed01 || 0);
    const air = state.airborne ? s.airDeg : 0;
    return base + this.bloom + move + air;
  }
}

/** 在圆锥里采一个方向（半角 halfDeg），返回单位向量 */
export function sampleCone(dir, halfDeg, rng = Math.random) {
  if (halfDeg <= 0) return dir.clone ? dir.clone() : { ...dir };
  const half = halfDeg * DEG;
  const r = half * Math.sqrt(rng());
  const theta = rng() * Math.PI * 2;
  // 构造与 dir 垂直的基
  const up = Math.abs(dir.y) > 0.95 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
  const rx = normalize(cross(dir, up));
  const ry = normalize(cross(dir, rx));
  const out = {
    x: dir.x + (rx.x * Math.cos(theta) + ry.x * Math.sin(theta)) * Math.tan(r),
    y: dir.y + (rx.y * Math.cos(theta) + ry.y * Math.sin(theta)) * Math.tan(r),
    z: dir.z + (rx.z * Math.cos(theta) + ry.z * Math.sin(theta)) * Math.tan(r),
  };
  return normalize(out);
}

export function normalize(v) {
  const l = Math.hypot(v.x, v.y, v.z) || 1;
  return { x: v.x / l, y: v.y / l, z: v.z / l };
}
export function cross(a, b) {
  return { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x };
}

/** 射线 / AABB 求交（slab 法），返回最近命中 t 或 null */
export function rayAABB(origin, dir, min, max) {
  let tmin = 0, tmax = Infinity;
  for (const ax of ['x', 'y', 'z']) {
    const d = dir[ax];
    if (Math.abs(d) < 1e-9) {
      if (origin[ax] < min[ax] || origin[ax] > max[ax]) return null;
      continue;
    }
    const inv = 1 / d;
    let t1 = (min[ax] - origin[ax]) * inv;
    let t2 = (max[ax] - origin[ax]) * inv;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }
  return tmin > 0 ? tmin : null;
}

/** 靶子（盒子表示）命中判定，返回部位与伤害 */
export function castShot(origin, dir, targets) {
  let best = null;
  for (const t of targets) {
    const hit = rayAABB(origin, dir, t.min, t.max);
    if (hit === null) continue;
    if (best === null || hit < best.dist) best = { target: t, dist: hit };
  }
  if (!best) return { hit: false, dist: Infinity };
  const p = { x: origin.x + dir.x * best.dist, y: origin.y + dir.y * best.dist, z: origin.z + dir.z * best.dist };
  const t = best.target;
  const height = t.max.y - t.min.y;
  let part = 'body';
  if (t.headOnly) part = 'head';
  else if (p.y > t.max.y - Math.min(0.22, height * 0.25)) part = 'head';
  return { hit: true, target: t, part, point: p, dist: best.dist };
}

export function damageFor(cfg, part) {
  return cfg.damage[part] ?? cfg.damage.body;
}

/** 从靶子配置生成 AABB（保持世界坐标，横移靶由 targets.js 每帧更新） */
export function boxFromSpec(spec, eyeHeight = 1.65) {
  const centerX = spec.x;
  const top = eyeHeight + 0.12;
  return {
    id: spec.id,
    headOnly: spec.h === spec.h && spec.h < 0.5,
    centerX,
    min: { x: centerX - spec.w / 2, y: top - spec.h, z: spec.z - spec.d / 2 },
    max: { x: centerX + spec.w / 2, y: top, z: spec.z + spec.d / 2 },
  };
}

export { DEG };
