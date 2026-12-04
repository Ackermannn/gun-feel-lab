# KNOWN-ISSUES · gun-feel-lab 已知问题清单

- 基线 commit：`85d1f65`（main）
- 生成时间：2026-12-04
- 整理分支：`chore/low-prio`
- 清单来源：`gun-feel-lab-scan/REPORT.md`、`SECTION-B-static.md`，以及 2026-12-04 独立审计复核（行号以本工作区基线为准）

## 状态图例

| 状态 | 含义 |
| --- | --- |
| `deferred` | 用户 2026-12-04 决定暂不修，记档待后续排期 |
| `fixed-in-flight` | 归属其他在飞分支，本分支不触碰对应文件 / 行段 |
| `fixed` | 本分支已修复（附提交哈希） |
| `pending-product-confirmation` | 行为存疑，待产品确认是否为设计如此，代码暂不改动 |

---

## 一、P2 条目

### P2-1 hold 模式失焦不退镜 — `fixed-in-flight`

- **现象**：hold 瞄准模式下，窗口失焦或指针锁丢失后不退出 ADS，镜内状态卡住。
- **根因**：`src/main.js` 窗口失焦 / 指针锁丢失段（`blur`、`pointerlockchange`、`forceExitAds` 相关行）在 hold 边沿的退镜链路不完整。
- **影响面**：自动化脚本与截图场景可能停留在开镜态。
- **归属**：`fix/hud-hold` 分支。本分支不碰该段，包括其 blur / 退镜逻辑。

### P2-2 场景过暗 — `fixed`（本分支 `158e95c`）

- **现象**：默认世界只有半球光 0.55 + 两盏方向光，无环境光；地面 `0x1a1f26` 反射弱，下半区平均亮度仅 18.5/255，靶纸与地面细节压在暗部。
- **根因**：世界漫反射缺一档可独立调节的环境光；光照强度原本写死在渲染初始化段，没有配置 / 面板 / URL 通道。旧手段 `?exp=2.2` 是整体曝光（`toneMappingExposure`），枪身视角与世界一起被拉，不是环境补光。
- **修法**：新增配置 `scene.ambient`，URL `?amb=` 与面板「场景灯光 · 环境光强度」两条路都生效；`amb=0` 时不挂环境光灯（原暗档的半球光、两方向光、地面色、18→55m 雾均未改动），`>0` 时补一层冷灰 `AmbientLight(0x8899aa)`，只加入世界场景，不进 `vmScene`。
- **实测**（同机位、`showArms=0`、瞄准 t10，下半区地面平均亮度 0–255）：

  | 档位 | 参数 `amb` | 地面亮度 | 整幅 | 上部 | 右下枪身区* |
  | --- | --- | --- | --- | --- | --- |
  | 原暗档（还原值） | 0 | 18.5 | 18.0 | 17.6 | 16.1 |
  | 新默认档 | 6 | 27.2 | 22.6 | 18.0 | 22.5 |
  | 提亮档 | 10 | 32.2 | 25.2 | 18.2 | 26.3 |

  \* 枪身区为右下屏域采样，含背景世界像素；`vmScene` 灯光未随 `amb` 改变。
- **还原方法**：URL 带 `?amb=0`，或面板把「环境光强度」归 0，即回到 18.5 那档观感。
- **回归**：`tools/sim.mjs` 六项与基线一致（开镜 241ms、首发 σ 0.074°、10m 胸靶 3 发·257ms、25m 头靶 2 发·171ms、横漂 7.0%、30 发爬升 0.70°/0.39°）。

### P2-3 adsMs 只记首次开镜 — `deferred`（用户明确挂起）

- **现象**：`metrics.adsMs` 只在首次开镜计时，之后再开镜保持 `null`。
- **根因**：`adsStartAt` / `metrics.adsMs` 的一次性守卫逻辑。
- **现状**：基线 `85d1f65` 已补 `reset` 时清 `adsStartAt`；`src/main.js` 仍残留三处 `null` 守卫（约 390、397、424、456 行）。按挂起决定，本批一律不碰，也不顺手清理这些守卫。

---

## 二、P3 条目

### P3-1 贴边只夹位置不夹速度 — `deferred`

- **现象**：贴到场地边界后，外向速度分量仍保留并持续外推，位置被每步 clamp 反复拉回，表现为贴墙抖动。
- **根因**：`src/main.js:468-469` 位置积分后只对 `eye.x / eye.z` 做边界钳制，没有清零朝外的速度分量。
- **影响面**：贴墙视角与位置抖动；不影响命中率跑分。

### P3-2 换弹结束 hold 模式掉镜顿挫 — `deferred`

- **现象**：hold 模式右键仍按住时，换弹结束先回 `idle` 而非直接回 `ads`，下一帧才重新进 ADS，出现一瞬掉镜顿挫。
- **根因**：`src/weapon-fsm.js:50` 换弹结束决策 `this.state = this.adsLatch ? 'ads' : 'idle'`，`adsLatch` 在换弹期间已落，未按当前 `input.aim` 按住状态直接回 ADS。
- **影响面**：换弹收尾一帧的 ADS 进度回落 / 掉镜帧数。

### P3-3 失焦 blur 不清 fireHeld — `fixed-in-flight`

- **现象**：窗口失焦走 blur 退镜链路时，`input.fireHeld` 未一并清零，开火按住状态残留。
- **根因**：blur 监听在 `src/main.js:229`（`window.addEventListener('blur', forceExitAds)`），回调只调 `forceExitAds()` 退镜，未清 `fireHeld`。注意 `src/main.js:247` 是面板打开路径（`setPanelOpen`）里清 `fireHeld / aimHeld` 的行，不是 blur 回调，勿按 247 定位。
- **归属**：同 P2-1，归 `fix/hud-hold` 分支，本分支不碰。

### P3-4 `__lab.reset()` 不清弹药与武器状态 — `deferred`

- **现象**：跨场景自动化调用 `__lab.reset()` 后沿用上一轮的弹匣余量、武器状态、后坐与散布。
- **根因**：`src/main.js:671-676` `reset()` 只清 `metrics`、`burstStart/burstHits`、`adsStartAt`，未回补 `weapon.ammo`、`weapon.state`、`recoil`、`spread.bloom`、`moveState` 等。
- **影响面**：自动化跑分 / 多场景连测的初始状态不干净。

### P3-5 `damage.limb` 死配置 — `deferred`

- **现象**：配置 `damage.limb = 25`，命中判定从不返回 `limb`，该键无人读取。
- **根因**：`src/ballistics.js` 命中部位只判 `head / body`；目标网格没有四肢分块。
- **处理倾向**：默认删除配置键；不为它新造四肢 hitbox（属新功能，不在修 bug 范围）。若日后要四肢伤害档，此键可单条回滚恢复。

### P3-6 `timing.switchMs` 死配置 — `deferred`

- **现象**：配置 `timing.switchMs = 600`，全仓零引用。
- **根因**：切枪功能未实现，没有对应状态机 / 输入路径消费该时长。

### P3-7 其余死配置：`hitmarkerScale` / `nearCrackM` / `anim.handgun` / `anim.switch` — `deferred`

- **`feedback.hitmarkerScale = 1.0`**：命中标记尺寸写死在 `index.html` CSS（30px、hitpop 动画），配置无人读。
- **`audio.nearCrackM = 6`**：近场 crack 不分距离，开火路径写死 `near: true`，距离阈值配置无人读。
- **`anim.handgun = "Gun"`**：除 `src/weapon-model.js` 泛型遍历外无引用，注册出的 action 从不播放。
- **`anim.switch = "Switch"`**：见下方「勘误 1」——被通用循环注册，但 action 从不播放，不算纯死配置。

### P3-8 开镜中按冲刺落到 idle 并退出 ADS — `pending-product-confirmation`

- **现象**：ADS 过程中按冲刺，姿态落到 `idle` 并退出 ADS。
- **判断**：这可能是设计上的「冲刺打断开镜」，也可能是状态互斥的副作用；行为存疑，暂不改代码，待产品确认。

### P3-9 枪身轮廓偏黑 / `vmScene` 灯光独立于世界 — `deferred`

- **现象**：默认暗光下枪身轮廓偏黑；枪身视角场景（`vmScene`）的灯光与世界场景相互独立，世界提亮不会带动枪身。
- **边界**：本轮不改 `vmScene` 默认灯光与枪身美术；现状数值与三档枪身区测量见文末「六、P3-9 现状测量」，供下一轮决策。

---

## 三、审计补充条目

### A-1 `spread.airDeg` 读而不生效 — `deferred`（原 SECTION-B 漏标，见勘误 2）

- **现象**：配置 `spread.airDeg = 3.5`，`src/ballistics.js:23` 读取它计算滞空散布惩罚，但两个调用点（`src/main.js:322`、`591`）都写死 `airborne: false`；全仓没有跳跃 / 滞空状态，该项恒不生效。
- **处理倾向**：删键并去掉读取，行为不变；不新造滞空判定（超出本批范围）。

### A-2 写死、无配置项的参数 — 备注，非配置漂移

- 视角灵敏度、后坐抖动系数、bob 频率 / 幅度等直接写在代码里，config 无对应键；属有意简化，不算「写了不读」的漂移，登记备查。

---

## 四、勘误（对原体检报告 / SECTION-B 的两条修正）

1. **`anim.switch` 不是纯死配置**：它在 `src/weapon-model.js:79` 的通用动画遍历中被取 clip 名并注册进 `actions`（`:83` 还有一条 `'switch'` 的 `clampWhenFinished` 判断），只是注册后的 action 全仓没有任何播放调用。结论应表述为「注册但从不播放」，而非「零引用」。
2. **`spread.airDeg` 被读取但永不生效**：`src/ballistics.js:23` 确实读了 `s.airDeg`，只是 `airborne` 在两个调用点恒为 `false`，滞空惩罚项恒为 0。原 SECTION-B 把它归为纯未列项，实际是「读而不生效」。

---

## 五、死配置现状说明（避免文档与代码对不上）

- 2026-12-04 曾有一条清理提交 `81b9d32`（`chore(config): 清理七项写了但不生效的死配置`），把 `damage.limb`、`timing.switchMs`、`spread.airDeg`、`feedback.hitmarkerScale`、`audio.nearCrackM`、`anim.handgun`、`anim.switch` 从 config 与代码读取处移除。
- 按用户当日决定，该提交已从 `chore/low-prio` 分支历史撤除（本地对象仍残留，分支历史不含它）；**上述配置键目前在 `config/weapon.config.json` 中保持原样**。本清单把这几条记为 `deferred`，日后排期时可重新决定接线或删除。
- 若需要恢复那次清理的改动，可参照已撤除提交 `81b9d32` 的 diff 重新实施；若仅想回滚某个单项，对应键值仍在基线配置里。

---

## 六、P3-9 现状测量（供下一轮决策，本轮未改默认）

### 世界场景灯光（`src/main.js` 渲染初始化段）

| 灯 | 类型 | 颜色 | 强度 | 位置 / 备注 |
| --- | --- | --- | --- | --- |
| 半球光 | HemisphereLight | 天 `0x9fb6c8` / 地 `0x2a2f36` | 0.55 | — |
| 主方向光 sun | DirectionalLight | `0xfff2dd` | 1.5 | (6, 9, 4) |
| 轮廓方向光 rim | DirectionalLight | `0x6e9bd8` | 0.6 | (-8, 4, -10) |
| 地面 | MeshStandardMaterial | `0x1a1f26` | roughness 0.95 | — |
| 雾 | Fog | `0x0d1218` | 近 18m / 远 55m | — |
| 环境光（本轮新增） | AmbientLight | `0x8899aa` | 随 `scene.ambient`，默认 6；`0` 时不挂 | 仅作用世界 |

### 枪身视角场景 `vmScene` 灯光（独立，本轮未动）

| 灯 | 类型 | 颜色 | 强度 | 位置 |
| --- | --- | --- | --- | --- |
| 半球光 | HemisphereLight | 天 `0xb8c8d8` / 地 `0x2a3038` | 1.6 | — |
| 主光 vmKey | DirectionalLight | `0xfff4e2` | 4.5 | (0.6, 1.2, 0.8) |
| 补光 vmFill | DirectionalLight | `0x8fb4ff` | 2.0 | (-0.8, 0.3, 0.5) |
| 环境 | PMREM `environment` | — | — | 来自 equirect 环境贴图 |

### 三档右下屏域（枪身区）平均亮度

| 档位 | `amb` | 枪身区亮度 |
| --- | --- | --- |
| 原暗档 | 0 | 16.1 |
| 新默认 | 6 | 22.5 |
| 提亮档 | 10 | 26.3 |

> 采样口径：右下角 `x>0.55w、y>0.55h` 区域隔 4 像素取亮度（0.2126R + 0.7152G + 0.0722B），含背景世界像素，非枪身网格单独测光；`vmScene` 灯光未随 `amb` 改变。

---

## 七、本分支已落地改动（`chore/low-prio`）

| 提交 | 类型 | 内容 |
| --- | --- | --- |
| `872bd49` | chore(serve) | 静态资源缓存头改为 `no-store, no-cache, must-revalidate`，避免改完代码读旧缓存 |
| `158e95c` | fix(scene) | 世界环境光可调（`scene.ambient` / `?amb=` / 面板），默认 `amb=6`，可 `?amb=0` 还原暗档 |
| `1e3e13d` | docs | 移除过期待办清单 `TODO.md`，已知问题统一由本文件承载 |
