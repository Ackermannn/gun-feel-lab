# KNOWN-ISSUES · gun-feel-lab 已知问题清单

- 基线 commit：`00d1cfd`（main）
- 生成时间：2026-12-04
- 整理分支：`docs/sync`
- 清单来源：`gun-feel-lab-scan/REPORT.md`、`SECTION-B-static.md`，以及 2026-12-04 独立审计复核（行号以基线 `00d1cfd` 为准）

## 状态图例

| 状态 | 含义 |
| --- | --- |
| `deferred` | 用户 2026-12-04 明确决定**挂起不修**：不进待办排期，代码暂不改动；后续若重启需单独立项 |
| `fixed` | 已进 main（附提交哈希；与在飞分支等价提交按 patch 内容对应） |
| `pending-product-confirmation` | 行为存疑，待产品确认是否为设计如此，代码暂不改动 |

---

## 一、P2 条目

### P2-1 hold 模式失焦不退镜 — `fixed`（main `1711d8b`）

- **现象**：hold 瞄准模式下，窗口失焦或指针锁丢失后不退出 ADS，镜内状态卡住。
- **根因**：旧 blur / 指针锁链路在 hold 边沿的退镜链路不完整，且只清 toggle 锁存，hold 下按住的瞄准标志残留。
- **修复**：`1711d8b` 把 blur、页面隐藏（`visibilitychange`）、指针锁丢失三种来源收敛到同一入口 `handleBlur()`：先 `input.clearHeld()` 清掉 `aimHeld / fireHeld`，再 `forceExitAds()`；hold / toggle 均回到 idle，恢复焦点后不自动回镜，必须重新按下。
- **依据**：`src/input.js` 的 `clearHeld()`；`src/main.js` `handleBlur` 段（blur / visibilitychange / pointerlockchange 三处接入）。

### P2-2 场景过暗 — `fixed`（main `5c30ad4`，与在飞分支 `158e95c` 内容等价）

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

### P2-3 adsMs 只记首次开镜 — `deferred`（挂起不修）

- **现象**：`metrics.adsMs` 只在首次开镜计时，之后再开镜保持 `null`。
- **根因**：`adsStartAt` / `metrics.adsMs` 的一次性守卫逻辑。
- **现状**：`reset()` 已清 `adsStartAt`（`src/main.js:705`）；`src/main.js` 仍残留 `null` 守卫（约 407、414、441、473 行）。按挂起决定，本批一律不碰，也不顺手清理这些守卫。

### P2-4 照门居中基准取点 — `fixed`（分支 `feat/eye-relief`，`e8f900e`；前置 `08a03db`）

- **现象**：ADS 完成态后照门两立柱相对屏幕中心有水平 / 垂直偏差；旧取点用「后带全部顶点 x 极值中点」切左右半区，机匣、拉机柄、导轨侧翼会把中点拽偏，左右各取「y 最高顶点」也可能落到护翼而非立柱顶角。
- **修法**：`findNotchPoint` 改为先取后带顶点 → 顶端一档（距最高点 ≤3mm）筛出立柱与中柱 → 按 x 聚簇（间隔 >6mm 分簇），最左 / 最右簇为两根立柱、中间中柱丢弃 → 每簇取自身最上一档顶点平均得内缘顶角，返回两顶角中点；分簇失败退回后带上缘顶点兜底。
- **实测**（默认 eyeRelief 0.117，1280×720 / 1920×1080）：缺口内宽 7.88%（容差 6–10%）；水平偏差 −0.384px / −0.576px，≤1px 通过；垂直偏差 3.5px / 11.7px 记为**已知偏差，不影响观感，不阻塞**（约屏高 1%，用户已认可）。
- **依据**：`src/weapon-model.js` `findNotchPoint()`；证据见 `docs/evidence/2026-12-04-eye-relief/`。

### P2-5 贴腮距离（eyeRelief）解耦 — `fixed`（分支 `feat/eye-relief`，`c8ae044`、`2c23f1f`）

- **现象**：目距此前挂在 `adsPos.z` 上，与开镜左右 / 上下偏移混在同一摆位向量；旧存档 / 旧链接里的 `adsPos.z` 会覆盖当前目距。
- **修法**：轴向目距拆到独立配置 `viewmodel.eyeRelief`（默认 0.117，面板「瞄准模型位置」组「前后」滑杆量程 0.06–0.24）；`adsPos` 只承担左右 / 上下偏移，`adsPos.z` 退出轴向摆位，旧链接 `adsz` 不再解析。
- **旧存档兼容**：只丢 `adsPos.z`（回到 0），`modelScaleK`、`adsPos.x` 等用户调过的旧值一律保留；不做迁移向导、不加提示弹窗。旧存档下因 `modelScaleK=1.62` 造成的离屏投影不是 bug，不修。
- **实测**：五点 sweep（0.06 / 0.09 / 0.117 / 0.16 / 0.24）单调收敛，缺口占比 15.21% → 3.86%，量程盖住 4%–14%；旧存档 `adsPos.z` 不覆盖 `eyeRelief`。

---

## 二、P3 条目

### P3-1 贴边只夹位置不夹速度 — `deferred`（挂起不修）

- **现象**：贴到场地边界后，外向速度分量仍保留并持续外推，位置被每步 clamp 反复拉回，表现为贴墙抖动。
- **根因**：`src/main.js:485-486` 位置积分后只对 `eye.x / eye.z` 做边界钳制，没有清零朝外的速度分量。
- **影响面**：贴墙视角与位置抖动；不影响命中率跑分。

### P3-2 换弹结束 hold 模式掉镜顿挫 — `deferred`（挂起不修）

- **现象**：hold 模式右键仍按住时，换弹结束先回 `idle` 而非直接回 `ads`，下一帧才重新进 ADS，出现一瞬掉镜顿挫。
- **根因**：`src/weapon-fsm.js:50` 换弹结束决策 `this.state = this.adsLatch ? 'ads' : 'idle'`，`adsLatch` 在换弹期间已落，未按当前 `input.aim` 按住状态直接回 ADS。
- **影响面**：换弹收尾一帧的 ADS 进度回落 / 掉镜帧数。

### P3-3 失焦 blur 不清 fireHeld — `fixed`（main `1711d8b`）

- **现象**：窗口失焦走 blur 退镜链路时，`input.fireHeld` 未一并清零，开火按住状态残留。
- **根因**：旧 blur 回调只调 `forceExitAds()` 退镜，未清 `fireHeld`；面板打开路径另有一处清 `fireHeld / aimHeld`，不是 blur 回调，勿按该行定位。
- **修复**：同 P2-1，`1711d8b` 的 `clearHeld()` 一次性清 `fireHeld / aimHeld`；blur、页面隐藏、指针锁丢失三路都走该入口，面板开合路径也复用 `clearHeld()`。
- **依据**：`src/input.js` `clearHeld()`；`src/main.js` `handleBlur` / `setPanelOpen` 段。

### P3-4 `__lab.reset()` 不清弹药与武器状态 — `deferred`（挂起不修）

- **现象**：跨场景自动化调用 `__lab.reset()` 后沿用上一轮的弹匣余量、武器状态、后坐与散布。
- **根因**：`src/main.js:702-707` `reset()` 只清 `metrics`、`burstStart/burstHits`、`adsStartAt`，未回补 `weapon.ammo`、`weapon.state`、`recoil`、`spread.bloom`、`moveState` 等。
- **影响面**：自动化跑分 / 多场景连测的初始状态不干净。

### P3-5 `damage.limb` 死配置 — `deferred`（挂起不修）

- **现象**：配置 `damage.limb = 25`，命中判定从不返回 `limb`，该键无人读取。
- **根因**：`src/ballistics.js` 命中部位只判 `head / body`；目标网格没有四肢分块。
- **处理倾向**：默认删除配置键；不为它新造四肢 hitbox（属新功能，不在修 bug 范围）。若日后要四肢伤害档，此键可单条回滚恢复。

### P3-6 `timing.switchMs` 死配置 — `deferred`（挂起不修）

- **现象**：配置 `timing.switchMs = 600`，全仓零引用。
- **根因**：切枪功能未实现，没有对应状态机 / 输入路径消费该时长。

### P3-7 其余死配置：`hitmarkerScale` / `nearCrackM` / `anim.handgun` / `anim.switch` — `deferred`（挂起不修）

- **`feedback.hitmarkerScale = 1.0`**：命中标记尺寸写死在 `index.html` CSS（30px、hitpop 动画），配置无人读。
- **`audio.nearCrackM = 6`**：近场 crack 不分距离，开火路径写死 `near: true`，距离阈值配置无人读。
- **`anim.handgun = "Gun"`**：除 `src/weapon-model.js` 泛型遍历外无引用，注册出的 action 从不播放。
- **`anim.switch = "Switch"`**：见下方「勘误 1」——被通用循环注册，但 action 从不播放，不算纯死配置。

### P3-8 开镜中按冲刺落到 idle 并退出 ADS — `pending-product-confirmation`

- **现象**：ADS 过程中按冲刺，姿态落到 `idle` 并退出 ADS。
- **判断**：这可能是设计上的「冲刺打断开镜」，也可能是状态互斥的副作用；行为存疑，暂不改代码，待产品确认。

### P3-9 枪身轮廓偏黑 / `vmScene` 灯光独立于世界 — `deferred`（挂起不修）

- **现象**：默认暗光下枪身轮廓偏黑；枪身视角场景（`vmScene`）的灯光与世界场景相互独立，世界提亮不会带动枪身。
- **边界**：本轮不改 `vmScene` 默认灯光与枪身美术；现状数值与三档枪身区测量见文末「六、P3-9 现状测量」，供下一轮决策。

### P3-10 靶倒地躺平期间与地面共面闪烁 — `adopted`（已采用 polygonOffset 深度偏置措施；无头不可验证，真机待目视复核）

- **现象**：靶被击杀进入 `down`（躺平）阶段后，靶纸面与地面出现明暗交替的闪烁；直立期未见，远端 20/25m 比近靶更明显。
- **几何推导（主嫌疑 z-fighting）**：rig 原点在地面 `y=0`，牌心相对 rig 为 `(0, eyeHeight+0.12−h/2, 0)`；绕 x 轴翻 −90° 后整块牌面落到 `y=0` 平面，与地面精确共面，是 z-fighting 的教科书场景；距离越远深度精度越低，远靶闪烁更重。方形靶改造后 `h=0.70`，牌心 `y=1.42`，倒地后仍落在 `y=0`，共面条件不变。
- **已排除**：
  - **flash 衰减**：命中闪红约 167ms 归零，躺平 `downMs=4000ms`，时间尺度对不上；`emissive` 后一行 `setRGB` 覆盖前一行 `setScalar`，是无害冗余，不是根因。
  - **法线 / 双面光照**：牌面材质已是 `DoubleSide`，双面法线不会造成逐帧明暗跳变。
  - **深度精度作为独立根因**：只是远靶共面闪烁的放大器，共面本身才是前提。
- **处置（2026-12-04，分支 `fix/fall-flash`，基线 `8f086ca`）**：按 z-fighting 成因，采用牌面材质 `polygonOffset`（`polygonOffsetFactor/Units = -1`，往相机方向压过地面），提交 `6b2b9cd`；不改几何、不留缝、不动命中判定。另两档经单变量对照后未合入：收角 88°（留 2° 几何缝）、rig 抬 3mm（立杆根部见缝）。对照截图见 `docs/evidence/2026-12-04-fall-flash/`。
- **验证边界**：无头 SwiftShader 软渲染不做真 GPU 深度抖动，复现不出逐帧交替；本措施**不能表述为「已消除闪烁」**，须真机带 GPU 目视复核后再下定论。待复核项：直立态牌面有无 polygonOffset 带来的轻微深度偏移假象。
- **兜底（明确禁止）**：调全局 near/far 或开 logDepthBuffer；为消闪关阴影、降画质。

---

## 三、审计补充条目

### A-1 `spread.airDeg` 读而不生效 — `deferred`（挂起不修；原 SECTION-B 漏标，见勘误 2）

- **现象**：配置 `spread.airDeg = 3.5`，`src/ballistics.js:23` 读取它计算滞空散布惩罚，但两个调用点（`src/main.js:339`、`608`）都写死 `airborne: false`；全仓没有跳跃 / 滞空状态，该项恒不生效。
- **处理倾向**：删键并去掉读取，行为不变；不新造滞空判定（超出本批范围）。

### A-2 写死、无配置项的参数 — 备注，非配置漂移

- 视角灵敏度、后坐抖动系数、bob 频率 / 幅度等直接写在代码里，config 无对应键；属有意简化，不算「写了不读」的漂移，登记备查。

### A-3 极低帧率（<2fps）下 fps 读数跳变 — `deferred`（挂起不修）

- **现象**：帧率掉到 2fps 以下时，HUD fps 在个位数档之间跳动（约 1~4 区间），读数粒度粗，不能作为真机低帧率手感依据。
- **现状**：`12cb1cd` 已把帧率统计分母从夹紧后的 `dtReal` 改为未夹紧的 `rawDt`，长卡顿（`rawDt > 0.5s`）或页面隐藏时清空旧采样，修复了低帧率下 fps 被抬高数倍的虚高问题。残余的极低帧读数跳变属 0.5s 统计窗口四舍五入的粒度问题；无头环境样本帧不足，未拿到真机对照。
- **处置**：挂起不修，待真机低帧率复现后再定是否调整统计窗口时长或读数平滑；本批不改帧率统计链路。

---

## 四、勘误（对原体检报告 / SECTION-B 的两条修正）

1. **`anim.switch` 不是纯死配置**：它在 `src/weapon-model.js:79` 的通用动画遍历中被取 clip 名并注册进 `actions`（`:83` 还有一条 `'switch'` 的 `clampWhenFinished` 判断），只是注册后的 action 全仓没有任何播放调用。结论应表述为「注册但从不播放」，而非「零引用」。
2. **`spread.airDeg` 被读取但永不生效**：`src/ballistics.js:23` 确实读了 `s.airDeg`，只是 `airborne` 在两个调用点恒为 `false`，滞空惩罚项恒为 0。原 SECTION-B 把它归为纯未列项，实际是「读而不生效」。

---

## 五、死配置现状说明（避免文档与代码对不上）

- 2026-12-04 曾有一条清理提交 `81b9d32`（`chore(config): 清理七项写了但不生效的死配置`），把 `damage.limb`、`timing.switchMs`、`spread.airDeg`、`feedback.hitmarkerScale`、`audio.nearCrackM`、`anim.handgun`、`anim.switch` 从 config 与代码读取处移除。
- 按用户当日决定，该提交已从 `chore/low-prio` 分支历史撤除（本地对象仍残留，分支历史不含它）；**上述配置键目前在 `config/weapon.config.json` 中保持原样**。本清单把这几条记为 `deferred`（挂起不修）；是否接线或删除需日后单独立项，不在当前排期内。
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

## 七、已进 main 的改动（基线 `00d1cfd`）

| 提交 | 类型 | 内容 |
| --- | --- | --- |
| `6453ca6` | chore(serve) | 静态资源缓存头改为 `no-store, no-cache, must-revalidate`，避免改完代码读旧缓存 |
| `4b4d228` | fix(arms) | 手臂枢轴只套子树根骨骼、基于同帧世界矩阵回写，矩阵直写保留剪切（详见 `docs/arms-fix-notes.md`） |
| `5c30ad4` | fix(scene) | 世界环境光可调（`scene.ambient` / `?amb=` / 面板），默认 `amb=6`，可 `?amb=0` 还原暗档 |
| `d6970e8` | docs(todo) | 移除过期待办清单 `TODO.md`，进度改由看板与本文件承载 |
| `155fe14` | fix(hud) | 开镜隐藏准星与散布环，退镜随开镜进度恢复透明度 |
| `1711d8b` | fix(ads) | 失焦统一清空按住态并强制退镜，hold/toggle 均不残留 |
| `12cb1cd` | fix(hud) | 帧率统计改用真实墙钟间隔，修复低帧率下 fps 虚高 |
| `db58278` | test(smoke) | 纳入只读冒烟脚本，作为两条军规的执行入口 |
| `08ba680` | docs(evidence) | 归档 Step 1 合并的同机位截图与量化数值 |
| `ba672b4` | feat(targets) | 四个主靶改 0.70×0.70 方形靶板，底座几何参数化到 `range.base`（square/ring） |
| `00d1cfd` | feat(targets) | 25m 头靶改 0.372×0.372 方形，保面积 |
