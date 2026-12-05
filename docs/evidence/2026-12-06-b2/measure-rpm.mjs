#!/usr/bin/env node
/**
 * 一次性取证脚本（任务 A：连发实际转速 / 发间隔）。
 * 直接实例化真实 Weapon 状态机，按 main.js 同一固定步长 LOGIC_DT=1/120s
 * 逐步推进，记录 30 发各自落在第几步，换算实测间隔与 RPM。
 * 用法：node docs/evidence/2026-12-06-b2/measure-rpm.mjs
 * 注意：本脚本是一次性验收产物，不属于 tools/ 日常工具链。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hydrate } from '../../../src/tuning.js';
import { Weapon } from '../../../src/weapon-fsm.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const cfg = hydrate(
  JSON.parse(fs.readFileSync(path.join(ROOT, 'config/weapon.config.json'), 'utf8')),
  JSON.parse(fs.readFileSync(path.join(ROOT, 'config/recoil-pattern.json'), 'utf8')),
);

const DT_MS = 1000 / 120; // LOGIC_DT * 1000，与 src/main.js 累加器一致
const w = new Weapon(cfg);
const input = { aim: false, fire: true, sprint: false, reload: false };

const shotSteps = [];
let step = 0;
while (w.shots < 30 && step < 10000) {
  const events = w.update(DT_MS, input);
  for (const ev of events) if (ev.type === 'shoot') shotSteps.push(step);
  step += 1;
}

const intervalsSteps = shotSteps.slice(1).map((s, i) => s - shotSteps[i]);
const intervalsMs = intervalsSteps.map((n) => n * DT_MS);
const meanSteps = intervalsSteps.reduce((a, b) => a + b, 0) / intervalsSteps.length;
const meanMs = intervalsMs.reduce((a, b) => a + b, 0) / intervalsMs.length;
const rpmMeasured = 60000 / meanMs;
const allSame = intervalsSteps.every((n) => n === intervalsSteps[0]);

console.log('=== 任务 A 连发转速实测（30 发）===');
console.log(`理论 rpm        : ${cfg.rpm}`);
console.log(`理论间隔        : ${cfg.shotIntervalMs.toFixed(6)} ms`);
console.log(`逻辑步长        : ${DT_MS.toFixed(6)} ms/步`);
console.log(`命中发数        : ${shotSteps.length}`);
console.log(`各发间隔(步)    : ${intervalsSteps.join(', ')}`);
console.log(`间隔是否一致    : ${allSame ? '是' : '否'}`);
console.log(`平均间隔        : ${meanSteps.toFixed(3)} 步 / ${meanMs.toFixed(4)} ms`);
console.log(`实测 RPM        : ${rpmMeasured.toFixed(1)}`);
