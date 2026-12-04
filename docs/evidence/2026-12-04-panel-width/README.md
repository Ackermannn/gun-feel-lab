# 面板宽度与布局修复（基线 `6306196`）

采集时间：2026-12-04｜headless Chrome（SwiftShader），1280×720 与 1920×1080 各一档。

## 问题

面板原宽 268px，滑杆行标签 / 滑杆 / 数值三段挤在一行，量程放宽后 `-1.200`、`-0.400` 这类极值数值会被挤出边界或截断。

## 改动（纯 CSS，不动数值与逻辑）

- `#panel`：固定 `width: 360px; min-width: 340px; box-sizing: border-box;`，`max-height: calc(100vh - 40px)`，`overflow-y: auto; overflow-x: hidden`；面板宽度由固定 `min-width` 兜住，折叠 / 展开分组不跳宽。
- 滑杆行三段：标签 `flex: 0 0 auto`，滑杆 `flex: 1 1 auto; min-width: 0`，数值 `flex: 0 0 auto; min-width: 64px`，右对齐并 `font-variant-numeric: tabular-nums`；默认值 / 来源徽标 / 复位按钮各自 `0 0 auto`，默认值列 `min-width: 0` 可收缩。
- 提示文字 `overflow-wrap: anywhere`，允许换行，不把面板撑宽。
- 数值框 `width: 100%; min-width: 64px; box-sizing: border-box`，极值（如 `-0.400`、`-1.200`）完整显示，不出现省略号或截断。

## 实测（CDP 读取）

| 分辨率 | 面板 clientWidth | scrollWidth | 横向溢出 | 纵向溢出 |
| --- | --- | --- | --- | --- |
| 1280×720 | 343（360 扣 17px 纵向滚动条） | 343 | 0 | 2822（允许纵向滚动） |
| 1920×1080 | 343 | 343 | 0 | 2462（允许纵向滚动） |

两档均无横向滚动条，面板不超出视口；右侧数值完整。

## sim 六项（纯 UI，应与改动前持平）

241ms ／ σ 0.075° ／ 10m 胸靶 3 发·257ms ／ 25m 头靶 2 发·171ms ／ 横漂 7.0% ／ 30 发爬升 0.70°·0.39° —— 与改动前一致（σ 在 0.074 / 0.075 抖动范围内）。

## 截图

- `panel-width-720.png`：1280×720，面板展开至腰射位置 / 腰射旋转 / 瞄准模型位置各组。
- `panel-width-1080.png`：1920×1080 同状态。
