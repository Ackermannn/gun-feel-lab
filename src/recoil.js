import { DEG } from './tuning.js';

/**
 * 后坐：把 30 发图案拆成两路
 *   - vis（视觉冲击）：弹簧，快速回位，只影响手感和画面
 *   - aim（真实偏移）：45% 落到准心上，靠 tau 慢慢回收，需要你压枪
 * 弹簧用半隐式欧拉：dv = -k*x - c*v
 */
export class Recoil {
  constructor(cfg) {
    this.cfg = cfg;
    this.reset();
  }

  reset() {
    this.visPitch = 0; this.visYaw = 0;
    this.visPitchV = 0; this.visYawV = 0;
    this.aimPitch = 0; this.aimYaw = 0;
    this.shotIndex = 0;
    this.lastPunch = 0;
  }

  /** 每发调用一次；返回该发的原始图案（度） */
  fire(rng = Math.random) {
    const p = this.cfg.pattern[this.shotIndex % this.cfg.pattern.length];
    const j = this.cfg.recoil.jitterDeg;
    const dx = p.x + (rng() * 2 - 1) * j;
    const dy = p.y + (rng() * 2 - 1) * j;
    const share = this.cfg.recoil.patternShare;

    // 视觉冲击：直接给弹簧一个初速度（deg/s），越大越"顶"
    this.visPitchV += dy * 14;
    this.visYawV += dx * 14;

    // 真实偏移：只吃一部分
    this.aimPitch += dy * share;
    this.aimYaw += dx * share;

    this.shotIndex += 1;
    this.lastPunch = Math.min(1, Math.abs(dy) / 0.5);
    return { x: dx, y: dy };
  }

  update(dt) {
    const { stiffness: k, damping: c } = this.cfg.recoil;
    // 视觉弹簧
    const ap = -k * this.visPitch - c * this.visPitchV;
    const ay = -k * this.visYaw - c * this.visYawV;
    this.visPitchV += ap * dt; this.visYawV += ay * dt;
    this.visPitch += this.visPitchV * dt; this.visYaw += this.visYawV * dt;

    // 准心偏移：指数回收
    const tau = this.cfg.recoil.aimRecoverTauSec;
    const decay = Math.exp(-dt / tau);
    this.aimPitch *= decay;
    this.aimYaw *= decay;
  }

  /** 换弹/切枪时把准心拉回 */
  recenter() { this.aimPitch = 0; this.aimYaw = 0; }

  get cameraPitchDeg() { return this.visPitch + this.aimPitch; }
  get cameraYawDeg() { return this.visYaw + this.aimYaw; }
  get aimDeg() { return { x: this.aimYaw, y: this.aimPitch }; }
}

/** 图案前十发的横向漂移占比，供验收用 */
export function patternDriftLeftPct(pattern) {
  const head = pattern.slice(0, 10).reduce((s, p) => s + p.x, 0);
  const all = pattern.reduce((s, p) => s + p.x, 0);
  if (Math.abs(all) < 1e-6) return 0;
  return Math.abs(head) / Math.abs(all) * 100;
}

export { DEG };
