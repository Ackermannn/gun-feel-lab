# AGENTS.md

给接手的 AI / 开发者：**读完这一页就够开工，不要全仓扫描。** 需要更早的决策与取证记录，走 git 历史（末尾有索引）。

> **EN (short):** This file is the handoff note for the next AI agent or developer — file map, architectural invariants, known traps, open issues, working rules. Chinese only on purpose: it is an internal note, and the user-facing docs are bilingual (`README.md` / `README.zh-CN.md`). Code is MIT; the weapon model is third-party and not included.

## 项目一句话

一把 M4A1 + 一个靶场，只研究射击手感。不是完整 FPS：无关卡、无敌人 AI、无联网。
纯前端 ES module + 本地 three.js，**无构建步骤**，改完刷新即见。

## 开工

```bash
bash tools/fetch-model.sh   # 首次：拉 assets/weapon.glb（不入库）
npm start                   # = node serve.js 8080，必须走 http
npm run sim                 # 纯逻辑跑分，写 metrics/latest.json
```

## 文件地图

| 想知道 | 只看 |
| --- | --- |
| 主循环、移动、失焦、指标采集 | `src/main.js`（792 行，最大） |
| 状态机 idle/ads/sprint/reload | `src/weapon-fsm.js`（122 行，纯逻辑，最好改） |
| 散布、命中、部位伤害 | `src/ballistics.js`（109 行） |
| 后坐、准心偏移 | `src/recoil.js`（75 行）+ `config/recoil-pattern.json` |
| 靶、倒地/起身、横移 | `src/targets.js`（226 行） |
| 枪模装配、照门取点 | `src/weapon-model.js`（291 行） |
| 手臂枢轴 | `src/arms-pose.js`（90 行，有坑） |
| 调参面板（P 键） | `src/panel.js`（544 行，描述符驱动） |
| 所有手感参数 | `config/weapon.config.json` |

`vendor/` 是 three.js，别改；`metrics/` 是产物，别手改。

## 架构不变量

- **固定步长** `LOGIC_DT = 1/120`：位移、后坐、散布、状态机走逻辑步；`dtReal` 只管视觉（bob/sway/shake/mixer）。靶场仍在 `dtReal` 上（见待修 #2）。
- **双相机**：世界 FOV 90/80；viewmodel 另一套 FOV 49、near 0.01，`clearDepth()` 后单独渲染。枪不吃世界雾、不插墙。
- **后坐拆两路**：`patternShare 0.55` 落到准心（要压枪），其余进弹簧做视觉冲击；**相机只吃 `×0.35`**。
- **速度回灌**：`speed01` 同时驱动散布、准心环、bob——移动直接改变精度，不是纯视觉。
- 枪声全程序化；动画 `timeScale = clipDuration / reloadMs`，改参数不用改动画。

## 验证

| 命令 | 作用 | 读什么 |
| --- | --- | --- |
| `npm run sim` | 无头六项跑分，秒级 | `metrics/latest.json` |
| `node tools/smoke.mjs` | 自起 serve + headless Chromium，clean/user 两档存档各跑一遍断言（enter / panel / runtime / fire / ads / errors） | `metrics/smoke-report.json` |
| `node tools/baseline-shots.mjs --capture\|--check` | 同机位基线图 + 像素差自比 | `metrics/baseline-shots/` |
| `node tools/cdp-lab.mjs [port]` | 真机 CDP 全流程验收 + 截图 | `metrics/cdp-report.json` |

**当前基线（rpm 720）**：开镜 241ms ／ 首发 σ 0.075° ／ 10m 胸靶 3 发 250ms ／ 25m 头靶 2 发 167ms ／ 前 10 发横漂 7% ／ 30 发末态 0.89°竖 0.47°横。
改 `rpm`、`spread`、`recoil` 后必须重跑 sim 对账，否则基线作废。

无头环境只有 **~1fps**（SwiftShader 软渲染）：`fire`/`ads` 会假红，基线图只算「视觉记录」不算硬门禁，fps 字段不能判性能。

## 已知坑（高频踩）

- **死配置**：`damage.limb`、`timing.switchMs`、`spread.airDeg`、`feedback.hitmarkerScale`、`audio.nearCrackM`、`anim.handgun`、`anim.switch` 全部**写了不生效**（`airborne` 恒 false、切枪不存在、尺寸写死在 CSS）。改它们等于没改。
- **sim 三处口径偏差**：射线后坐没乘 0.35（报的是运行期 2.86 倍）、血量写死 100（实际 90）、六项对 spread 零可观测（state 恒 `{ads:true, speed01:0}`）。所以「换 spread 参数 sim 不变」是必然，不是巧合。
- **`__lab.reset()` 不清弹药/武器状态**，自动化连测初态会脏。
- `hitstop` 期间 TTK/adsMs 走墙钟，每个爆头最多虚高 45ms。
- 手臂：枢轴只能作用在子树根骨骼，且必须先 `updateWorldMatrix` 再直写 `matrix`（`decompose` 会丢剪切把手臂撑变形）。
- 无头截图漏 `Emulation.setDeviceMetricsOverride` 会得到 1440×813。

## 已定案，别翻案

| 项 | 结论 |
| --- | --- |
| 照门 `adsPos` | `[-0.0563, -0.015, 0]`，欧氏 1.5px（判据 ≤3px 过、≥9px 红线） |
| 网格次线 720p | 不合格（ΔY 8.32），判为 1px 线抗锯齿限制，层级优先，维持 `0x2a333d` |
| 满梭停 0.5s 残留 0.900° | 预期代价，不修 |
| 触顶发数 14/15 漂移 | 记录不修 |
| 12 条 `deferred` | 挂起不修，重启需单独立项 |

## 仍未修（6 条，按性价比）

1. **冲刺中开火**被两道短路吞掉：`weapon-fsm.js:83`，2 行。
2. **靶场时钟**挂 `dtReal`：`main.js:627-628`，低帧率下靶变慢、玩家不慢，2 行。
3. **sim 后坐口径**未乘 0.35：`tools/sim.mjs`，4 行。
4. **sim 可观测性**：加脱靶率 / 弹着半径 + `speed01`、`airborne` 对照，6–8 行。
5. **sim 血量**写死 100 → 读 `cfg.range.down.hp`，2 行。
6. **`spread.airDeg`** 恒 0（删键或接跳跃），3 行。

## 规矩

- 改动走分支 + `git format-patch`；提交用显式路径，**禁止 `git add -A`**。
- 不 force push，不碰 Windows 端 `wip/local-before-r1` 备份分支。
- `assets/*.glb` 不入库（模型无明确许可证，仅本地自娱）。

## 历史索引

| 想知道 | 命令 |
| --- | --- |
| 完整项目文档、问题台账、验收结论 | `git show 7d7bb61:README.md` |
| 照门居中攻坚的交接单与脚本 | `git show 69d82d9 --stat` |
| 手感参数逐项说明（旧版） | `git show c7dcd81:README.md` |

关键提交：`a93a9b2` 720 RPM ／ `2df21ee` 开火姿态同步 ／ `7c7e368` 换弹回镜 ／ `31d6750` patternShare 0.55 ／ `a2c55c5` 视觉四条 ／ `377bdaa` 照门 adsPos。