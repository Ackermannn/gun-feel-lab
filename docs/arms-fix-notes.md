# 手臂枢轴回写修复说明（arms-fix）

## 一、问题现象

- `viewmodel.showArms = true` 时，手臂蒙皮网格的 `visible` 标志为真，但画面里看不到完整手臂；
- 面板枢轴（`armsOffset` 位移 / `armsRot` 旋转 / `armsScale` 缩放）一旦给非零值，几帧内手臂飞出视锥或蒙皮退化，只剩残片；
- 枢轴全归零、完全不动面板时手臂才正常。

## 二、根因

### 根因 1：骨架回写基于过期世界矩阵、逐骨级联套枢轴、decompose 丢剪切（`src/arms-pose.js`，主因）

原 `applyArmsPose` 在 `mixer.update` 之后，对 `vm.armBones` 里的**每一根**骨骼执行：

```
_local = parent.matrixWorld⁻¹ · P · b.matrixWorld
b.matrix = _local; _local.decompose → b.position / quaternion / scale
```

三处叠加导致级联漂移：

1. **世界矩阵过期**：`mixer.update` 刚改写骨骼局部 TRS，但 `matrixWorld` 还是上一帧遗留值；直接拿旧世界矩阵反推局部矩阵，误差逐帧累积。
2. **枢轴逐骨倍增**：父骨骼被套一次枢轴，子骨骼又基于“已含父级枢轴”的世界矩阵再套同一枢轴，整条手臂链被重复叠加。
3. **decompose 丢剪切**：把 4×4 局部基矩阵拆回 position/quaternion/scale 再重组，会丢掉其中的剪切分量，低模手臂被撑变形。

枢轴为单位阵时函数提前 `return`，不回写骨架，所以“完全不动面板”才正常——这是 `showArms=true 却没手臂`的真因，与显隐逻辑、缓存、URL 参数无关（这些已在对照实验中排除）。

### 根因 2：存档角度换算方向（经实测核验，当前代码链已正确，未改动）

任务书曾怀疑恢复 localStorage 存档时度→弧度方向写反。实测本仓库链路：

- 面板 `writeVal`：角度输入（度）→ `v / DEG` 写入 cfg（弧度）；`readVal`：cfg 弧度 → `v * DEG` 回显（度）；快照 `data` 内角度存**度**（见 `src/panel.js`）。
- `src/main.js` 引入的 `DEG` 来自 `src/tuning.js`，定义为 `Math.PI / 180`（弧度/度）；URL 参数 `ap/ayaw/ar` 也是 `* Math.PI/180`，口径一致。
- 实测 round-trip：面板把“手臂俯仰 7.5°”写入后 cfg = 0.1309 rad，localStorage 存 7.5（度）；恢复存档后 `armsRot = [-0.02618, -0.08727, -0.05236]` rad，正好对应 -1.5° / -5° / -3°，无 -86° 越界值。

结论：恢复路径 `sv * DEG`（度 × π/180 → 弧度）在本仓库是正确方向；若改成 `sv / DEG` 反而会变成度 × 180/π，产生 -86 rad 量级直接炸开。因此 `src/main.js` 未做改动。

## 三、修法（`src/arms-pose.js`）

1. **枢轴只作用在手臂子树的根骨骼**：父节点不在 `armBones` 集合内的骨骼（实测为 `PalmIKR / PalmR / ShoulderR / PalmIKL / ShoulderL`）才套整体枢轴，子骨骼随父级世界矩阵自然跟随，消除逐骨级联倍增。
2. **回写前先刷新世界矩阵**：先把 mixer 刚写入的局部 TRS 通过 `vm.root.updateWorldMatrix(true, true)` 推到世界矩阵，保证后续计算基于同一帧的正确世界矩阵。
3. **直接保留完整 4×4 矩阵，不做 decompose**：新局部矩阵 `parentInv · P · W` 直接写入 `b.matrix`，避免 decompose 丢剪切；`matrixAutoUpdate = false`，防止渲染前的 `updateMatrixWorld` 用 TRS 把写好的矩阵冲掉。
4. **防止姿态冻结**：枢轴归零（单位阵）的中性路径里，把上一轮被锁住矩阵的骨骼复位 `matrixAutoUpdate = true` 并 `updateMatrix()`，让 mixer 的 TRS 重新驱动；中性路径“不动骨架”的原有意保留。
5. 每帧进入非中性分支时，先从 mixer 权威 TRS（position/quaternion/scale）重组根骨骼局部基矩阵，再做后续计算。

## 四、修复前后量化对比

环境说明：云端 SwiftShader 软件渲染，帧率仅 20–24fps 量级（真机 60fps 需另行复核）；`dtWall` 有 0.25s 上限，属已知非缺陷。

| 指标 | 修复前（基线） | 修复后（实测） |
| --- | --- | --- |
| 带枢轴存档腰射手臂 | 仅残片 / 不可见（`before-probe.png`） | 可见，`armsVisible=true`，2 个蒙皮网格 |
| 世界进程 draw calls | 23（中性姿态） | 23（腰射/开镜/冲刺同量级） |
| 热身后帧率 | 20–24fps（软件渲染） | 20fps（同上，软件渲染环境） |
| 开镜照门对齐 | 基线偏差 1.59% 视高 | 实测 aim 投影 (0.50, 0.50)，横向 0.00% / 纵向 0.00% 视高，未退化 |
| 存档角度回显 | — | 俯仰 -1.5 / 偏航 -5 / 横滚 -3（度），无越界值 |

### sim.mjs 六项（逻辑层，与基线对照）

| 项目 | 基线 | 本次实测 | 判定 |
| --- | --- | --- | --- |
| 开镜耗时 | 241 ms | 241 ms | 一致 |
| 首发 σ | 0.074–0.075° | 0.076° | 达标（目标 <0.15°，随机种子噪声范围内） |
| 10m 胸靶 | 3 发 / 257 ms | 3 发 / 257 ms | 一致 |
| 25m 头靶 | 2 发 / 171 ms | 2 发 / 171 ms | 一致 |
| 30 发准心偏移 | 0.7° 竖直 / 0.39° 横向 | 0.7° 竖直 / 0.39° 横向 | 一致 |
| 前 10 发横漂占比 | 7.0% | 7.0% | 一致 |

## 五、验收截图清单（`metrics/shots/`，`after-` 前缀）

| 场景 | 路径 | 关键实测 |
| --- | --- | --- |
| 复现用例 · 带枢轴存档腰射 | `metrics/shots/after-repro-hip.png` | `armsVisible=true`，worldCalls=23 |
| 显示手臂 · 开镜 | `metrics/shots/after-ads.png` | `armsVisible=true`，aim 0.50,0.50（0.00% 视高偏移） |
| 关闭手臂 · 腰射 | `metrics/shots/after-arms-off.png` | `armsVisible=false`，画面干净 |
| 冲刺（显示手臂） | `metrics/shots/after-sprint.png` | `armsVisible=true` |
| 面板微调 · 偏移 X +0.02 | `metrics/shots/after-tweak-offset-x.png` | `armsVisible=true`，手臂位置随动 |
| 面板微调 · 俯仰 +5° | `metrics/shots/after-tweak-rot-pitch.png` | `armsVisible=true`，手臂姿态随动 |
| 中性路径 · 枢轴归零 | `metrics/shots/after-neutral.png` | 根骨骼 `matrixAutoUpdate` 复位为 true，姿态未冻结 |
| 修复前对照 | `metrics/shots/before-probe.png` | 存档下只剩变形残片 |

## 六、已知项（按用户要求本次不动）

- 手臂低模本身的观感问题：前臂无贴图、低模块面感、比例观感粗糙——按用户明确要求**不在本次范围**，仅登记为已知项；未改动任何美术资源（`assets/` 下的 glb、贴图、材质、着色器）与默认摆位/缩放参数。
- HUD fps 在冷启动前 0.5s 窗口可能显示 0，属帧率统计窗口的采样口径问题，与本次修复无关。

## 七、改动文件

- `src/arms-pose.js`：枢轴回写机制重写（根骨骼整体枢轴、先刷新世界矩阵、矩阵直写保留剪切、归零复位 auto）。
- `src/main.js`：无改动（存档角度恢复链路经实测核验本就正确）。
