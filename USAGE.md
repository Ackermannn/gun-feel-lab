# 快速上手（usage）

## 启动

```bash
node serve.js          # http://127.0.0.1:8080/，必须走 http
```

模型缺失时先 `bash tools/fetch-model.sh` 拉到 `assets/weapon.glb`。

## 按键

| 键 | 作用 |
| --- | --- |
| 左键 | 射击（全自动） |
| 右键 | 开镜 |
| WASD / Shift | 移动 / 冲刺 |
| R | 换弹 |
| P | 开合摆位面板；`?panel=1` 开场即展开 |
| F2 | 导出运行期指标 `metrics.json` |

## 摆位面板

- 注册表驱动：`src/panel.js` 的 `GROUPS` 数组，每项 `{ label, key, path, min, max, step, deg, def }`；加参数只需加一项。
- 滑杆与数字框双向同步；每行显示当前值/默认值，↺ 回默认；改动实时生效，不刷新页面。
- 导出：复制 URL 参数 / 复制 JSON 片段 / 落地 `panel-export.json`；最近一次导出在 `window.__lastPanelExport = { url, json }`。

## URL 参数 → config 字段映射

| URL | config 字段 | 单位 |
| --- | --- | --- |
| `?k=` | `viewmodel.modelScaleK` | 系数 |
| `?vmfov=` | `viewmodel.vmFov` | 度 |
| `?hipx/hipy/hipz=` | `viewmodel.hipPos[0..2]` | 米 |
| `?hipP/hipYaw/hipR=` | `viewmodel.hipRot[0..2]` | 度（内部存弧度） |
| `?adsx/adsy/adsz=` | `viewmodel.adsPos[0..2]` | 米 |
| `?ax/ay/az=` | `viewmodel.armsOffset[0..2]` | 米 |
| `?as=` | `viewmodel.armsScale` | 系数 |
| `?ap/ayaw/ar=` | `viewmodel.armsRot[0..2]` | 度（内部存弧度） |
| `?arms=1` | `viewmodel.showArms` | 开关 |
| `?thp=` | `range.down.hp` | 血量 |
| `?tfall=` | `range.down.fallMs` | 毫秒 |
| `?tdown=` | `range.down.downMs` | 毫秒 |
| `?tstand=` | `range.down.standUpMs` | 毫秒 |
| `?tangle=` | `range.down.fallAngleDeg` | 度 |

## 靶子击倒配置（`range.down`）

| 字段 | 默认 | 含义 |
| --- | --- | --- |
| `hp` | 100 | 单靶致死血量；body 34 / head 60 / limb 25，胸靶 3 发倒 |
| `fallMs` | 350 | 翻倒过渡时长 |
| `downMs` | 4000 | 倒地保持时长，到时自动起身 |
| `standUpMs` | 600 | 起身过渡时长 |
| `fallAngleDeg` | 90 | 向后翻倒角度 |

倒地/翻倒/起身过程中该靶不参与命中判定，`hits/headshots` 不再累加，`shots` 照常；横移靶起身后续移、相位不跳变。
