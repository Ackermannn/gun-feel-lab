# gun-feel-lab

一把 M4A1，一个靶场，只研究一件事：**射击手感**。

不是完整 FPS，也没有关卡、敌人 AI、联网。目标是把「开枪那一下」拆开——后坐、枪声、命中反馈、镜头反馈——做成可调参数、可验证指标的实验台。

## 跑起来

```bash
node serve.js          # 或者 npm start
# 打开 http://localhost:8080/
```

**必须走 http。** 双击 `index.html` 打不开：模型和配置走 `fetch`，`file://` 会被 CORS 拦。

模型不在仓库里（版权原因，见下），首次运行前拉一次：

```bash
bash tools/fetch-model.sh     # 下载到 assets/weapon.glb
```

## 操作

| 键 | 作用 |
| --- | --- |
| 左键 | 射击（全自动，按住连发） |
| 右键 | 开镜（240ms） |
| WASD | 移动 |
| Shift | 冲刺（抬枪姿态，出枪 300ms） |
| R | 换弹（2.1s / 空仓 2.4s） |
| P | 参数面板（拖动即时生效） |
| F2 | 导出 `metrics.json` |

## 靶场

| 靶 | 距离 | 说明 |
| --- | --- | --- |
| t5 | 5m | 静止，校枪感 |
| t10 | 10m | 静止，测 TTK |
| t15 | 15m | 静止 |
| t20 | 20m | 左右横移 ±2.4m @0.55Hz，练提前量 |
| t25 | 25m | 只露头，练头部倍率（60 伤害 2 发） |

## 结构

```
index.html            页面 + HUD + importmap（three 走本地 vendor，无构建）
serve.js              零依赖静态服务器
src/tuning.js         配置 hydrate（Node 与浏览器共用）
src/input.js          raw pointer lock、鼠标位移直接进角度
src/weapon-fsm.js     状态机：idle/ads/sprint/reload，纯逻辑
src/recoil.js         后坐：图案 + 弹簧回位 + 准心真实偏移
src/ballistics.js     散布模型、圆锥采样、射线-AABB、部位伤害
src/targets.js        五个靶 + 横移动画 + 命中闪红
src/feedback.js       命中标记、hitstop、枪口焰、弹壳、曳光
src/audio.js          WebAudio 三层枪声（mechanism / body / tail + near crack）
src/weapon-model.js   glb 载入、量尺寸、转枪口朝 -Z、缩放、AnimationMixer
src/main.js           固定步长 1/120 主循环、双相机渲染、指标采集
src/panel.js          参数滑杆
tools/sim.mjs         无头跑分（不开浏览器，纯逻辑出 metrics/latest.json）
config/weapon.config.json   全部手感参数
config/recoil-pattern.json  30 发后坐图案（度）
```

关键实现选择：

- **双相机渲染**：世界一套相机（FOV 90/82），viewmodel 另一套（FOV 70，near 0.01），`clearDepth()` 之后单独渲染。这样枪不会插进墙里，也不吃世界雾。
- **后坐拆两路**：`patternShare 0.45` 的图案落到准心上（需要你压枪），剩下的进弹簧只做视觉冲击，快速回位。这是「顶手但不毁枪法」的关键。
- **动画跟参数表对齐**：换弹 clip 的 `timeScale = clipDuration / reloadMs`，改参数不用改动画。
- **枪声全程序化**：噪声 + 带通/低通 + 三段包络，不加载任何音频素材，所以没有版权问题，也能按参数调。

## 指标

```bash
node tools/sim.mjs      # 纯逻辑，无需显卡
```

当前基线（`metrics/latest.json`）：

| 项 | 值 | 目标 |
| --- | --- | --- |
| 开镜 | 241ms | 220–260 |
| 首发散布 σ | 0.076° | <0.15° |
| 10m 胸靶 TTK | 3 发 / 257ms | ≤3 发 |
| 25m 头靶 | 2 发 / 171ms | — |
| 前 10 发横向漂移 | 7.0% | <15% |
| 30 发后准心偏移 | 0.7° 竖 / 0.39° 横 | — |

浏览器里按 F2 导出的是运行期指标（含 fps、drawCall、实测 adsMs、实测 TTK）。

## 模型

`assets/weapon.glb` 来自 GitHub 上的一个开源 Godot 项目（`skyelynwaddell/vector0-godot`，`blender/arms_m4a1.glb`）：8.9k 面、42 根骨骼、自带 `Idle / Shoot / Reload / Run / Switch` 五条 FPS 视角动画。

**它没有明确的许可证**，是玩家社区的粉丝重制资产（造型对标 COD/EFT 的 M4A1）。因此：

- 仓库不提交模型本体（`.gitignore` 掉了），只提供 `tools/fetch-model.sh` 拉取；
- 仅用于本地自娱，不要公开分发或商用。

想换枪：把任意 `glb` 丢进 `assets/weapon.glb` 即可，`weapon-model.js` 会自动量尺寸、判枪口朝向、缩放到 `viewmodel.gunLength`（默认 0.75m）。动画名字对不上就在 `config/weapon.config.json` 的 `anim` 里改映射。

## 已知限制

- 云上验证只覆盖逻辑层：沙箱浏览器起不来 WebGL（`--disable-gpu`），画面和帧率必须在本地有独显的机器上测。
- 命中判定用 AABB，不是精确网格；够用，但打靶边缘会有一点误差。
- 暂无阴影、无后处理、无子弹下坠（靶场都在 30m 内，弹道近似直线）。
