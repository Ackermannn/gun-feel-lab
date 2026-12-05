# HANDOFF — 照门缺口居中攻坚（2026-12-06）

> 本单已停机，另派人手在 `/tmp` 副本上跑网格扫描。本目录是交接现场，**未提交**。
> 以下数值与脚本均为本会话实测/所写；冻结参数未改动，未 push，未改 git 历史。

## 1. 现在到哪一步

- 主路径已改为：**URL 参数网格 3×3 扫描 + 拼图人眼挑格**。3D 几何启发式取点、纯图像法检测均降为事后核验。
- 本会话只完成了**参考图（ref）3 张**与人工标定用整帧/裁图；**9 格粗扫拼图未产出**，步长 Δ 尚未定稿。
- 基线 `adsPos=[-0.058,-0.02,0]`，ADS 完成态实测 `adsProgress=1.000`、`rootZ=-0.6842`（稳定），`eyeRelief=0.06 / vmFov=49 / modelScaleK=1.72`。
- 已确认仓库内 `tools/smoke.mjs` 的 +146 行改动**不是本单写的**（FPS 采样 `FPS_CFG` + 运行时参数断言 `RUNTIME_FIELDS`），原样留着、未 add、未 checkout，由上游另行处理。

## 2. 入口与当量换算（制作人给定，直接采用）

- `?adsx=&adsy=` 是 `adsPos` 的**绝对值覆盖**，实现见 `src/main.js:51-52`；默认 `[-0.058,-0.02,0]`。URL 只覆盖 x/y，**不改默认配置**。
- `adsRot / eyeRelief / adsFov / hipPos / ambient` 一律不动；要靠调参进 3px 须先报「需要用户决定」。
- 几何当量（`eyeRelief=0.06m`、`vmFov=49`、900p 半高 `0.06*tan(24.5°)=0.0273m`）：
  - **1px ≈ 0.0273*2/900 ≈ 6.1e-5 单位**；
  - **±3px ≈ ±1.8e-4**，比面板步长 `0.002` 小约 10 倍，400×400 裁图上肉眼几乎分不出。
  - **结论：网格步长按「当前实测残留偏差」定，不要用 3px 硬折算**；3px 等量折算仅作 sanity check。

## 3. 已有产物（本目录，保留给新同事）

- `calib/ads-full-1440x900.png` — 1440×900 整帧（`?amb=12&showArms=0`，ADS 完成态）。
- `calib/ads-sight-crop.png` — 中心 400×300 裁图（origin=整帧(520,300)），每 50px 红网格 + **整帧坐标**刻度，绿十字=中心(720,450)，放大 2× 便于读数。
- `calib/calib.json` — 整帧/裁框坐标、URL、adsProgress、rootZ、takenAt。
- `grid/ref/ref-x0.png` / `ref-x01.png` / `ref-y01.png` + `manifest.json` — 参考图：`adsx=-0.058`、`adsx=-0.048`（+0.01）、`adsy=-0.01`（+0.01）。
- `wip-geometry-anchor.patch` — 停用的「小件聚簇 + 深度解耦」WIP 补丁留档，**不提交**。
- `scripts/ads-grid.mjs` — 出图脚本（见下）。

## 4. 出图脚本 `scripts/ads-grid.mjs`

### 用法
```bash
# 前置：静态服务 8103 在跑；无头浏览器 CDP 9240 在线（swiftshader）
node scripts/ads-grid.mjs ref    # 参考图（当前已跑通，3 张）
node scripts/ads-grid.mjs grid   # 3×3 粗扫（步长经环境变量覆盖，见下）
GRID_DX=0.002 GRID_DY=0.002 node scripts/ads-grid.mjs grid
```
- 产出到 `docs/evidence/2026-12-06-notch-center/grid/<phase>/<tag>.png` + `manifest.json`。
- 每格：URL `?v=…&amb=12&showArms=0&adsx=..&adsy=..`，隐藏开场层 → `aimAt("t10")` → `aim(true)` → 轮询 `adsProgress>0.999`（60×30ms 兜底）→ 静止 ≥700ms → 截整帧。
- 视口强制 `Emulation.setDeviceMetricsOverride` 1440×900（**漏掉这步截图会是 1440×813**，已修）。

### 已知坑 / 报错
- 纯 sleep 估时不可靠（swiftshader 约 1fps）；必须轮询 `__lab.metrics().adsProgress` 与 `__vm.root.position.z` 稳定性。
- 实测块匹配（整数 px，最小 SAD）在瞄具紧带内解析不出亚像素位移，背景噪点（meanSAD≈15~30）压过信号；不要依赖脚本自动量 px/单位，当量以第 2 节几何值为准。
- 脚本相对路径 `ROOT` 按「位于 `tools/`」解析；现挪到 `scripts/`，复跑前把 `ROOT` 上溯层级改对（`path.resolve(dirname(fileURLToPath(import.meta.url)), '..')` → 视新位置补 `..`）。
- 坐标系：整帧中心 **(720,450)**；裁图刻度是整帧坐标，不是局部坐标。

## 5. CDP 截图姿势（沿用仓库先例 `tools/cdp-shots.mjs`）

- 无头浏览器：`--headless=new --no-sandbox --enable-unsafe-swiftshader --use-gl=angle --use-angle=swiftshader --remote-debugging-port=9240 --user-data-dir=<profile> --window-size=1440,900`。
- 连 `http://127.0.0.1:9240/json/list` 取 page 的 `webSocketDebuggerUrl`；`Runtime.evaluate` 跑页内表达式，`Page.captureScreenshot` 出 PNG（base64）。
- 本单收口前已删除我的 `.probe-profile/`；新跑任务请另建 profile，收口删除/改名，不能未跟踪留仓。

## 6. 卡在哪 / 下一步建议

1. **步长 Δ 未定**：参考图 +0.01 adsPos 的位移在整数像素块匹配下不可分辨；建议直接按当前瞄具残留偏差（人眼在 `calib/ads-sight-crop.png` 上读缺口耳朵内缘中点相对绿十字的 dx/dy）反推 Δx/Δy，让 3×3 中有一格能压到接近 0。
2. **缺口中心唯一定义**：左右两立柱（耳朵）屏幕投影中点；禁用单个极值顶点。图像法若暗块轮廓不成立，直接判「图像法不可用」，不许调阈值/ROI 硬凑。
3. 定案复测：最终参数经制作人点头才写 `config/weapon.config.json`；此前只走 URL。判据：≤3px 通过；3–9px 修一轮后记录收尾；≥9px 红线必修。三档（1440×900 判定 + 1280×720 / 1920×1080 参考）都要 dx/dy/欧氏三列。

## 7. 仓库边界（纪律）

- 不许碰：`index.html`、`src/main.js`、`src/feedback.js`、`tools/smoke.mjs`（视觉线/第三方并行）。
- 提交必须显式路径 `git add <文件>`，**禁止** `git add -A` / `git add .`；作者 `yunbao1 <yunbao1@users.noreply.github.com>`；不 push。
- 注：`tools/baseline-shots.mjs` 与 `metrics/baseline-shots/` 是**另一条正在跑的线**（node 进程 `--port 8092 --cdp 9351`，配套独立 chromium），本会话未改、未挪，保持原样。
- 早期作废旧数（900p dx+22.68 / dy+976.28 / dist 976.54，后带口径取点选错部件）需在报告保留并另开新节，不得删除。
