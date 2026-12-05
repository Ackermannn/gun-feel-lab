# gun-feel-lab

[English](README.md) · **简体中文**

一把 M4A1，一个靶场，只研究一件事：**射击手感**。

不是完整 FPS——没有关卡、没有敌人 AI、没有联网。目标是把「开枪那一下」拆开：后坐、枪声、命中反馈、镜头反馈、移动对枪法的影响，做成**可调参数 + 可验证指标**的实验台。

在线试玩：<https://ackermannn.github.io/gun-feel-lab/>

## 特点

- **零依赖、零构建**：纯 ES module + 本地 three.js，`node serve.js` 就能跑，改完刷新即见
- **参数全外置**：射速、散布、后坐、移动、摆位集中在 `config/weapon.config.json`，另有面板（P 键）实时调
- **可验证**：`npm run sim` 出一组逻辑基线数字，冒烟脚本与同机位截图门禁兜底
- **手感四层落地**：点射准连射散、后坐有段落、命中反馈清晰、移动真实改变精度
- **程序化音效**：枪声、命中、换弹、靶倒全部 WebAudio 合成，不含任何音频素材

## 快速开始

```bash
# 1. 拉枪模（不入库，见「模型」一节）
bash tools/fetch-model.sh

# 2. 起静态服务
npm start            # 等价 node serve.js 8080

# 3. 打开
open http://127.0.0.1:8080/
```

**必须走 http。** 双击 `index.html` 打不开：模型和配置走 `fetch`，`file://` 会被 CORS 拦。

## 操作

| 键 | 作用 |
| --- | --- |
| 左键 | 射击（全自动，按住连发；冲刺 / 换弹状态下不能开火） |
| 右键 | 开镜（`timing.adsMs` 240ms，默认 hold 模式） |
| WASD | 前后左右移动 |
| Shift | 冲刺（仅未开镜、未开火时进入，`sprintOutMs` 300ms 出枪） |
| R | 换弹（2.1s，空仓 2.4s） |
| P | 开合摆位面板（拖动即时生效，`?panel=1` 开场即展开） |
| F2 | 导出运行期指标 `metrics.json` |

移动与射击是耦合的：开镜时移速按 `adsSpeedK 0.55` 折减；归一化速度 `speed01` 会加大开火散布、撑大准心环、放大枪身 bob——走得越快散得越开。

## 靶场

五个靶：`t5 / t10 / t15` 静止方靶（0.70m），`t20` 左右横移（±2.4m @0.55Hz），`t25` 只露头（0.372m，两发头）。

每靶独立累计伤害（body 34 / head 60），血量 `range.down.hp = 90`；打空后绕底边翻倒，躺 3.6s 自动起身。倒地期间不参与命中判定，子弹由 `applyHit` 兜底吸收。

## 参数与调试

| 入口 | 用途 |
| --- | --- |
| `config/weapon.config.json` | 全部手感默认值 |
| `config/recoil-pattern.json` | 30 发后坐图案 |
| 面板（P） | 实时调摆位、FOV、sway/bob、后坐、靶参数，可导出 URL 与 JSON |
| URL 查询串 | 临时覆盖单个参数，如 `?k=1.4&adsx=-0.0563&amb=12&panel=1` |

参数优先级固定为 **URL > localStorage 存档 > config 默认值**，每个控件旁标出来源。

## 架构

- **固定步长 1/120**：位移、后坐、散布、状态机走逻辑步，视觉量（bob / sway / shake）走真实时间——低帧率下玩法不变慢。
- **双相机渲染**：世界相机（FOV 90/80）与 viewmodel 相机（FOV 49，near 0.01）分开，`clearDepth()` 后单独画枪。枪不吃世界雾，也不插进墙里。
- **后坐拆两路**：`patternShare 0.55` 的图案落到准心上（需要压枪），其余进弹簧只做视觉冲击，快速回位。这是「顶手但不毁枪法」的关键。
- **速度回灌**：`speed01` 同时进散布、准心环和 bob，移动不是独立画面反馈，而是直接改变开枪精度。

## 目录结构

```
index.html                  页面 + HUD + importmap（three 走本地 vendor）
serve.js                    零依赖静态服务器
src/tuning.js               配置 hydrate（Node 与浏览器共用）
src/main.js                 主循环、移动、双相机渲染、指标采集、__lab 验收接口
src/weapon-fsm.js           状态机 idle / ads / sprint / reload（纯逻辑）
src/ballistics.js           散布模型、圆锥采样、射线-AABB、部位伤害
src/recoil.js               后坐图案 + 弹簧回位 + 准心真实偏移
src/targets.js              五个靶 + 横移 + 击倒/起身状态机
src/feedback.js             命中标记、hitstop、枪口焰、弹壳、曳光
src/audio.js                WebAudio 程序化音效
src/weapon-model.js         glb 载入、量尺寸、转枪口、AnimationMixer
src/arms-pose.js            手臂蒙皮显隐与枢轴局部变换
src/panel.js                注册表驱动的实时调参面板
tools/                      跑分（sim）、冒烟（smoke）、CDP 验收、基线截图、模型检查
config/                     全部参数
metrics/                    跑分与基线产物
vendor/                     three.js（本地内置，勿改）
```

## 验证

| 命令 | 作用 |
| --- | --- |
| `npm run sim` | 无头六项跑分，输出 `metrics/latest.json` |
| `node tools/smoke.mjs` | 冒烟：自起服务 + headless Chromium，两档存档各跑一遍断言 |
| `node tools/baseline-shots.mjs --capture\|--check` | 同机位基线截图 + 像素差自比 |
| `node tools/cdp-lab.mjs [port]` | 连真机 Chrome/Edge 走完整验收并出截图 |

当前逻辑基线（rpm 720）：开镜 **241ms**，首发 σ **0.075°**，10m 胸靶 **3 发 / 250ms**，25m 头靶 **2 发 / 167ms**，前 10 发横漂 **7%**，30 发末态 **0.89° 竖 / 0.47° 横**。

改 `rpm`、`spread`、`recoil` 之后必须重跑 sim 对账，否则上面的数字作废。

## 已知限制

- **走位无碰撞**：只有 `boundsX / boundsZ` 边界钳制，可以穿过靶子和场景物体
- **命中判定是 AABB**：射线打包围盒，打靶纸边缘会有一点误差
- **无阴影、无后处理、无子弹下坠**：靶场都在 30m 内，弹道近似直线
- **手臂是低模**：骨架不做 IK，掌心钉锚点会把上臂拉直，观感反而更差，故未内置
- **云主机只能验逻辑层**：无头环境约 1fps（SwiftShader 软渲染），画面与帧率必须在有独显的机器上看

## 模型

`assets/weapon.glb` 来自开源 Godot 项目 [`skyelynwaddell/vector0-godot`](https://github.com/skyelynwaddell/vector0-godot) 的 `blender/arms_m4a1.glb`：8.9k 面、42 根骨骼，自带 `Idle / Shoot / Reload / Run / Switch` 五条第一人称动画。

**它没有明确许可证**，属玩家社区粉丝重制资产。因此模型本体不入库，只提供 `tools/fetch-model.sh` 拉取，且仅用于本地自娱，不要公开分发或商用。

想换枪：任意 `glb` 丢进 `assets/weapon.glb` 即可，`weapon-model.js` 会自动量尺寸、判枪口朝向、缩放到 `viewmodel.gunLength`；动画名对不上就在 config 的 `anim` 段改映射。

## 许可

代码以 [MIT License](LICENSE) 发布。

**第三方素材不在授权范围内**：枪模无明确许可证，不随仓库分发，也不受 MIT 授权覆盖。

## 文档

- [`AGENTS.md`](AGENTS.md) —— 给接手的 AI / 开发者看的最小上下文：文件地图、架构不变量、已知坑、待修清单、协作规矩
- 完整历史档案（项目决策、问题台账、取证记录）在 git 历史：`git show 7d7bb61:README.md`