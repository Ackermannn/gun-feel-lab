import * as THREE from 'three';
import { boxFromSpec } from './ballistics.js';

function makeBullseyeTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#e8e6df'; g.fillRect(0, 0, 256, 256);
  for (let i = 6; i >= 0; i -= 1) {
    const r = 20 + i * 16;
    g.beginPath(); g.arc(128, 128, r, 0, Math.PI * 2);
    g.fillStyle = i % 2 === 0 ? '#cf3325' : '#f2efe6';
    g.fill();
  }
  g.beginPath(); g.arc(128, 128, 7, 0, Math.PI * 2); g.fillStyle = '#1b1b1b'; g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

const easeOutCubic = (k) => 1 - Math.pow(1 - k, 3);
const clamp01 = (v) => Math.max(0, Math.min(1, v));

/**
 * 倒地角度：前 72% 行程快速倒下（easeOutCubic），落地后留一个 10% 的小幅回弹缓冲，
 * 最后回到最终躺平角；角度幅值不会超过最终角，避免牌面扎进地面。
 */
function fallAngle(k, final) {
  const a = easeOutCubic(clamp01(k / 0.72));
  const bounceT = clamp01((k - 0.72) / 0.28);
  const lift = 0.10 * Math.sin(Math.PI * bounceT);
  return final * (a - lift);
}

/**
 * 靶场：每靶独立累计伤害，致死绕底边向后翻倒，倒地期间不参与命中判定，
 * 停留 downMs 后自动起身；横移靶的横移相位由 this.time 连续驱动，起身不跳变。
 *
 * 四态：up（立着，可命中）→ falling（翻倒中，不可命中）→ down（躺平，不可命中）
 *       → standing（起身中，不可命中）→ up（回满血量，恢复可命中）。
 */
export class Range {
  constructor(cfg, scene) {
    this.cfg = cfg;
    this.specs = cfg.range.targets.map((s) => ({ ...s }));
    this.time = 0;
    this.texture = makeBullseyeTexture();
    this.group = new THREE.Group();
    scene.add(this.group);
    this.items = [];

    // 构造时的默认值仅作兜底；每帧 update 会实时从 cfg.range.down 重读，缺字段回落到这里
    const down = cfg.range.down || {};
    this.def = {
      hp: down.hp ?? 100,
      fallMs: down.fallMs ?? 350,
      downMs: down.downMs ?? 4000,
      standUpMs: down.standUpMs ?? 600,
      fallAngleDeg: down.fallAngleDeg ?? 90,
    };
    this.down = { ...this.def };

    for (const spec of this.specs) {
      // 以靶底边地面为枢轴，翻倒/起身都绕这个轴
      const rig = new THREE.Group();
      rig.position.set(spec.x, 0, spec.z);
      this.group.add(rig);

      const plane = new THREE.Mesh(
        new THREE.PlaneGeometry(spec.w, spec.h),
        new THREE.MeshStandardMaterial({
          map: this.texture,
          roughness: 0.75,
          metalness: 0.0,
          emissive: new THREE.Color(0x000000),
          // 双面：翻倒后牌面朝下也不会穿帮成背面镂空
          side: THREE.DoubleSide,
          // P3-10：多边形深度偏置，把牌面往相机方向压，落地时不与地面共面抢深度
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        }),
      );
      plane.position.set(0, cfg.range.eyeHeight + 0.12 - spec.h / 2, 0);
      rig.add(plane);

      const pole = new THREE.Mesh(
        new THREE.CylinderGeometry(0.022, 0.022, cfg.range.eyeHeight + 0.12 - spec.h + 0.02, 8),
        new THREE.MeshStandardMaterial({ color: 0x3a4048, roughness: 0.6, metalness: 0.5 }),
      );
      pole.position.set(0, (cfg.range.eyeHeight + 0.12 - spec.h) / 2, -0.02);
      rig.add(pole);

      // 底座几何由 range.base 配置驱动：square（方形座）/ ring（圆环）/ 省略则不落地座
      const baseCfg = cfg.range.base || {};
      const baseShape = baseCfg.shape || 'ring';
      const baseMat = new THREE.MeshBasicMaterial({
        color: baseCfg.color ?? 0x2b3540,
        transparent: true,
        opacity: baseCfg.opacity ?? 0.75,
        side: THREE.DoubleSide,
      });
      let base = null;
      if (baseShape === 'square') {
        const side = baseCfg.side ?? 0.4;
        const thick = baseCfg.thickness ?? 0.012;
        base = new THREE.Mesh(new THREE.BoxGeometry(side, thick, side), baseMat);
        base.position.set(0, thick / 2, 0);
      } else if (baseShape === 'ring') {
        const outer = baseCfg.side ?? 0.44;
        base = new THREE.Mesh(new THREE.RingGeometry(0.02, outer / 2, 24), baseMat);
        base.rotation.x = -Math.PI / 2;
        base.position.set(0, 0.002, 0);
      }
      if (base) rig.add(base);

      this.items.push({
        spec, rig, plane, pole, base,
        flash: 0,
        hp: this.def.hp,
        state: 'up',
        t: 0,
        angle: 0,
      });
    }
  }

  update(dt) {
    this.time += dt;
    // 面板/URL 改了 range.down 后实时生效；缺字段回落到构造兜底，避免整段被覆盖后变成 undefined
    const raw = (this.cfg.range && this.cfg.range.down) || {};
    this.down = {
      hp: raw.hp ?? this.def.hp,
      fallMs: raw.fallMs ?? this.def.fallMs,
      downMs: raw.downMs ?? this.def.downMs,
      standUpMs: raw.standUpMs ?? this.def.standUpMs,
      fallAngleDeg: raw.fallAngleDeg ?? this.def.fallAngleDeg,
    };
    const fallRad = -this.down.fallAngleDeg * Math.PI / 180;
    const fallMs = Math.max(this.down.fallMs, 1);
    const standUpMs = Math.max(this.down.standUpMs, 1);

    for (const it of this.items) {
      const { spec } = it;
      // 横移相位由连续的 this.time 驱动，倒地/起身期间不重置，起身后方向与相位连续
      const x = spec.mover ? spec.x + Math.sin(this.time * Math.PI * 2 * spec.mover.hz) * spec.mover.amp : spec.x;
      it.rig.position.x = x;

      if (it.state === 'falling') {
        it.t += dt * 1000;
        const k = clamp01(it.t / fallMs);
        it.angle = fallAngle(k, fallRad);
        if (k >= 1) { it.state = 'down'; it.t = 0; it.angle = fallRad; }
      } else if (it.state === 'down') {
        it.t += dt * 1000;
        if (it.t >= this.down.downMs) { it.state = 'standing'; it.t = 0; }
      } else if (it.state === 'standing') {
        it.t += dt * 1000;
        const k = clamp01(it.t / standUpMs);
        it.angle = fallRad * (1 - easeOutCubic(k));
        if (k >= 1) {
          it.state = 'up';
          it.t = 0;
          it.angle = 0;
          it.hp = this.down.hp;
        }
      }
      it.rig.rotation.x = it.angle;

      if (it.flash > 0) {
        it.flash = Math.max(0, it.flash - dt * 6);
        it.plane.material.emissive.setScalar(it.flash * 0.9);
        it.plane.material.emissive.setRGB(it.flash * 0.9, it.flash * 0.25, it.flash * 0.15);
      }
    }
  }

  /** 给 ballistics 用的世界 AABB：只有立着的靶可被命中；falling/down/standing 一律不返回 */
  boxes() {
    return this.items
      .filter((it) => it.state === 'up')
      .map((it) => {
        const spec = { ...it.spec, x: it.rig.position.x };
        const b = boxFromSpec(spec, this.cfg.range.eyeHeight);
        b.id = it.spec.id;
        return b;
      });
  }

  /**
   * 累计一次命中伤害。返回 { killed, absorbed, hp }。
   * 非 up 状态的靶吸收子弹但不计命中（boxes() 已先行排除，这里再兜底一道）。
   */
  applyHit(id, part, dmg) {
    const it = this.items.find((i) => i.spec.id === id);
    if (!it) return { killed: false, absorbed: true, hp: 0 };
    if (it.state !== 'up') return { killed: false, absorbed: true, hp: it.hp };
    it.hp -= dmg;
    it.flash = 1;
    if (it.hp <= 0) {
      it.state = 'falling';
      it.t = 0;
      return { killed: true, absorbed: false, hp: Math.max(0, it.hp) };
    }
    return { killed: false, absorbed: false, hp: it.hp };
  }

  /** 命中闪红（保留旧接口，内部走 applyHit 的 flash） */
  hit(id) {
    const it = this.items.find((i) => i.spec.id === id);
    if (it) it.flash = 1;
  }

  /** 调试/验收用：每靶当前血量、状态、角度与当前横移位置 */
  status() {
    return this.items.map((it) => ({
      id: it.spec.id,
      hp: +it.hp.toFixed(1),
      state: it.state,
      angle: +(it.angle * 180 / Math.PI).toFixed(1),
      x: +it.rig.position.x.toFixed(3),
      z: it.spec.z,
    }));
  }
}
