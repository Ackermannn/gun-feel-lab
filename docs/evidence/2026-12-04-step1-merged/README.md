# Step 1 合并证据（main `12cb1cd`）

抓取时间：2026-12-04 19:1x｜版本：`12cb1cd27298ff650866216d09ac8eef961d800c`

## 同机位截图

- `hip.png`：腰射稳态，1280×720，出生原位 `pos(0,0)`
- `ads.png`：开镜稳态 `adsProgress=1`、`state=ads`
- `ads-center-zoom.png`：开镜图屏幕中心放大复核

目检：5 靶（t5/t10/t15/t20/t25）全在位、非黑屏、无破面；开镜图中心只有武器机械瞄具，**准星点与散布环不可见**（计算 opacity 均为 0，红点为靶纸靶心）。

## 量化数值

- `#crosshair` 与 `#spread-ring` 内联/计算 `opacity` 均为 `0`
- `ammo 30`、`speed01 0`、`audio running`、`worldCalls/drawCalls 23/23`
- 采集机为 headless SwiftShader 软渲染 + load ≈ 8.8，截图内 fps 读数（1）**不代表实机手感**

## sim 六项（同版本）

241ms ／ σ 0.075° ／ 10m 胸靶 3 发 257ms ／ 25m 头靶 2 发 171ms ／ 横漂 7.0% ／ 30 发爬升 0.70°·0.39°

## 中优线截图补齐

`hud-hold-verify-arms.png` 与复核报告引用的 `/tmp/verify-shots/after-arms.png` **md5 一致**（`ba9d224c729b4a5905dec1b114d31c77`），现随仓库可追溯。

> `metrics/shots/` 已被 `.gitignore` 整目录忽略，正式证据一律走 `docs/evidence/`。
