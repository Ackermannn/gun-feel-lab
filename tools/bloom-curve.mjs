#!/usr/bin/env node
/**
 * 连发散布曲线探针（纯逻辑，不开浏览器）
 *
 * 直接实例化 src/ballistics.js 的 Spread，按武器射速（rpm → 发间隔）以
 * 1/120s 固定逻辑步长推进 update(dt)，逐发读取开镜 / 腰射两条散布曲线，
 * 并给出：触顶发数、停火回零时间、短点射 / 满梭后的停顿残留。
 *
 * 用法：
 *   node tools/bloom-curve.mjs                # 读 config/weapon.config.json
 *   node tools/bloom-curve.mjs --json-only    # 只输出 JSON
 *
 * 输出：控制台曲线表 + metrics/bloom-curve.json（回归快照）
 *
 * 取数顺序（与 src/main.js 开火帧运行时一致）：
 *   degFirst     —— 先 spread.deg() 打这一枪，再 spread.onShot()（改动后）
 *   onShotFirst  —— 先 spread.onShot()，再 spread.deg()（改动前旧顺序）
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hydrate } from '../src/tuning.js';
import { Spread } from '../src/ballistics.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LOGIC_DT = 1 / 120; // 与 main.js 的 LOGIC_DT 对齐
const ROUNDS = 30;
const PAUSE_SEC = 0.5; // 点射停顿判定口径：>0.5s

const cfg = hydrate(
  JSON.parse(fs.readFileSync(path.join(ROOT, 'config/weapon.config.json'), 'utf8')),
  JSON.parse(fs.readFileSync(path.join(ROOT, 'config/recoil-pattern.json'), 'utf8')),
);

/** 复刻主循环：连发 ROUNDS 发，每发之间按 LOGIC_DT 步长回收 */
function runBurst(baseCfg, { order = 'degFirst', rounds = ROUNDS } = {}) {
  const spread = new Spread(baseCfg);
  const interval = baseCfg.shotIntervalMs / 1000;
  const rows = [];
  let capShot = null;

  for (let k = 1; k <= rounds; k += 1) {
    const stateAds = { ads: true, speed01: 0, airborne: false };
    const stateHip = { ads: false, speed01: 0, airborne: false };

    if (order === 'degFirst') {
      // 先读这一枪的锥角，再把本发膨胀算到下一发
      const adsDeg = spread.deg(stateAds);
      const hipDeg = spread.deg(stateHip);
      spread.onShot();
      rows.push({ shot: k, adsDeg, hipDeg, bloom: spread.bloom });
    } else {
      // 旧顺序：先膨胀再读角，第一发就被本发 +perShotDeg 污染
      spread.onShot();
      rows.push({
        shot: k,
        adsDeg: spread.deg(stateAds),
        hipDeg: spread.deg(stateHip),
        bloom: spread.bloom,
      });
    }

    if (capShot === null && spread.bloom >= baseCfg.spread.capDeg - 1e-9) {
      capShot = k;
    }

    // 发间隔内逐逻辑步回收（与 main.js 每步 spread.update(LOGIC_DT) 对齐）
    let remain = interval;
    while (remain > 1e-9) {
      const step = Math.min(LOGIC_DT, remain);
      spread.update(step);
      remain -= step;
    }
  }

  // 停火回零：从最后一发后的 bloom 继续推进，记到归 0 的时长
  let zeroTime = 0;
  let guard = 0;
  while (spread.bloom > 1e-9 && guard < 100000) {
    spread.update(LOGIC_DT);
    zeroTime += LOGIC_DT;
    guard += 1;
  }

  // 满梭后停顿 PAUSE_SEC 的残留：从峰值 cap 直接线性回收（与 update 同一模型）
  const residualAfterPause = (bloom, sec) => Math.max(0, bloom - baseCfg.spread.recoverDegPerSec * sec);

  return {
    rows: rows.map((r) => ({
      shot: r.shot,
      adsDeg: +r.adsDeg.toFixed(4),
      hipDeg: +r.hipDeg.toFixed(4),
      bloom: +r.bloom.toFixed(4),
    })),
    capShot,
    firstShotAdsDeg: +rows[0].adsDeg.toFixed(4),
    zeroTimeSec: +zeroTime.toFixed(4),
    residualFullMagAfterPauseSec: +residualAfterPause(baseCfg.spread.capDeg, PAUSE_SEC).toFixed(4),
  };
}

/** 短点射：3 发后停顿 PAUSE_SEC，看 bloom 残留是否接近 0 */
function runTapResidual(baseCfg, { order = 'degFirst', taps = 3, pauseSec = PAUSE_SEC } = {}) {
  const spread = new Spread(baseCfg);
  const interval = baseCfg.shotIntervalMs / 1000;
  for (let k = 1; k <= taps; k += 1) {
    if (order === 'degFirst') {
      spread.deg({ ads: true, speed01: 0, airborne: false });
      spread.onShot();
    } else {
      spread.onShot();
      spread.deg({ ads: true, speed01: 0, airborne: false });
    }
    let remain = interval;
    while (remain > 1e-9) {
      const step = Math.min(LOGIC_DT, remain);
      spread.update(step);
      remain -= step;
    }
  }
  let paused = 0;
  while (paused < pauseSec) {
    const step = Math.min(LOGIC_DT, pauseSec - paused);
    spread.update(step);
    paused += step;
  }
  return { taps, pauseSec, residualBloom: +spread.bloom.toFixed(4), residualAdsDeg: +(baseCfg.spread.adsDeg + spread.bloom).toFixed(4) };
}

// ---- 旧基线（改动前参数 + 旧取数顺序），只作对照 ----
const baselineCfg = JSON.parse(JSON.stringify(cfg));
baselineCfg.spread = { hipDeg: 1.2, adsDeg: 0.15, moveDeg: 2.0, airDeg: 3.5, perShotDeg: 0.05, capDeg: 1.4, recoverDegPerSec: 6.0 };

const current = runBurst(cfg, { order: 'degFirst' });
const baseline = runBurst(baselineCfg, { order: 'onShotFirst' });
const tap = runTapResidual(cfg, { order: 'degFirst' });
const tapBaseline = runTapResidual(baselineCfg, { order: 'onShotFirst' });

const report = {
  generatedAt: new Date().toISOString(),
  intervalMs: +cfg.shotIntervalMs.toFixed(3),
  config: { spread: cfg.spread },
  current: { ...current, tapResidual: tap },
  baseline: { ...baseline, tapResidual: tapBaseline },
};

// ---- 控制台输出 ----
const fmt = (x) => x.toFixed(3);
if (!process.argv.includes('--json-only')) {
  console.log(`=== 连发散布曲线探针（rpm ${cfg.rpm}，发间隔 ${report.intervalMs} ms，步长 ${(LOGIC_DT * 1000).toFixed(2)} ms）===`);
  console.log(`当前配置 perShotDeg=${cfg.spread.perShotDeg}  recoverDegPerSec=${cfg.spread.recoverDegPerSec}  capDeg=${cfg.spread.capDeg}`);
  console.log('');
  for (const [label, data] of [['基线（旧参数 0.05 / 6.0，旧顺序）', baseline], ['当前（新参数，degFirst）', current]]) {
    console.log(`--- ${label} ---`);
    console.log('发数 |  ADS 总散布° |  腰射总散布° |  bloom°');
    for (const r of data.rows) {
      console.log(`${String(r.shot).padStart(3)}  |  ${fmt(r.adsDeg).padStart(9)}  |  ${fmt(r.hipDeg).padStart(9)}  |  ${fmt(r.bloom).padStart(7)}`);
    }
    console.log(`触顶发数: ${data.capShot ?? '未触顶'}  首发 ADS: ${fmt(data.firstShotAdsDeg)}°  回零: ${fmt(data.zeroTimeSec)}s  满梭停火 ${PAUSE_SEC}s 残留: ${fmt(data.residualFullMagAfterPauseSec)}°`);
    console.log('');
  }
  console.log(`3 发点射后停顿 ${PAUSE_SEC}s：当前 bloom 残留 ${fmt(tap.residualBloom)}°（ADS ${fmt(tap.residualAdsDeg)}°）；基线 ${fmt(tapBaseline.residualBloom)}°`);
}

fs.mkdirSync(path.join(ROOT, 'metrics'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'metrics/bloom-curve.json'), JSON.stringify(report, null, 2) + '\n');
if (process.argv.includes('--json-only')) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(`→ metrics/bloom-curve.json`);
}
