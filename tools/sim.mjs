#!/usr/bin/env node
/**
 * 无头跑分：不开浏览器，只跑纯逻辑模块，产出 metrics/latest.json
 * 用法： node tools/sim.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hydrate, DEG } from '../src/tuning.js';
import { Weapon } from '../src/weapon-fsm.js';
import { Recoil, patternDriftLeftPct } from '../src/recoil.js';
import { Spread, sampleCone, castShot, damageFor, boxFromSpec } from '../src/ballistics.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cfg = hydrate(
  JSON.parse(fs.readFileSync(path.join(ROOT, 'config/weapon.config.json'), 'utf8')),
  JSON.parse(fs.readFileSync(path.join(ROOT, 'config/recoil-pattern.json'), 'utf8')),
);

// ---------- 1. 开镜耗时 ----------
function measureAds() {
  const w = new Weapon(cfg);
  const input = { aim: true, fire: false, sprint: false, reload: false };
  let t = 0;
  while (w.adsProgress < 1 && t < 1000) {
    w.update(1, input);
    t += 1;
  }
  return t;
}

// ---------- 2. 首发散布 sigma ----------
function measureSigma(samples = 4000) {
  const spread = new Spread(cfg);
  const dir = { x: 0, y: 0, z: -1 };
  const sx = [], sy = [];
  for (let i = 0; i < samples; i += 1) {
    const d = sampleCone(dir, spread.deg({ ads: true, speed01: 0 }), Math.random);
    sx.push(Math.atan2(d.x, -d.z) / DEG);
    sy.push(Math.atan2(d.y, -d.z) / DEG);
  }
  const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
  const std = (a, m) => Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / a.length);
  return { sigmaX: std(sx, mean(sx)), sigmaY: std(sy, mean(sy)), halfDeg: spread.deg({ ads: true, speed01: 0 }) };
}

// ---------- 3. 靶场 AABB ----------
const boxes = cfg.range.targets.map((s) => boxFromSpec(s, cfg.range.eyeHeight));
const origin = { x: 0, y: cfg.range.eyeHeight, z: 0 };

// ---------- 4. TTK：25m 头靶 + 10m 胸靶各跑 N 次 ----------
function measureTtk(targetId, rounds = 200) {
  const box = boxes.find((b) => b.id === targetId);
  const perShot = cfg.shotIntervalMs;
  const results = [];
  for (let r = 0; r < rounds; r += 1) {
    const spread = new Spread(cfg);
    const recoil = new Recoil(cfg);
    // 瞄靶中心
    const cx = (box.min.x + box.max.x) / 2;
    const cy = (box.min.y + box.max.y) / 2;
    const base = { x: cx - origin.x, y: cy - origin.y, z: box.min.z - 1 - origin.z };
    const l = Math.hypot(base.x, base.y, base.z);
    const aim0 = { x: base.x / l, y: base.y / l, z: base.z / l };

    let hp = 100;
    let shots = 0;
    let t = 0;
    let firstHitAt = null;
    const hitParts = { head: 0, body: 0, limb: 0 };
    while (hp > 0 && shots < 40) {
      // 每发：把后坐的真实偏移转成角度，压枪由人，这里假设人不压
      const aim = { ...aim0 };
      const up = Math.abs(aim.y) > 0.95 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
      const rx = { x: aim.y * up.z - aim.z * up.y, y: aim.z * up.x - aim.x * up.z, z: aim.x * up.y - aim.y * up.x };
      const rl = Math.hypot(rx.x, rx.y, rx.z) || 1;
      const rxN = { x: rx.x / rl, y: rx.y / rl, z: rx.z / rl };
      const ry = { x: aim.z * rxN.y - aim.y * rxN.z, y: aim.x * rxN.z - aim.z * rxN.x, z: aim.y * rxN.x - aim.x * rxN.y };
      const pitch = recoil.cameraPitchDeg * DEG;
      const yawOff = recoil.cameraYawDeg * DEG;
      const d0 = {
        x: aim.x + ry.x * pitch + rxN.x * yawOff,
        y: aim.y + ry.y * pitch + rxN.y * yawOff,
        z: aim.z + ry.z * pitch + rxN.z * yawOff,
      };
      const dl = Math.hypot(d0.x, d0.y, d0.z);
      const d1 = { x: d0.x / dl, y: d0.y / dl, z: d0.z / dl };
      const d = sampleCone(d1, spread.deg({ ads: true, speed01: 0 }), Math.random);
      const hit = castShot(origin, d, boxes);
      shots += 1;
      if (hit.hit) {
        const part = hit.part;
        hitParts[part] = (hitParts[part] || 0) + 1;
        hp -= damageFor(cfg, part);
        if (firstHitAt === null) firstHitAt = t;
      }
      recoil.fire(Math.random);
      recoil.update(perShot / 1000);
      spread.onShot();
      spread.update(perShot / 1000);
      t += perShot;
    }
    results.push({ shots, ms: Math.round(t), firstHitAt: firstHitAt === null ? null : Math.round(firstHitAt), hitParts });
  }
  const avgShots = results.reduce((s, r) => s + r.shots, 0) / results.length;
  const avgMs = results.reduce((s, r) => s + r.ms, 0) / results.length;
  const killRate = results.filter((r) => r.ms < 1500).length / results.length;
  return { targetId, avgShots: +avgShots.toFixed(2), avgTtkMs: Math.round(avgMs), killRate, sample: results[0] };
}

// ---------- 5. 30 发连射的准心爬升 ----------
function measureClimb() {
  const recoil = new Recoil(cfg);
  let visPeak = 0;
  for (let i = 0; i < 30; i += 1) {
    recoil.fire(() => 0.5); // 去掉抖动，只看图案
    recoil.update(cfg.shotIntervalMs / 1000);
    visPeak = Math.max(visPeak, Math.abs(recoil.visPitch));
  }
  return {
    endAimPitchDeg: +recoil.aimPitch.toFixed(2),
    endAimYawDeg: +recoil.aimYaw.toFixed(2),
    peakVisPitchDeg: +visPeak.toFixed(2),
  };
}

const adsMs = measureAds();
const sigma = measureSigma();
const ttk10 = measureTtk('t10');
const ttk25 = measureTtk('t25');
const climb = measureClimb();

const out = {
  generatedAt: new Date().toISOString(),
  hardware: 'node（无 GPU，仅逻辑层）',
  adsMs,
  firstShotSigmaDeg: +sigma.sigmaX.toFixed(3),
  firstShotHalfAngleDeg: +sigma.halfDeg.toFixed(3),
  ttk: { body10m: ttk10, head25m: ttk25 },
  patternDriftLeftPct: +patternDriftLeftPct(cfg.pattern).toFixed(1),
  burst30: climb,
  damagePerShot: cfg.damage,
  shotsToKillBody: Math.ceil(100 / cfg.damage.body),
  rubric: {
    adsMs: { target: '220-260', value: adsMs, pass: adsMs >= 220 && adsMs <= 260 },
    sigma: { target: '<0.15°', value: +sigma.sigmaX.toFixed(3), pass: sigma.sigmaX < 0.15 },
    ttkBody: { target: '3 发 / ~350ms', value: `${ttk10.avgShots} 发 / ${ttk10.avgTtkMs}ms`, pass: ttk10.avgShots <= 3 },
    driftLeft: { target: '<15%', value: +patternDriftLeftPct(cfg.pattern).toFixed(1), pass: patternDriftLeftPct(cfg.pattern) < 15 },
  },
};

fs.mkdirSync(path.join(ROOT, 'metrics'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'metrics/latest.json'), JSON.stringify(out, null, 2) + '\n');

console.log('=== gun-feel-lab 逻辑跑分 ===');
console.log(`开镜        ${adsMs} ms        (目标 220-260)`);
console.log(`首发 σ      ${sigma.sigmaX.toFixed(3)}°      (目标 <0.15)`);
console.log(`10m 胸靶    ${ttk10.avgShots} 发 / ${ttk10.avgTtkMs} ms`);
console.log(`25m 头靶    ${ttk25.avgShots} 发 / ${ttk25.avgTtkMs} ms`);
console.log(`30 发后准心偏移 ${climb.endAimPitchDeg}° 竖直 / ${climb.endAimYawDeg}° 横向（峰值视觉 ${climb.peakVisPitchDeg}°）`);
console.log(`前 10 发横漂占比 ${patternDriftLeftPct(cfg.pattern).toFixed(1)}%  (目标 <15%)`);
console.log('→ metrics/latest.json');
