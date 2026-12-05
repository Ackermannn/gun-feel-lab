# gun-feel-lab

一把 M4A1，一个靶场，只研究一件事：**射击手感**。

不是完整 FPS，也没有关卡、敌人 AI、联网。目标是把「开枪那一下」拆开——后坐、枪声、命中反馈、镜头反馈、移动对枪法的影响——做成可调参数、可验证指标的实验台。

> **本篇是唯一文档。** 原 `ai-notes/`（项目文档、已知问题清单、手臂修复记录）与 `docs/evidence/`（按批次归档的取证）已于 2026-12-06 全部并入本篇并删除目录。想了解「这段代码为什么长这样」，看下面「工程档案」各节；要原始截图和交接单，走 git 历史。

## 现状

- 远端：<https://github.com/Ackermannn/gun-feel-lab>（public，只有 `main`）
- 线上：<https://ackermannn.github.io/gun-feel-lab/>（GitHub Pages，根目录 + `.nojekyll`）
- 本地 HEAD `c7dcd81`，与 `origin/main` 齐平
- 已推两批：第一批 6 提交（`f863d61`），第二批 5 提交（`377bdaa`，含 720 RPM、`patternShare 0.55`、toggle 换弹边沿、冒烟 errors 误报、照门 `adsPos`）
- 纪律：改动走分支 + `git format-patch` 现出补丁；不在公开仓库 force push；Windows 端的 `wip/local-before-r1` 是用户备份分支，不碰

## 跑起来

```bash
node serve.js          # 或者 npm start，默认 127.0.0.1:8080；node serve.js 3000 可换端口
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
| 左键 | 射击（全自动，按住连发；冲刺/换弹状态下不能开火） |
| 右键 | 开镜（`timing.adsMs` 240ms） |
| WASD | 前后左右移动 |
| Shift | 冲刺（仅未开镜、未开火时进入，`sprintOutMs` 300ms 出枪） |
| R | 换弹（2.1s / 空仓 2.4s） |
| P | 开合摆位面板（拖动即时生效；URL `?panel=1` 开场即展开） |
| F2 | 导出 `metrics.json` |

移动与射击互相耦合：开镜时移速按 `adsSpeedK` 折减；当前移动速度（归一化 `speed01`）会反过来加大开火散布、撑大准心环，并驱动枪身 bob，走得越快散得越开。

**指针锁与面板**：首次点画面锁定指针；打开面板（按 P）会释放指针锁、清空按住的开火/瞄准并强制退镜，同时挂起移动、开火、瞄准与视角转动。Esc 或点面板关闭按钮收起面板后，需再点一次画面重新抢锁，期间玩法输入不生效。

## 移动系统

移动逻辑在 `src/main.js` 主循环里，参数集中在 `config/weapon.config.json` 的 `movement` 段：

| 参数 | 值 | 含义 |
| --- | --- | --- |
| `walkSpeed` | 4.2 m/s | 步行目标速度 |
| `sprintSpeed` | 7.2 m/s | 冲刺目标速度（仅 Shift 且未开镜） |
| `accel` | 26 m/s² | 朝目标速度逼近的步长速率 |
| `decel` | 30 m/s² | 松键后速度回落的步长速率 |
| `adsSpeedK` | 0.55 | 开镜时步行速度系数（`walkSpeed × adsSpeedK`） |
| `boundsX` | [-6, 6] | 世界 X 向位置钳制范围（米） |
| `boundsZ` | [-27, 10] | 世界 Z 向位置钳制范围（米） |

实现要点：

- 速度按步长逼近目标值（`approach`，不越过目标），松开按键后按 `decel` 回落；位置每帧累加后钳制在 `boundsX / boundsZ` 内。
- `speed01 = hypot(vx, vz) / sprintSpeed`（上限 1），消费方有三处：
  - 开火散布：`spread.deg({ ads, speed01, airborne })`，移动惩罚角为 `spread.moveDeg × speed01`；
  - 准心环：每帧用同一 `speed01` 算散布并更新环径；
  - 枪身 bob：bob 频率与幅度都随 `speed01` 放大，冲刺时起伏更明显。
- 开镜状态下冲刺被抑制，步行速度乘 `adsSpeedK`。
- 走位**无碰撞**（见「已知限制」），只有边界钳制。

## 靶场

| 靶 | 距离 | 靶面尺寸（宽×高，米） | 说明 |
| --- | --- | --- | --- |
| t5 | 5m | 0.70×0.70 | 静止，校枪感 |
| t10 | 10m | 0.70×0.70 | 静止，测 TTK |
| t15 | 15m | 0.70×0.70 | 静止 |
| t20 | 20m | 0.70×0.70 | 左右横移 ±2.4m @0.55Hz，练提前量 |
| t25 | 25m | 0.372×0.372 | 只露头，练头部倍率（60 伤害 2 发） |

### 靶子击倒与自动起身

每个靶独立累计伤害：伤害沿用 `damage.body / head / limb`（34 / 60 / 25），血量阈值在 `range.down.hp`（默认 90）。胸靶 3 发身体（34×3=102）即倒，头靶 2 发（60×2）。

四态流转：`up`（立着，可命中）→ `falling`（翻倒中，不可命中）→ `down`（躺平，不可命中）→ `standing`（起身中，不可命中）→ `up`（回满血量，恢复可命中）。

- **击倒**：血量到 0 后，靶绕自己底边轴向后方翻倒约 90°，`fallMs`（默认 340ms）缓动落地，不瞬移；倒地时叠一声低频闷响（`audio.down()`，程序化合成）。
- **倒地不可命中**：`boxes()` 只返回 `up` 态的靶，`falling / down / standing` 三态一律不参与命中判定；这期间子弹打到该靶由 `applyHit` 兜底吸收，不计 `hits / headshots`（`shots` 照常累加）。
- **自动起身**：倒地保持 `downMs`（默认 3600ms）后，用 `standUpMs`（默认 600ms）缓动立回；起身后恢复原位移与可命中状态。横移靶 `t20` 的横移相位由连续时钟 `this.time` 驱动，倒地/起身期间不重置，起身后继续同相位横移，不跳变。
- **朝向**：靶纸材质为双面（`DoubleSide`），翻倒后不会露出空白背面；命中闪红复用既有 `flash` 逻辑。

`range.down` 配置项（新增段，未改动任何既有默认值）：

| 字段 | 默认值 | 含义 |
| --- | --- | --- |
| `hp` | 90 | 单靶等效致死血量 |
| `fallMs` | 340 | 翻倒过渡时长（毫秒） |
| `downMs` | 3600 | 倒地保持时长，到时自动起身（毫秒） |
| `standUpMs` | 600 | 起身过渡时长（毫秒） |
| `fallAngleDeg` | 90 | 翻倒角度（度，向后翻） |

URL 覆盖（参数名与面板一致）：`?thp=`、`?tfall=`、`?tdown=`、`?tstand=`、`?tangle=`。

### 底座配置 `range.base`

靶架底座由 `range.base` 配置驱动（`src/targets.js`），支持方形座与圆环两种形状：

| 字段 | 默认值 | 含义 |
| --- | --- | --- |
| `shape` | `square` | 底座形状：`square` 方座 / `ring` 圆环；配置缺省时代码回落 `ring` |
| `side` | 0.40 | 方座边长；圆环模式下为外径（米） |
| `thickness` | 0.012 | 方座厚度（米），圆环不使用 |
| `color` | `#2b3540` | 底座颜色 |
| `opacity` | 0.75 | 底座不透明度 |

> 当前默认为方形底座；面板与 URL 暂未开放底座参数覆盖。

## 摆位面板（P）

面板由一张**参数注册表**（`src/panel.js` 的 `GROUPS` 描述符数组）驱动：每项描述符 `{ label, key, path, min, max, step, deg, def, type, options }`，滑杆、数值框、开关、下拉、当前值/默认值对照、一键回默认、URL 与 JSON 导出都从这张表生成；新增参数只需加一项。`type:'check'` 为开关，`type:'select'` 为下拉，缺省为滑杆+数字框。

- 滑杆拖动与数字输入框**双向同步**；每行显示当前值与默认值，非默认值高亮；↺ 单行回默认。
- 改动实时回填 `cfg`，不刷新页面、不重建几何材质。
- 覆盖参数：枪身缩放 K、viewmodel FOV、腰射/开镜位置 xyz、腰射/开镜旋转 p/y/r（度）、手臂偏移 xyz、手臂缩放、手臂旋转 p/y/r（度）、相机腰射/开镜 FOV、开镜过渡时长、位置/旋转 sway 增益与上限、呼吸幅度/频率、开镜稳定系数、后坐位移/旋转、冲刺姿态 p/y/r（度）、枪身长度，以及上表全部靶击倒参数；开关：「显示手臂」（`showArms`）、「调试行」（`showDbg`）、瞄准触发模式与三个姿态预览。
- **来源标记**：每个控件旁标 `URL` / `已保存` / `默认`，表示当前值来自哪一层。优先级固定为 **URL 查询参数 > localStorage 存档 > config 默认值**；URL 显式带过的参数控件置灰，只如实反映生效值。开关在 URL 串里按 `showArms=1`（旧别名 `arms=1`）/ `dbg=1` 出现，下拉按 `adsmode=toggle` 出现，JSON 片段里按 config 字段出现。
- **持久化**：全部面板参数（含开关、瞄准模式、姿态预览）存入 localStorage，key 为 `gunfeel.panel.v1`（版本信封 `{ v:1, data:{...} }`，旧版结构与脏数据一律丢弃清档）；改动节流约 200ms 写入，刷新后在首帧渲染前读回应用，不会先闪一帧默认值再跳回。localStorage 是本机存储，**换账号 / 换浏览器 / 换机器会失效**；参数调到满意后，推荐用「导出 JSON」写回 `config/weapon.config.json` 作为团队共享的稳定默认，localStorage 只作本机临时微调。
- **恢复默认**：与导出按钮并列，需二次确认——点一次变为「再点一次确认」，3 秒内不点自动取消；确认后清空 localStorage 回到 config 默认。若 URL 仍带着参数，URL 层继续压过存档与默认，生效结果以 URL 为准。
- **导出**：复制 URL 查询串、复制可写回 config 的 JSON 片段、落地 `panel-export.json`（Blob 下载到浏览器下载目录；浏览器沙箱不能直接写仓库 `metrics/`）。URL 只带非默认值；JSON 含 `viewmodel` 段、`range.down` 段与 `adsMode`，旋转在 JSON 内为弧度。最近一次导出暂存在 `window.__lastPanelExport = { url, json }` 供脚本读取。
- **面板与输入挂起**：面板打开时 `input.paused` 置位，移动/开火/瞄准/视角转动全部旁路；同时释放指针锁、清空按住的开火/瞄准并强制退镜。关闭面板后点画面重新抢锁（见「操作」）。

### 姿态预览开关（开镜 / 腰射 / 冲刺）

面板「开关」组内三个预览项：开镜预览 `adsPreview`、腰射预览 `hipPreview`、冲刺预览 `sprintPreview`，三者**互斥**——勾选一个自动取消其余；URL 同时带多个时兜底优先级为 **开镜 > 冲刺 > 腰射**。

- 只影响 viewmodel 构图与姿态呈现，**不改**武器状态机、移动速度、`speed01` 回灌的开火散布、bob 幅度与后坐。
  - 开镜预览：把 ads 进度强制拉满，位置/旋转插值到开镜位，世界相机 FOV 走 `adsFov`；
  - 腰射预览：把 ads 进度强制拉零，回到腰射构图；
  - 冲刺预览：强制套冲刺姿态旋转与 Run 动画权重，实际速度仍由输入与状态机决定。
- URL 写法：`?adsPreview=1`、`?hipPreview=1`、`?sprintpreview=1`（`sprintPreview` 驼峰同义）；三者默认 `false`。

### 瞄准触发模式 `adsMode`

| 取值 | 行为 |
| --- | --- |
| `hold`（默认） | 按住右键进 ADS，松开立刻退镜（COD 手感） |
| `toggle` | 点一下右键进镜，再点一下退镜；冲刺、换弹、窗口失焦 / 指针锁丢失都会强制退镜 |

进/退镜仍走原有时序：`adsMs`（约 240ms）插值、`sprintOutMs` 冲刺抑制保留，不做瞬时切换；准心收敛、散布、FOV 过渡不受影响。URL 写法：`?adsmode=hold` 或 `?adsmode=toggle`。

## 参数默认值清单

> 默认值以 `config/weapon.config.json` 为准（下表已于 2026-12-06 与配置逐项核对）；旋转在 config 内部存弧度，面板按度显示。

| 字段 | 默认值 | 谁在用 | 备注 |
| --- | --- | --- | --- |
| `rpm` | 720 | 射速，`shotIntervalMs = 60000/rpm` | 83.33ms，正好 10 个逻辑步 |
| `mag` | 30 | 弹匣容量 | 打空自动换弹 |
| `spread.adsDeg` | 0.15 | 开镜基础散布 | 度，首发 σ |
| `spread.hipDeg` | 1.2 | 腰射基础散布 | 度 |
| `spread.moveDeg` | 2.0 | 移动惩罚上限（× `speed01`） | 度 |
| `spread.perShotDeg` | 0.18 | 每发堆积 | 第 14 发触顶 |
| `spread.capDeg` | 1.4 | 堆积上限 | 度 |
| `spread.recoverDegPerSec` | 1.0 | 停火回落速率 | 度/秒，全清约 1.4s |
| `recoil.patternShare` | 0.55 | 后坐落到准心的比例 | 需要压枪 |
| `viewmodel.modelScaleK` | 1.72 | 枪身视觉缩放 K | 系数 |
| `viewmodel.vmFov` | 49 | viewmodel 相机 FOV | 度 |
| `viewmodel.hipPos` | [0.13, -0.155, -0.695] | 腰射位置 | 米 |
| `viewmodel.hipRot` | [0.096, 0.1571, 0.2094] | 腰射旋转 | 弧度（面板 5.5° / 9° / 12°） |
| `viewmodel.adsPos` | [-0.0563, -0.015, 0] | 开镜左右/上下偏移 | 米（z 槽位保留兼容，不承担目距） |
| `viewmodel.eyeRelief` | 0.06 | 眼睛到后照门轴向距离（独占目距职责） | 米 |
| `viewmodel.adsRot` | [0.0524, 0.096, 0.0087] | 开镜旋转 | 弧度（面板 3° / 5.5° / 0.5°） |
| `viewmodel.showArms` | true | 手臂蒙皮显隐 | 已默认打开 |
| `viewmodel.showDbg` | false | 底部调试行显隐 | 默认隐藏 |
| `adsMode` | `hold` | 瞄准触发模式（hold/toggle） | 下拉 |
| `adsPreview / hipPreview / sprintPreview` | false | 姿态预览开关 | 互斥，仅影响呈现 |
| `camera.hipFov` | 90 | 世界相机腰射 FOV | 度 |
| `camera.adsFov` | 80 | 世界相机开镜 FOV | 度 |
| `timing.adsMs` | 240 | 进/退镜过渡时长 | 毫秒 |
| `viewmodel.adsStabilityK` | 1 | 开镜时 sway/bob 幅度抑制系数 | 1 = 不抑制 |
| `viewmodel.swayPosGain` | 90 | 位置 sway 弹簧刚度增益 | 无单位 |
| `viewmodel.swayRotGain` | 14 | 旋转 sway 增益（由位置 sway 派生） | 无单位 |
| `viewmodel.maxSwayPos` | 0.02 | 位置 sway 上限 | 米 |
| `viewmodel.maxSwayRotDeg` | 1.2 | 旋转 sway 上限 | 度 |
| `viewmodel.bobAmp` | 0.012 | 呼吸/脚步 bob 幅度 | 米 |
| `viewmodel.bobFreq` | 1.7 | bob 频率 | Hz |
| `viewmodel.kickBack` | 0.035 | 开火后坐位移 | 米 |
| `viewmodel.kickRotDeg` | 2.4 | 开火后坐旋转 | 度 |
| `viewmodel.sprintRot` | [0.4276, 0.3229, -0.0873] | 冲刺姿态旋转 p/y/r | 弧度（面板 24.5° / 18.5° / -5°） |
| `viewmodel.gunLength` | 0.65 | 视觉枪长 | 米 |
| `viewmodel.armsOffset` | [-0.055, 0.005, 0] | 手臂偏移 | 米 |
| `viewmodel.armsRot` | [-0.0087, -0.0698, 0.0175] | 手臂旋转 | 弧度（面板 -0.5° / -4° / 1°） |
| `viewmodel.armsScale` | 1.04 | 手臂缩放 | 系数 |
| `range.down.hp` | 90 | 单靶致死血量 | — |
| `range.down.fallMs` | 340 | 翻倒过渡时长 | 毫秒 |
| `range.down.downMs` | 3600 | 倒地保持时长 | 毫秒 |
| `range.down.standUpMs` | 600 | 起身过渡时长 | 毫秒 |
| `range.down.fallAngleDeg` | 90 | 翻倒角度 | 度 |
| `range.base.shape` | `square` | 底座形状（square/ring） | — |
| `range.base.side` | 0.40 | 方座边长 / 圆环外径 | 米 |
| `range.base.thickness` | 0.012 | 方座厚度 | 米 |
| `range.base.color` | `#2b3540` | 底座颜色 | — |
| `range.base.opacity` | 0.75 | 底座不透明度 | — |
| `damage.body / head / limb` | 34 / 60 / 25 | 部位伤害 | limb 为死配置，见台账 P3-5 |

## 结构

```
index.html            页面 + HUD + importmap（three 走本地 vendor，无构建）
serve.js              零依赖静态服务器
src/tuning.js         配置 hydrate（Node 与浏览器共用）
src/input.js          raw pointer lock、鼠标位移直接进角度、WASD/Shift 采样
src/weapon-fsm.js     状态机：idle/ads/sprint/reload，纯逻辑
src/recoil.js         后坐：图案 + 弹簧回位 + 准心真实偏移
src/ballistics.js     散布模型、圆锥采样、射线-AABB、部位伤害
src/targets.js        五个靶 + 横移动画 + 命中闪红 + 累计伤害击倒/自动起身状态机
src/feedback.js       命中标记、hitstop、枪口焰、弹壳、曳光
src/audio.js          WebAudio 程序化枪声/命中/换弹/靶倒闷响
src/weapon-model.js   glb 载入、量尺寸、转枪口朝 -Z、缩放、AnimationMixer、手臂骨骼收集
src/arms-pose.js      手臂蒙皮显隐重放 + 面板枢轴（offset/rot/scale）局部变换叠加
src/main.js           固定步长 1/120 主循环、双相机渲染、移动状态、指标采集、__lab 验收接口
src/panel.js          注册表驱动的实时摆位面板（滑杆/数值框/回默认/URL+JSON 导出）
tools/sim.mjs         无头跑分（不开浏览器，纯逻辑出 metrics/latest.json）
tools/smoke.mjs       只读冒烟脚本，两条军规（能进靶场、能开枪命中）的执行入口
tools/cdp-lab.mjs     走 CDP 跑真机完整验收，出报告 + 截图
tools/cdp-shots.mjs   按多组 URL 参数出腰射/开镜 A/B 截图
tools/glb-inspect.mjs 解析 glb 节点层级与 mesh 包围盒，看模型朝向
tools/baseline-shots.mjs  同机位基线截图 + 像素差自比（产物 metrics/baseline-shots/）
tools/bloom-curve.mjs     散布随连发发数的曲线
config/weapon.config.json   全部手感参数
config/recoil-pattern.json  30 发后坐图案（度）
metrics/latest.json   `npm run sim` 输出的逻辑层跑分
metrics/baseline-shots/      同机位基线图 + manifest + last-check（1fps 环境下仅记录效力）
```

关键实现选择：

- **双相机渲染**：世界一套相机（FOV 90/82），viewmodel 另一套（FOV 60，near 0.01），`clearDepth()` 之后单独渲染。这样枪不会插进墙里，也不吃世界雾。
- **后坐拆两路**：`patternShare 0.55` 的图案落到准心上（需要你压枪），剩下的进弹簧只做视觉冲击，快速回位。这是「顶手但不毁枪法」的关键。
- **速度回灌手感**：`speed01` 同时进散布、准心环和 bob，移动不是独立的画面反馈，而是直接改变开枪精度。
- **动画跟参数表对齐**：换弹 clip 的 `timeScale = clipDuration / reloadMs`，改参数不用改动画。
- **枪声全程序化**：噪声 + 带通/低通 + 三段包络，不加载任何音频素材，所以没有版权问题，也能按参数调。

## 验收与指标

### 逻辑基线（无头跑分）

```bash
node tools/sim.mjs      # 纯逻辑，无需显卡；输出 metrics/latest.json
```

当前基线（`metrics/latest.json`）：

| 项 | 值 | 目标 |
| --- | --- | --- |
| 开镜 | 241ms | 220–260 |
| 首发散布 σ | 0.075° | <0.15° |
| 10m 胸靶 TTK | 3 发 / 250ms | ≤3 发 |
| 25m 头靶 | 2 发 / 167ms | — |
| 前 10 发横向漂移 | 7% | <15% |
| 30 发后准心偏移 | 0.89° 竖 / 0.47° 横（可见峰值 0.35°） | — |

### 真机 CDP 验收

两个工具都通过 CDP 连本机 Edge/Chrome，不需要指针锁，也不依赖人手；页面侧依赖 `window.__lab` 接口（见下一节）。

**完整验收 `tools/cdp-lab.mjs`**

前置：

```bash
node serve.js 8080
msedge --remote-debugging-port=9223 --user-data-dir=<临时目录> http://127.0.0.1:8080/
```

跑：

```bash
node tools/cdp-lab.mjs [cdpPort]   # 端口缺省 9223
```

流程：腰射静态指标 → 对准 t10 量 `adsMs` → 3 秒连打量 shots/hits/TTK 并等自动换弹走完 → 步行/冲刺各 1 秒量位移与减速回落 → 记录 AudioContext 状态。

产出：

| 产物 | 内容 |
| --- | --- |
| `metrics/cdp-report.json` | 各阶段 `__lab.metrics()` 快照、移动轨迹、音频状态 |
| `metrics/shots/01-hip.png` | 腰射 |
| `metrics/shots/02-ads.png` | 开镜对准 t10 |
| `metrics/shots/03-firing.png` | 连打瞬间 |
| `metrics/shots/04-sprint.png` | 冲刺 |

**摆位 A/B 截图 `tools/cdp-shots.mjs`**

```bash
# 每组一个 URL 查询串参数；端口用环境变量 CDP_PORT，缺省 9223
node tools/cdp-shots.mjs "k=1.0&eyeRelief=0.08" "k=1.1&eyeRelief=0.117" "k=1.4&eyeRelief=0.18"
```

每组参数先出腰射一张、再开镜一张，产出在 `metrics/ab/<参数标签>-hip.png` / `-ads.png`，放在一起比摆位与缩放。

> `metrics/` 下的截图、`cdp-report.json` 属于每次跑都会变动的可复现产物，不入库。

### 本机实测基线（Edge + CDP 参考值）

下列数字是在本机 Edge 走 CDP 跑 `cdp-lab.mjs` 得到的参考基线，会随机器性能、默认手感参数浮动，仅作对照：

| 项 | 实测值 |
| --- | --- |
| fps | 120（3 秒连打段 116） |
| worldCalls | 23 |
| 开镜 adsMs | 233ms |
| t10 胸靶开镜连发 | 30 发 30 中，3 发 TTK 184ms |
| 打空自动换弹 | 弹匣回满 30 |
| 步行速度 | 3.91 m/s |
| 冲刺速度 | 7.1 m/s |
| 松键后减速 | 150ms 时 `speed01` 0.34，1.2s 内归零 |
| AudioContext | `running`（只证明链路活着，听感仍需人耳） |

浏览器里按 F2 导出的是运行期指标（含 fps、drawCall、实测 `adsMs`、实测 TTK）。

### 自建门禁的三条改造

只读冒烟 `tools/smoke.mjs` 是「能进靶场、能开枪命中」两条军规的执行入口，两侧场景各跑若干轮，六条断言：`enter / panel / runtime / fire / ads / errors`。

| 改造 | 落点 | 口径 |
| --- | --- | --- |
| fps 落进报告字段 | `tools/smoke.mjs` | 页面内 `requestAnimationFrame` 采 `performance.now()`；剔除前 600ms 热身与首帧 delta；窗口 6000ms；`mean` 与 `min/max` 严格同一批 delta；自带 `sanityOk` 自检；字段带 `renderer` / `caveat` 标注，不参与 PASS/FAIL |
| 运行时参数回读断言 | `tools/smoke.mjs` 第 6 条 `runtime` | 实际值读活的 `window.__tuning`，期望值由脚本独立走 HTTP 拉 `/config/weapon.config.json`，容差 `1e-9`；`hipPos` 这类会被 localStorage 覆盖的字段标 `gated:false` 只记录 |
| 同机位基线 + 像素差 | `tools/baseline-shots.mjs` → `metrics/baseline-shots/` | `--capture --accept` 建基线、`--check` 自比；阈值 `channelDiffOver=8`、`meanAbsDiffMax=3.0`、`pctPixelsOver8Max=2.0%`；改了 `src/` 会判 STALE，改用 `srcHash` 作真正比对键 |

**已知限制：这台机器只有约 1fps（无头 Chrome + SwiftShader 软渲染）。** 后果是 `fire` 33%、`ads` 50% 的通过率属于帧饥饿假红（350ms 采样窗跑不到一次射击步进），`errors` 17% 是采集口径缺陷（`loadingFailed` 把 requestId 当 url，导航打断被算成资源失败）；三张基线图的自比噪声全部顶到阈值上限，因此**基线只具备「视觉记录」效力，不具备硬门禁效力**，没有为绿灯放宽阈值。

两个待补的漏洞：`codeFingerprint` 只覆盖 `src/`，改 `config/` 不会让基线判 STALE（会静默过时，改法是把 `config/` 一起纳入）；换弹态基线截图在 1fps 下抓不到中段窗口，已写进 manifest 的 `omitted`，个人项目不追。

## 自动化接口 `window.__lab`

`src/main.js` 在启动后挂上 `window.__lab`，给脚本化验收（CDP 工具）用；手测时也可以绕过指针锁直接驱动页面。

| 方法 | 签名 / 返回 | 说明 |
| --- | --- | --- |
| `view()` | `{ yawDeg, pitchDeg, x, z, speed01 }` | 当前视角、位置与归一化速度 |
| `aimAt(id)` | `{ yawDeg, pitchDeg }`；靶不存在返回 `null` | 把视角转向指定靶（`t5`/`t10`/`t15`/`t20`/`t25`） |
| `fire(on)` | 无返回 | `true` 按住扳机，`false` 松开 |
| `aim(on)` | 无返回 | `true` 按住右键开镜，`false` 松开 |
| `key(code, on)` | 无返回 | 按下/松开键盘码，如 `key("KeyW", true)`、`key("ShiftLeft", false)` |
| `reset()` | 无返回 | 清零 shots/hits/headshots/`ttkMs`/`adsMs` 与连发计时 |
| `metrics()` | 对象 | 运行期指标：`state`、`ammo`、`adsProgress`、`speed01`、`pos {x, z}`、`audio`，外加原始 metrics（`fps`、`drawCalls`、`shots`、`hits`、`headshots`、`ttkMs`、`adsMs` 等） |

页面另挂 `window.__metrics`（最新一帧的原始 metrics）与 `window.__initAudio()`（初始化并恢复 AudioContext），供调试调用。

## URL 调试参数

查询串参数只用于摆位调试，不改配置文件：

| 参数 | 作用 | 出处 |
| --- | --- | --- |
| `?k=<num>` | 覆盖 `viewmodel.modelScaleK`（模型缩放系数，默认 1.4） | `main.js` / `weapon-model.js` |
| `?dbg=1` 或 `#dbg` | 显示底部调试行（朝向、世界节点数、drawCalls、枪身包围盒等）；不带时整行隐藏 | `main.js` |
| `?ads=1` | 强制开镜，方便截图验收瞄具 | `main.js` |
| `?vmfov=<num>` | 覆盖 viewmodel 相机 FOV | `main.js` |
| `?exp=<num>` | 覆盖 `toneMappingExposure`，默认 1.2（整体曝光，枪身与世界一起变） | `main.js` |
| `?amb=<num>` | 覆盖世界环境光强度 `scene.ambient`，默认 6；`0` 即原始暗档；只补世界漫反射，不影响枪身视角光 | `main.js` / `panel.js` |
| `?hipx/hipy/hipz=`、`?adsx/adsy=` | 覆盖腰射/开镜位置左右上下分量（轴向目距走 `?eyeRelief=`） | `main.js` |
| `?eyeRelief=<num>` | 覆盖 `viewmodel.eyeRelief`（眼睛到后照门轴向距离，米）；只改目距，不动左右上下 | `main.js` / `panel.js` |
| `?hipP/hipYaw/hipR=` | 覆盖腰射角度（单位：度） | `main.js` |
| `?adsP/adsYaw/adsR=` | 覆盖开镜旋转 p/y/r（单位：度） | `main.js` / `panel.js` |
| `?showArms=1`（别名 `?arms=1`） | 临时显示手臂蒙皮网格（`viewmodel.showArms`，默认关） | `main.js` / `panel.js` |
| `?adsmode=hold|toggle` | 瞄准触发模式（默认 hold） | `main.js` / `panel.js` |
| `?adsPreview=1` | 强制开镜姿态预览（与腰射/冲刺预览互斥，仅影响呈现） | `main.js` / `panel.js` |
| `?hipPreview=1` | 强制腰射姿态预览 | `main.js` / `panel.js` |
| `?sprintpreview=1` | 强制冲刺姿态预览（`sprintPreview` 驼峰同义） | `main.js` / `panel.js` |
| `?ax/ay/az=` | 覆盖手臂偏移 xyz | `main.js` / `panel.js` |
| `?as=` | 覆盖手臂缩放系数（默认 1） | `main.js` / `panel.js` |
| `?ap/ayaw/ar=` | 覆盖手臂旋转 p/y/r（单位：度） | `main.js` / `panel.js` |
| `?panel=1` | 开场即展开摆位面板（否则按 P 开合） | `panel.js` |
| `?hipFov=` / `?adsFov=` | 覆盖世界相机腰射/开镜 FOV（度） | `main.js` / `panel.js` |
| `?adsMs=` | 覆盖 `timing.adsMs` 进/退镜时长（毫秒） | `main.js` / `panel.js` |
| `?swayPosGain=` / `?swayRotGain=` | 覆盖位置/旋转 sway 增益 | `main.js` / `panel.js` |
| `?maxSwayPos=` | 覆盖位置 sway 上限（米） | `main.js` / `panel.js` |
| `?maxSwayRotDeg=` | 覆盖旋转 sway 上限（度） | `main.js` / `panel.js` |
| `?bobAmp=` / `?bobFreq=` | 覆盖呼吸幅度（米）/ 频率（Hz） | `main.js` / `panel.js` |
| `?adsStabilityK=` | 覆盖开镜稳定系数（1 = 不抑制） | `main.js` / `panel.js` |
| `?kickBack=` / `?kickRotDeg=` | 覆盖后坐位移（米）/ 后坐旋转（度） | `main.js` / `panel.js` |
| `?sprintP/sprintYaw/sprintR=` | 覆盖冲刺姿态 p/y/r（单位：度） | `main.js` / `panel.js` |
| `?thp=` | 覆盖 `range.down.hp` 致死血量 | `main.js` / `panel.js` |
| `?tfall=` | 覆盖 `range.down.fallMs` 翻倒时长（毫秒） | `main.js` / `panel.js` |
| `?tdown=` | 覆盖 `range.down.downMs` 倒地保持时长（毫秒） | `main.js` / `panel.js` |
| `?tstand=` | 覆盖 `range.down.standUpMs` 起身时长（毫秒） | `main.js` / `panel.js` |
| `?tangle=` | 覆盖 `range.down.fallAngleDeg` 翻倒角度（度） | `main.js` / `panel.js` |
| `?mz=<sign>` | 强制枪口朝向符号 | `main.js` |
| `?gunlen=<num>` / `?gunLength=<num>` | 覆盖 `viewmodel.gunLength`（视觉枪长，米） | `main.js` / `panel.js` |

## 模型

`assets/weapon.glb` 来自 GitHub 上的一个开源 Godot 项目（`skyelynwaddell/vector0-godot`，`blender/arms_m4a1.glb`）：8.9k 面、42 根骨骼、自带 `Idle / Shoot / Reload / Run / Switch` 五条 FPS 视角动画。

**它没有明确的许可证**，是玩家社区的粉丝重制资产（造型对标 COD/EFT 的 M4A1）。因此：

- 仓库不提交模型本体（`.gitignore` 掉了），只提供 `tools/fetch-model.sh` 拉取；
- 仅用于本地自娱，不要公开分发或商用。

想换枪：把任意 `glb` 丢进 `assets/weapon.glb` 即可，`weapon-model.js` 会自动量尺寸、判枪口朝向、缩放到 `viewmodel.gunLength`（默认 0.75m）。动画名字对不上就在 `config/weapon.config.json` 的 `anim` 里改映射。

## 工程档案

> 2026-12-06 由 `ai-notes/`（项目文档、已知问题清单、手臂修复记录）与 `docs/evidence/`（三批取证）合并而来。原始截图、交接单与一次性脚本已从工作树移除，需要时回看 git 历史。

### 已知问题台账

图例：`fixed` 已进 main（附提交）；`deferred` 用户明确决定挂起、不进排期、代码不动；`pending` 行为存疑，待产品确认。

| ID | 问题 | 状态 | 要点 |
| --- | --- | --- | --- |
| P2-1 | hold 模式失焦不退镜 | `fixed` `1711d8b` | blur / `visibilitychange` / 指针锁丢失三路收敛到 `handleBlur()`：先 `clearHeld()` 清 `fireHeld/aimHeld`，再 `forceExitAds()`；恢复焦点不自动回镜 |
| P2-2 | 场景过暗 | `fixed` `5c30ad4` | 新增 `scene.ambient`（URL `?amb=`、面板都能调）；地面下半区亮度 18.5 → 27.2，只作用世界，`vmScene` 不动 |
| P2-3 | `adsMs` 只记首次开镜 | `deferred` | 一次性守卫逻辑，`reset()` 已清 `adsStartAt`；按决定不顺手清理残留 `null` 守卫 |
| P2-4 | 照门居中基准取点偏 | `fixed` `c7dccd4` / `377bdaa` | `findNotchPoint()` 改为顶端一档筛选 + 按 x 聚簇取两立柱内缘顶角中点；水平 ≤1px，垂直 3.5px(720p)/11.7px(1080p) 记为已知偏差 |
| P2-5 | 贴腮距离与开镜偏移耦合 | `fixed` `c8ae044` | 目距拆到 `viewmodel.eyeRelief`（默认 0.06，面板 0.06–0.24），`adsPos.z` 退出轴向摆位；旧存档只丢 z，其余保留 |
| P3-1 | 贴边只夹位置不夹速度 | `deferred` | 外向速度分量不清零，位置被反复 clamp，表现为贴墙抖动；不影响命中率 |
| P3-2 | 换弹收尾 hold 掉镜 | `deferred` | 不是几帧顿挫：`adsProgress` 被清 0 后要 241.7ms 才爬满，整段开镜动画重放（hold 路径已由 `7c7e368` 兜住，toggle 空仓路径仍按挂起处理） |
| P3-3 | 失焦 blur 不清 `fireHeld` | `fixed` `1711d8b` | 同 P2-1，统一走 `clearHeld()` |
| P3-4 | `__lab.reset()` 不清弹药与武器状态 | `deferred` | 只清 metrics / 连发计时，不补 `ammo / state / recoil / bloom / moveState`；自动化连测初态不干净 |
| P3-5 | `damage.limb` 死配置 | `deferred` | 命中判定只返回 head/body，该键无人读；不为它新造四肢 hitbox |
| P3-6 | `timing.switchMs` 死配置 | `deferred` | 切枪未实现，无消费方 |
| P3-7 | 其余死配置 | `deferred` | `feedback.hitmarkerScale`（尺寸写死在 CSS）、`audio.nearCrackM`（`near:true` 写死）、`anim.handgun`、`anim.switch`（被通用循环注册但从不播放，不算零引用） |
| P3-8 | 开镜中按冲刺落到 idle 并退镜 | `pending` | 可能是「冲刺打断开镜」的设计，也可能是状态互斥副作用，待确认 |
| P3-9 | 枪身轮廓偏黑 / `vmScene` 灯光独立 | `deferred` | 世界提亮不带动枪身；右下枪身区亮度三档 16.1 / 22.5 / 26.3（`amb` 0 / 6 / 10） |
| P3-10 | 靶子倒地闪烁 | 缓解，未验证 | 主嫌疑 z-fighting（牌面绕 x 翻 −90° 后与地面精确共面），用材质 `polygonOffset -1` 缓解（`6b2b9cd`）；软渲染复现不出逐帧交替，**不能表述为「已消除」**，须真机 GPU 目视复核。禁止用调 near/far、开 logDepthBuffer、关阴影来凑 |
| A-1 | `spread.airDeg` 读而不生效 | `deferred` | 全仓无跳跃状态，两个调用点写死 `airborne: false`，惩罚项恒为 0；倾向删键 |
| A-3 | 极低帧率（<2fps）fps 读数跳变 | `deferred` | `12cb1cd` 已修「低帧率下 fps 虚高」（分母改用 `rawDt`），残余是 0.5s 统计窗口的粒度问题 |

> 2026-12-04 曾有一条 `81b9d32` 清理七项死配置，按当日决定已从分支历史撤除，**这些键目前在 config 里保持原样**；要恢复那次改动，照它的 diff 重做即可。

### 技术侧待修（审计 10 条，剩 6 条）

原审计基线是 `2d55a8c`，之后已有 4 条落地，别再当待办翻出来：开火姿态滞后（`2df21ee` 抽 `syncCameraPose()`，只在真正开火时同步一次）、换弹收尾回镜与 toggle 边沿（`7c7e368`）、射速 654.5→720 RPM（`a93a9b2`，发间隔对齐 10 个逻辑步）。

| # | 类型 | 问题 | 位置 | 成本 | 影响 |
| --- | --- | --- | --- | --- | --- |
| 4 | 压根没实现 | 冲刺态没有「按火退出冲刺」的转换，开火被两道短路吞掉 | `weapon-fsm.js:83`（冲刺分支 `if (input.aim \|\| input.fire) return`） | 2 行 | 冲刺中按左键 30 帧 0 发；Shift 一直按着则无限期不响 |
| 6 | 已实现没生效 | 靶相位、倒地节奏、闪红、弹壳寿命挂 `dtReal`，低于 20fps 变慢动作 | `main.js:627-628` `range.update(dtReal)` / `feedback.update(dtReal)` | 2 行（完整拆分 +15 行） | 进给倍率 `min(1, 0.05×fps)`：20fps 1.0、10fps 0.5、5fps 0.25；玩家不缩水、靶变慢 |
| 7 | 已实现没生效 | `spread.airDeg` 恒不生效 | `ballistics.js:23` 读，`main.js:358/630` 写死 `airborne:false` | 3 行 | `airDeg 3.5` 恒乘 0（同 A-1） |
| 8 | 已实现没生效 | sim 的后坐口径是运行期的 2.86 倍，climb 报的是 aim 空间量 | `tools/sim.mjs` 射线未乘 0.35 | 4 行 | 玩家看到的画面角是 `(vis+aim)×0.35`，sim 报的是 aim 分量 |
| 9 | 已实现没生效 | sim 六项对散布零可观测 | `sim.mjs:38/88` state 恒 `{ads:true, speed01:0}`，六项输出不读 `deg()` | 6–8 行 | 换 5 组 spread 参数六项逐字节相同是必然；横漂 7% 是图案 x 占比，不覆盖移动靶 |
| 10 | 已实现没生效 | sim 血量写死 100，运行期是 90 | `sim.mjs:66` | 2 行 | 今天发数不偏（3/2），伤害或血量一跨进位就偏 |

改 #9 时注意：「不新增常驻指标」是既定口径，做成一次性只读探针不越界，变常驻门禁要先过 CPO。

### 已核实不是缺陷（下一轮别当改进翻出来）

- **满镜后 `adsDone` 不会每帧重复**：push 只在 `weapon-fsm.js` 爬升块内，实测满镜后 300 帧仅 1 次。
- **换弹中按 R 不会二次触发**：reload 态不可达，`reloadEdge` 被清掉；代价是途中按的 R 不排队。
- **倒地靶不会被命中、不续计 hits**：`boxes()` 只返回 `up` 态，`applyHit` 再兜一道 `absorbed`；击杀那一发计入 `hits` 是口径设计。
- **spread 除 `airDeg` 外 6 个键全部生效**：`patternShare 0.55 × 0.35 = 0.19` 是刻意压低的可见系数，不是链路断了；`aimRecoverTauSec 1.6` 下 30 发累积到稳态约 80%，是「需要压枪」的设计。
- **首发吃到本发 0.05° bloom**：`spread.onShot()` 在 `fireRound()` 之前，是否从第二发起算属产品语义。

### 照门对齐（已定案）

- 结论：`viewmodel.adsPos = [-0.0563, -0.015, 0]`（3×3 网格第 3 行第 2 列）。
- 改前 `[-0.058, -0.02]`：dx −5.1px、dy +17.5px、欧氏 18.2px，缺口明显偏左下，十字压在开口右上角。
- 改后：dx −1.4px、dy +0.5px、欧氏 1.5px，十字落在开口中心，枪身完整在画内。
- 判据：1440×900 下 ≤3px 通过；3–9px 修一轮后记录收尾；≥9px（屏高 1%）红线必修。
- 当量：水平 +2360.8 px/世界单位、垂直 −2091.1（实测响应更陡，约 3000，网格按实测铺）。重复性 1σ 水平 0.003px / 垂直 0.17px。
- 作废数：早期「dx +22.68 / dy +976.28」那组取点聚到了机匣/护木上缘，投影落在屏外（v≈1.585），不是可见照门，不得引用。

### 手臂显示修复

`showArms=true` 却看不到手臂、面板枢轴一给非零值就飞出视锥，真因在 `src/arms-pose.js` 的骨架回写，三条叠加：

1. **世界矩阵过期**：`mixer.update` 刚改写局部 TRS，`matrixWorld` 还是上一帧的，反推局部矩阵逐帧累积误差。
2. **枢轴逐骨倍增**：父骨骼套一次枢轴，子骨骼又基于「已含父级枢轴」的世界矩阵再套一遍。
3. **`decompose` 丢剪切**：4×4 局部基矩阵拆回 TRS 再重组会丢掉剪切分量，低模手臂被撑变形。

修法：枢轴只作用在手臂子树根骨骼（`PalmIKR / PalmR / ShoulderR / PalmIKL / ShoulderL`）；回写前先 `updateWorldMatrix(true, true)`；新局部矩阵直接写 `b.matrix` 并置 `matrixAutoUpdate = false`；枢轴归零的中性路径把锁住的骨骼复位回 `matrixAutoUpdate = true`。

顺带核实：存档恢复的度→弧度方向（`sv * DEG`）本来就是对的，改成 `/ DEG` 会产生 −86 rad 量级直接炸开，`main.js` 未改动。修复后 `armsVisible=true`、drawCalls 稳定 23、sim 六项与基线一致。

### 第二轮验收结论

- **玩法：通过。** 点射 0.150° vs 连发稳态 1.464°，差 9.8×，「打长了会变差」第一次真的存在；后坐上抬→左偏→右回三段可见，第三段（0.40 靶高）偏弱但可察觉；满梭停 0.5s 残留 0.900°，判为「打空一梭的学费」，接受。触顶发数 14/15 之间随帧率取整漂移，记录不修。
- **视觉：通过。** 准星 3px 加深描边（D1 4.545）、面板 faint 灰阶（WCAG 4.760）、曳光二次衰减（比值 0.444）、网格次线提亮都在；`--accent` 未被误动。
- **门禁：落地但无硬效力。** 见上一节的 1fps 限制。

### 批次与提交

| 提交 | 内容 |
| --- | --- |
| `a93a9b2` | rpm 700→720，发间隔对齐 10 个逻辑步，实测 720.0 RPM |
| `2df21ee` | 开火前同步当前累积姿态，快速划动滞后 2.10° → 0.00° |
| `7c7e368` | 换弹期间记住按住右键的意图，收尾立即回镜，不吞 toggle 按下沿 |
| `31d6750` | `patternShare 0.45→0.55`，真实准心偏移占比提高，横漂仍 7.0% |
| `c7dccd4` | 缺口中心取点结构化 + 探针活值口径 / 真实矩阵投影 / 读写校验 |
| `a2c55c5` | 准星与命中标记加描边、网格次线提亮、面板 faint 灰阶、曳光二次衰减 |
| `377bdaa` | 照门 `adsPos [-0.0563, -0.015]` 落进默认值，欧氏 18.2px → 1.4px |
| `1be3484` / `8b69cfd` | `.nojekyll` 上线 Pages；`assets/weapon.glb` 入库（867KB） |

## 已知限制

- **走位无碰撞**：人物可以穿过靶子和场景物体，只有 `boundsX / boundsZ` 边界钳制，没有物理碰撞体。
- **手臂贴合度仍在精修**：`viewmodel.showArms` 默认 `false`，`?showArms=1`（别名 `?arms=1`）时两条手臂蒙皮网格可见、不糊屏。姿态完全走 glb 原生 clip，面板只在最外层叠加 `armsOffset / armsScale / armsRot`（`?ax/ay/az/as/ap/ayaw/ar=`）微调；骨架链不做重排（重排会破坏蒙皮绑定）。该低模骨架未做反向运动学（IK），实测把掌心刚性钉到握把/护木锚点会把上臂-前臂拉直，观感反而更差，故未内置锚点钉扎；当前状态不应视为「已贴合握把」。换弹/冲刺姿态同样由 clip 驱动。
- **命中判定是 AABB**：射线打盒子包围体，不是精确网格；够用，但打靶纸边缘会有一点误差。
- 云上验证只覆盖逻辑层：沙箱浏览器起不来 WebGL（`--disable-gpu`），画面和帧率必须在本地有独显的机器上测。
- 暂无阴影、无后处理、无子弹下坠（靶场都在 30m 内，弹道近似直线）。
- **CDP 独立 profile 隔离未验证**：`.cdp-profile/` 已在 `.gitignore`，但独立浏览器配置目录与本机默认 profile 的隔离效果尚未专门回归。
- **网格次线 720p 不过**：900p 实测 ΔY 13.92 通过，720p 8.32 不过。再提亮会让次线材料亮度压过主线造成层级倒置，维持 `0x2a333d`，判为 1px 线抗锯齿的已知限制（D2 已签「层级优先于 720p 达标」）。
- **满梭停火残留**：30 发打完停 0.5s 仍有 0.900° 散布，1.4s 全清。这是堆积模型的预期代价，不是缺陷。
- **换弹态基线截图未捕获**：1fps 下换弹动画每帧只推进 0.047s，抓不到中段窗口，已写入 manifest 的 `omitted`。
- **fps 数值不可用于判性能**：软渲染下采样只有 8 个、`mean 1.02`，字段已带 `renderer` / `caveat` 标注。
- **模型本体不入库**：`assets/*.glb` 被 `.gitignore` 排除（`8b69cfd` 那笔是 Pages 上线用的单独入库），仅用于本地自娱，不公开发布或商用。

### 不要再做的事

- 改动一律走分支 + patch，补丁用 `git format-patch` 现出，不留存档
- 不碰 Windows 端的 `wip/local-before-r1` 备份分支
- 不在公开仓库上 force push；`git am` 失败即 `--abort`，不改写历史
- 不为让门禁变绿而放宽阈值，也不把 1fps 环境的假红当回归
- 已 `deferred` 的条目不算待改进，重启要单独立项

### 文档归档

原 `ai-notes/`（`项目文档.md` 442 行、`已知问题清单.md` 217 行、`手臂修复记录.md` 90 行、`取证脚本/`）与 `docs/evidence/`（`2026-12-06-b2` 测 rpm 与滞后、`2026-12-06-notch-center` 照门攻坚、`2026-12-06-visual` 前后对比 70 余张）已于 2026-12-06 全部并入本篇并删除目录。可复现的工具留在 `tools/`，一次性脚本与截图只在 git 历史里。
