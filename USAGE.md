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

打开面板会释放指针锁、挂起移动/开火/瞄准/视角并强制退镜；Esc 或关闭按钮收起面板后，需再点一次画面重新抢锁。

## 摆位面板

- 注册表驱动：`src/panel.js` 的 `GROUPS` 数组，每项 `{ label, key, path, min, max, step, deg, def, type, options }`；数值项默认滑杆+数字框，`type:'check'` 为开关，`type:'select'` 为下拉；加参数只需加一项。
- 滑杆与数字框双向同步；每个控件旁显示当前值/默认值与来源标记（`URL` / `已保存` / `默认`），↺ 回默认；改动实时生效，不刷新页面。
- 优先级：**URL 查询参数 > localStorage 存档 > config 默认值**；URL 显式带过的参数，面板控件置灰，只如实反映生效值。
- 姿态预览：开镜 / 腰射 / 冲刺三个开关互斥，只改 viewmodel 构图与姿态呈现，不改移动速度、开火散布、bob 幅度与后坐；同时带多个时优先级 开镜 > 冲刺 > 腰射。
- 手臂：`?showArms=1`（别名 `?arms=1`）显示蒙皮网格（默认关）；姿态走 clip 原生，只叠加 `armsOffset / armsScale / armsRot` 微调。骨架未做 IK，刚性掌心钉扎已实测否决（会把上臂-前臂拉直），贴合度仍在精修，不要当作已贴合握把。
- 持久化：全部面板参数（含开关、瞄准模式）存 localStorage，key `gunfeel.panel.v1`；改动节流约 200ms 写入，刷新在首帧渲染前读回。localStorage 换账号/浏览器/机器会失效；满意后用「导出 JSON」写回 `config/weapon.config.json` 作为共享默认。
- 「恢复默认」需二次确认（点一次变「再点一次确认」，3 秒内不点自动取消）；确认后清存档回 config 默认，URL 仍压过存档。
- 导出：复制 URL 参数 / 复制 JSON 片段 / 落地 `panel-export.json`（浏览器下载目录）；最近一次导出在 `window.__lastPanelExport = { url, json }`。

## URL 参数 → config 字段映射

| URL | config 字段 | 单位 |
| --- | --- | --- |
| `?k=` | `viewmodel.modelScaleK` | 系数 |
| `?vmfov=` | `viewmodel.vmFov` | 度 |
| `?hipx/hipy/hipz=` | `viewmodel.hipPos[0..2]` | 米 |
| `?hipP/hipYaw/hipR=` | `viewmodel.hipRot[0..2]` | 度（内部存弧度） |
| `?adsx/adsy/adsz=` | `viewmodel.adsPos[0..2]` | 米 |
| `?adsP/adsYaw/adsR=` | `viewmodel.adsRot[0..2]` | 度（内部存弧度） |
| `?ax/ay/az=` | `viewmodel.armsOffset[0..2]` | 米 |
| `?as=` | `viewmodel.armsScale` | 系数 |
| `?ap/ayaw/ar=` | `viewmodel.armsRot[0..2]` | 度（内部存弧度） |
| `?showArms=1`（别名 `?arms=1`） | `viewmodel.showArms` | 开关（默认关） |
| `?dbg=1` / `#dbg` | `viewmodel.showDbg` | 开关 |
| `?adsmode=hold|toggle` | `adsMode` | 下拉（默认 hold） |
| `?adsPreview=1` | `adsPreview` | 开关（开镜预览，与另两个预览互斥） |
| `?hipPreview=1` | `hipPreview` | 开关（腰射预览） |
| `?sprintpreview=1` | `sprintPreview` | 开关（冲刺预览；`sprintPreview` 驼峰同义） |
| `?hipFov=` | `camera.hipFov` | 度（默认 90） |
| `?adsFov=` | `camera.adsFov` | 度（默认 82） |
| `?adsMs=` | `timing.adsMs` | 毫秒（默认 240） |
| `?swayPosGain=` | `viewmodel.swayPosGain` | 增益（默认 90） |
| `?swayRotGain=` | `viewmodel.swayRotGain` | 增益（默认 14） |
| `?maxSwayPos=` | `viewmodel.maxSwayPos` | 米（默认 0.02） |
| `?maxSwayRotDeg=` | `viewmodel.maxSwayRotDeg` | 度（默认 1.2） |
| `?bobAmp=` | `viewmodel.bobAmp` | 米（默认 0.012） |
| `?bobFreq=` | `viewmodel.bobFreq` | Hz（默认 1.7） |
| `?adsStabilityK=` | `viewmodel.adsStabilityK` | 系数（默认 1） |
| `?kickBack=` | `viewmodel.kickBack` | 米（默认 0.035） |
| `?kickRotDeg=` | `viewmodel.kickRotDeg` | 度（默认 2.4） |
| `?sprintP/sprintYaw/sprintR=` | `viewmodel.sprintRot[0..2]` | 度（内部存弧度；默认 12.6 / -31.5 / 5.7） |
| `?gunlen=` / `?gunLength=` | `viewmodel.gunLength` | 米（默认 0.75） |
| `?thp=` | `range.down.hp` | 血量（默认 100） |
| `?tfall=` | `range.down.fallMs` | 毫秒（默认 350） |
| `?tdown=` | `range.down.downMs` | 毫秒（默认 4000） |
| `?tstand=` | `range.down.standUpMs` | 毫秒（默认 600） |
| `?tangle=` | `range.down.fallAngleDeg` | 度（默认 90） |

## 靶子击倒配置（`range.down`）

| 字段 | 默认 | 含义 |
| --- | --- | --- |
| `hp` | 100 | 单靶致死血量；body 34 / head 60 / limb 25，胸靶 3 发倒 |
| `fallMs` | 350 | 翻倒过渡时长 |
| `downMs` | 4000 | 倒地保持时长，到时自动起身 |
| `standUpMs` | 600 | 起身过渡时长 |
| `fallAngleDeg` | 90 | 向后翻倒角度 |

四态流转：`up`（可命中）→ `falling`（翻倒中）→ `down`（躺平）→ `standing`（起身中）→ `up`；除 `up` 外三态不参与命中判定，`hits/headshots` 不再累加，`shots` 照常；横移靶 `t20` 起身后续移、相位由连续时钟驱动不跳变。
