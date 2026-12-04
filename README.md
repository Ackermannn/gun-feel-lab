# gun-feel-lab

一把 M4A1，一个靶场，只研究一件事：**射击手感**。

不是完整 FPS，也没有关卡、敌人 AI、联网。目标是把「开枪那一下」拆开——后坐、枪声、命中反馈、镜头反馈、移动对枪法的影响——做成可调参数、可验证指标的实验台。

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
| P | 摆位面板（拖动即时生效；URL `?panel=1` 开场即展开） |
| F2 | 导出 `metrics.json` |

移动与射击互相耦合：开镜时移速按 `adsSpeedK` 折减；当前移动速度（归一化 `speed01`）会反过来加大开火散布、撑大准心环，并驱动枪身 bob，走得越快散得越开。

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

| 靶 | 距离 | 说明 |
| --- | --- | --- |
| t5 | 5m | 静止，校枪感 |
| t10 | 10m | 静止，测 TTK |
| t15 | 15m | 静止 |
| t20 | 20m | 左右横移 ±2.4m @0.55Hz，练提前量 |
| t25 | 25m | 只露头，练头部倍率（60 伤害 2 发） |

### 靶子击倒与自动起身

每个靶独立累计伤害：伤害沿用 `damage.body / head / limb`（34 / 60 / 25），血量阈值在 `range.down.hp`（默认 100）。胸靶 3 发身体（34×3=102）即倒，头靶 2 发（60×2）。

- **击倒**：血量到 0 后，靶绕自己底边轴向后方翻倒约 90°，`fallMs`（默认 350ms）缓动落地，不瞬移；倒地时叠一声低频闷响（`audio.down()`，程序化合成）。
- **倒地不可命中**：`boxes()` 不返回非站立状态的靶，倒地/翻倒/起身过程中子弹打到该靶不计 `hits / headshots`（`shots` 照常累加），由命中流程兜底吸收。
- **自动起身**：倒地保持 `downMs`（默认 4000ms）后，用 `standUpMs`（默认 600ms）缓动立回；起身后恢复原位移与可命中状态。横移靶 `t20` 的横移相位由连续时钟驱动，倒地/起身期间不重置，起身后继续同相位横移，不跳变。
- **朝向**：靶纸材质为双面（`DoubleSide`），翻倒后不会露出空白背面；命中闪红复用既有 `flash` 逻辑。

`range.down` 配置项（新增段，未改动任何既有默认值）：

| 字段 | 默认值 | 含义 |
| --- | --- | --- |
| `hp` | 100 | 单靶等效致死血量 |
| `fallMs` | 350 | 翻倒过渡时长（毫秒） |
| `downMs` | 4000 | 倒地保持时长，到时自动起身（毫秒） |
| `standUpMs` | 600 | 起身过渡时长（毫秒） |
| `fallAngleDeg` | 90 | 翻倒角度（度，向后翻） |

URL 覆盖（参数名与面板一致）：`?thp=`、`?tfall=`、`?tdown=`、`?tstand=`、`?tangle=`。

## 摆位面板（P）

面板由一张**参数注册表**（`src/panel.js` 的 `GROUPS` 描述符数组）驱动：每项描述符 `{ label, key, path, min, max, step, deg, def, type, options }`，滑杆、数值框、开关、下拉、当前值/默认值对照、一键回默认、URL 与 JSON 导出都从这张表生成；新增参数只需加一项。`type:'check'` 为开关，`type:'select'` 为下拉，缺省为滑杆+数字框。

- 滑杆拖动与数字输入框**双向同步**；每行显示当前值与默认值，非默认值高亮；↺ 单行回默认。
- 改动实时回填 `cfg`，不刷新页面、不重建几何材质。
- 覆盖参数：枪身缩放 K、viewmodel FOV、腰射位置 xyz、腰射旋转 p/y/r（度）、开镜位置 xyz、开镜旋转 p/y/r（度）、手臂偏移 xyz、手臂缩放、手臂旋转 p/y/r（度）、瞄准模式，以及上表全部靶击倒参数；开关：「显示手臂」（`showArms`）、「调试行」（`showDbg`）。
- **来源标记**：每个控件旁标 `URL` / `已保存` / `默认`，表示当前值来自哪一层。优先级固定为 **URL 查询参数 > localStorage 存档 > config 默认值**；URL 显式带过的参数控件置灰，只如实反映生效值。开关在 URL 串里按 `arms=1` / `dbg=1` 出现，下拉按 `adsmode=toggle` 出现，JSON 片段里按 config 字段出现。
- **持久化**：全部面板参数（含两个开关、瞄准模式）存入 localStorage，key 为 `gunfeel.panel.v1`；改动节流约 200ms 写入，刷新后在首帧渲染前读回应用，不会先闪一帧默认值再跳回。localStorage 是本机存储，**换账号 / 换浏览器 / 换机器会失效**；参数调到满意后，推荐用「导出 JSON」写回 `config/weapon.config.json` 作为团队共享的稳定默认，localStorage 只作本机临时微调。
- **恢复默认**：与导出按钮并列，需二次确认——点一次变为「再点一次确认」，3 秒内不点自动取消；确认后清空 localStorage 回到 config 默认。若 URL 仍带着参数，URL 层继续压过存档与默认，生效结果以 URL 为准。
- **导出**：复制 URL 查询串、复制可写回 config 的 JSON 片段、落地 `panel-export.json`（Blob 下载到浏览器下载目录；浏览器沙箱不能直接写仓库 `metrics/`）。URL 只带非默认值；JSON 含 `viewmodel` 段、`range.down` 段与 `adsMode`，旋转在 JSON 内为弧度。最近一次导出暂存在 `window.__lastPanelExport = { url, json }` 供脚本读取。
- 面板开合不抢指针锁：P 仅显隐面板，WASD、开镜、射击照常可用。

### 瞄准触发模式 `adsMode`

| 取值 | 行为 |
| --- | --- |
| `hold`（默认） | 按住右键进 ADS，松开立刻退镜（COD 手感） |
| `toggle` | 点一下右键进镜，再点一下退镜；冲刺、换弹、窗口失焦 / 指针锁丢失都会强制退镜 |

进/退镜仍走原有时序：`adsMs`（约 240ms）插值、`sprintOutMs` 冲刺抑制保留，不做瞬时切换；准心收敛、散布、FOV 过渡不受影响。URL 写法：`?adsmode=hold` 或 `?adsmode=toggle`。

## 参数默认值清单

> 本轮只**新增** `range.down` 段与手臂微调字段；下表「既有默认」一列在本轮**未被改动**，仍以 `config/weapon.config.json` 为准。

| 字段 | 默认值 | 谁在用 | 备注 |
| --- | --- | --- | --- |
| `viewmodel.modelScaleK` | 1.4 | 枪身视觉缩放 | 既有默认，未改 |
| `viewmodel.vmFov` | 60 | viewmodel 相机 FOV | 既有默认，未改 |
| `viewmodel.hipPos` | [0.13, -0.16, -0.80] | 腰射位置 | 既有默认，未改 |
| `viewmodel.hipRot` | [0.0698, 0.1745, -0.1571] | 腰射旋转（弧度） | 既有默认，未改 |
| `viewmodel.adsPos` | [0, 0, -1.15] | 开镜位置 | 既有默认，未改 |
| `viewmodel.adsRot` | [0, 0, 0] | 开镜旋转（弧度） | 既有默认，未改 |
| `viewmodel.showArms` | false | 手臂蒙皮显隐 | 既有默认，未改 |
| `viewmodel.showDbg` | false | 底部调试行显隐 | 既有行为，默认隐藏，未改 |
| `adsMode` | `hold` | 瞄准触发模式（hold/toggle） | 本轮新增，默认与现有手感一致 |
| `viewmodel.armsOffset` | [0, 0, 0] | 手臂偏移（面板/URL 可调） | 本轮补运行期兜底默认 |
| `viewmodel.armsRot` | [0, 0, 0] | 手臂旋转（弧度，面板按度显示） | 本轮补运行期兜底默认 |
| `viewmodel.armsScale` | 1 | 手臂缩放 | 本轮补运行期兜底默认 |
| `range.down.hp` | 100 | 单靶致死血量 | 本轮新增 |
| `range.down.fallMs` | 350 | 翻倒过渡时长 | 本轮新增 |
| `range.down.downMs` | 4000 | 倒地保持时长 | 本轮新增 |
| `range.down.standUpMs` | 600 | 起身过渡时长 | 本轮新增 |
| `range.down.fallAngleDeg` | 90 | 翻倒角度（度） | 本轮新增 |
| `damage.body / head / limb` | 34 / 60 / 25 | 部位伤害 | 既有默认，未改 |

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
src/main.js           固定步长 1/120 主循环、双相机渲染、移动状态、指标采集、__lab 验收接口
src/panel.js          注册表驱动的实时摆位面板（滑杆/数值框/回默认/URL+JSON 导出）
tools/sim.mjs         无头跑分（不开浏览器，纯逻辑出 metrics/latest.json）
tools/cdp-lab.mjs     走 CDP 跑真机完整验收，出报告 + 截图
tools/cdp-shots.mjs   按多组 URL 参数出腰射/开镜 A/B 截图
tools/glb-inspect.mjs 解析 glb 节点层级与 mesh 包围盒，看模型朝向
config/weapon.config.json   全部手感参数
config/recoil-pattern.json  30 发后坐图案（度）
```

关键实现选择：

- **双相机渲染**：世界一套相机（FOV 90/82），viewmodel 另一套（FOV 60，near 0.01），`clearDepth()` 之后单独渲染。这样枪不会插进墙里，也不吃世界雾。
- **后坐拆两路**：`patternShare 0.45` 的图案落到准心上（需要你压枪），剩下的进弹簧只做视觉冲击，快速回位。这是「顶手但不毁枪法」的关键。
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
| 10m 胸靶 TTK | 3 发 / 257ms | ≤3 发 |
| 25m 头靶 | 2 发 / 171ms | — |
| 前 10 发横向漂移 | 7% | <15% |
| 30 发后准心偏移 | 0.7° 竖 / 0.39° 横 | — |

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
node tools/cdp-shots.mjs "k=1.0&adsz=-0.95" "k=1.1&adsz=-0.85" "k=1.4&adsz=-1.15"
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
| `?exp=<num>` | 覆盖 `toneMappingExposure`，默认 1.2 | `main.js` |
| `?hipx/hipy/hipz=`、`?adsx/adsy/adsz=` | 覆盖腰射/开镜位置分量 | `main.js` |
| `?hipP/hipYaw/hipR=` | 覆盖腰射角度（单位：度） | `main.js` |
| `?adsP/adsYaw/adsR=` | 覆盖开镜旋转 p/y/r（单位：度） | `main.js` / `panel.js` |
| `?arms=1` | 临时显示手臂蒙皮网格（`viewmodel.showArms`，默认关） | `main.js` |
| `?adsmode=hold|toggle` | 瞄准触发模式（默认 hold） | `main.js` / `panel.js` |
| `?ax/ay/az=` | 覆盖手臂偏移 xyz | `main.js` / `panel.js` |
| `?as=` | 覆盖手臂缩放系数（默认 1） | `main.js` / `panel.js` |
| `?ap/ayaw/ar=` | 覆盖手臂旋转 p/y/r（单位：度） | `main.js` / `panel.js` |
| `?panel=1` | 开场即展开摆位面板（否则按 P 开合） | `panel.js` |
| `?thp=` | 覆盖 `range.down.hp` 致死血量 | `main.js` / `panel.js` |
| `?tfall=` | 覆盖 `range.down.fallMs` 翻倒时长（毫秒） | `main.js` / `panel.js` |
| `?tdown=` | 覆盖 `range.down.downMs` 倒地保持时长（毫秒） | `main.js` / `panel.js` |
| `?tstand=` | 覆盖 `range.down.standUpMs` 起身时长（毫秒） | `main.js` / `panel.js` |
| `?tangle=` | 覆盖 `range.down.fallAngleDeg` 翻倒角度（度） | `main.js` / `panel.js` |
| `?mz=<sign>` | 强制枪口朝向符号 | `main.js` |
| `?gunlen=<num>` | 覆盖 `viewmodel.gunLength`（视觉枪长，米） | `main.js` |

## 模型

`assets/weapon.glb` 来自 GitHub 上的一个开源 Godot 项目（`skyelynwaddell/vector0-godot`，`blender/arms_m4a1.glb`）：8.9k 面、42 根骨骼、自带 `Idle / Shoot / Reload / Run / Switch` 五条 FPS 视角动画。

**它没有明确的许可证**，是玩家社区的粉丝重制资产（造型对标 COD/EFT 的 M4A1）。因此：

- 仓库不提交模型本体（`.gitignore` 掉了），只提供 `tools/fetch-model.sh` 拉取；
- 仅用于本地自娱，不要公开分发或商用。

想换枪：把任意 `glb` 丢进 `assets/weapon.glb` 即可，`weapon-model.js` 会自动量尺寸、判枪口朝向、缩放到 `viewmodel.gunLength`（默认 0.75m）。动画名字对不上就在 `config/weapon.config.json` 的 `anim` 里改映射。

## 已知限制

- **走位无碰撞**：人物可以穿过靶子和场景物体，只有 `boundsX / boundsZ` 边界钳制，没有物理碰撞体。
- **手臂网格默认隐藏**：配置 `viewmodel.showArms` 默认 `false`（本轮未改动该默认值）。idle 握枪动作已接入播放，手臂能握住护木；骨架父子链与枪身原点不重合，偏移/缩放/旋转微调走面板或 `?ax/ay/az/as/ap/ayaw/ar=`，骨架链不做重排（重排会破坏蒙皮绑定）。
- **命中判定是 AABB**：射线打盒子包围体，不是精确网格；够用，但打靶纸边缘会有一点误差。
- 云上验证只覆盖逻辑层：沙箱浏览器起不来 WebGL（`--disable-gpu`），画面和帧率必须在本地有独显的机器上测。
- 暂无阴影、无后处理、无子弹下坠（靶场都在 30m 内，弹道近似直线）。
