# 需求待办清单（唯一）

> 状态：待做 / 进行中 / 已完成。完成条目不删除，沉淀到「已完成」形成历史。

## 分工

- 指挥台：统筹、合并队列、最终交付
- 瞄镜师：面板 / ADS / 预览开关（`panel.js` + `main.js` viewmodel 应用段）
- 靶匠：靶子击倒与自动起身（`targets.js`）
- 握把师：手臂骨架摆正（`weapon-model.js`）
- 哨兵：只读冒烟，不改代码
- 收尾班：worktree 与 cdp profile 清理
- 账房（已结业）：持久化修复线，已完成退场
- 状态：手臂显示问题已解决，待贴合度微调（用户真机截图确认）

## 未完成

### 1. 靶子击倒 + 自动起身 — 状态：已合并（82cfb5f），待冒烟复跑确认；负责人：靶匠；关联 commit：7c14c8b、fc387d1
- [x] 致死翻倒、倒地期 AABB 关闭、约 4s 起身、横移靶相位不跳、参数进面板 —— 实现完成并在 worktree 真机自检五项通过（3 发致死 down/-90°、倒地窗口 shots 3→12 而 hits 持平、起身 hp=100 可再击倒、t20 相位连续、0 异常/worldCalls 23/fps 120）
- [ ] 合并后整体复跑仍需一遍（本轮冒烟被取消，未验证合并快照）

### 2. 手臂摆正（握持观感） — 状态：已收敛结束（合入 9b235eb）；该线不再调参；关联 commit：4a5fcbb、a34f19b、1d2b9ee、92c3d0d
- [x] 显示与不糊屏已完成（用户截图确认）
- [x] 姿态应用抽成 `src/arms-pose.js`，显隐与面板枢轴走局部变换叠加；中性枢轴不回写骨骼（避免 decompose 丢剪切撑大手臂）
- [x] 刚性掌心钉扎实测被否：该低模骨架无 IK，分侧钉到握把/护木锚点会把上臂-前臂拉成直棍，观感低于 clip 原生姿态；强手/外张问题源自 clip 本身，靠刚性平移修不掉
- [x] 收敛处置：保留 `arms-pose` 基础设施与面板枢轴参数，校正退回不做激进刚性位移的版本（中性即纯 clip），线到此结束，不再开浏览器截图为调参服务
- [ ] 待人工用面板 `ax / ay / az / as / ap / ayaw / ar` 微调（对应 `viewmodel.armsOffset` / `armsScale` / `armsRot`），调到满意再拍板手臂默认开/关（现仍 false）；参考截图 `metrics/arms-shots/`（neutral2-hip / neutral2-ads）

### 3. 冒烟复测 — 状态：本轮已取消，待复跑；负责人：哨兵
- [ ] 冒烟待复跑：八条基础清单（面板全项、ADS 位移、预览构图、持久化、指针锁、靶子击倒起身、移动方向）— 待用户重新开跑
- [ ] 测试浏览器一律**无头**起，不弹可见窗口：`msedge.exe --headless=new --remote-debugging-port=9223 --user-data-dir=C:\Users\Administrator\projects\.cdp-profile --disable-gpu --window-size=1280,720`；`--headless=new` 不稳则退最小化/离屏窗口，但必须跑完即关；中途掉线重启同样无头
- [ ] 每轮收尾固定动作：取到结论并写入报告后，立刻按命令行 `--user-data-dir` 精确匹配杀掉该端口 msedge 进程树（别误杀其它 msedge），再确认 9223/9224/9225 不再监听；杀不掉（占用/句柄）说明原因并重试一次
- [ ] 不许残留：跑完 `Get-Process msedge` 里不得留下本 profile 的进程；结论里带「已关闭浏览器 + 端口已释放」
- [ ] 8080 的 `node serve.js` **不许关**（用户还要连着用），只关测试浏览器
- [ ] 本轮取消记录：哨兵这轮（S 冲刺预览 / P 参数回归 / R 八条）未跑完即按用户要求终止；9223 已释放、`.cdp-profile` 无 msedge 残留，结论未出，不补跑
- [ ] 不再临时起新的冒烟任务，也不为验证去开浏览器；写线继续推进

### 4. 三线收尾清理 — 状态：已完成（冒烟本轮取消，见第 3 条）；负责人：收尾班
- [x] 已由用户完成：删仓库内 `.cdp-profile`（578.9MB）与 `.cdp-profile-a`（空）、`.cdp-profile-b`（1047MB）；`gun-feel-lab-a` 已移出 worktree 注册表
- [x] 已由指挥台完成：占用 `gun-feel-lab-a` 的是从该目录起的 `node serve.js 8090`（PID 101044），杀进程后目录删除成功（8090 端口随即无监听）
- [x] 三线合并（A `0622a84` → B `82cfb5f` → C `9b235eb`）后 `git worktree remove --force` 删 `gun-feel-lab-b`、`gun-feel-lab-c`，再 `git worktree prune`
- [x] 删前先把 worktree 里的探针与截图拷回主仓：`tools/arms-cdp.mjs`、`tools/arms-clip-probe.mjs`、`metrics/arms-shots`、`metrics/arms-ref`、`metrics/arms`、`metrics/shots`、`metrics/cdp-report-b.json`
- [x] 阻塞点：目录被 8081/8082 的 `node serve.js`（PID 96032 / 82116）占用报 Permission denied；杀进程后删除成功
- [x] 按 `--user-data-dir` 精确匹配杀 msedge（11 个进程）后删 `.cdp-profile`（1075.6MB）与 `.cdp-profile-c`（1064.2MB）
- [x] 已合并的 `feat/panel-params`、`feat/targets-down`、`feat/arms-pose` 用 `branch -d` 删除，只留 `main`
- [x] 核对：projects 下只剩 `gun-feel-lab`（32.4MB）、`git worktree list` 只剩主仓、本 profile 的 msedge 残留 0、8080 仍在监听
- [x] 回收量：`gun-feel-lab-b` 4.2 + `gun-feel-lab-c` 13.8 + `.cdp-profile` 1075.6 + `.cdp-profile-c` 1064.2 ≈ **2157.8MB**（用户侧另删 578.9 + 1047 = 1625.9MB）
- [x] 保留不动：主仓、`metrics/` 产物、`tools/` 脚本、`TODO.md`、`README`/`USAGE`、`D:\projects\gun-feel-lab` 只读备份

### 5. README / USAGE 文档再同步 — 状态：待做（收尾项）；负责人：账房（已结业，谁空谁做）；前置条件：三线已全部合并回 main（`9b235eb`），冒烟复跑不阻断文档
- [ ] 背景：老那份文档（README 231 行，f476c1e）交付后功能又推进了多批，现已落后，需再补一轮
- [ ] 只改文档不改代码，按现有章节风格续写，不写成流水账
- [ ] 补 P 面板三个预览开关：开镜预览 / 腰射预览 / 冲刺预览（互斥、仅影响姿态、不改速度与散布），以及 `sprintpreview` / `adspreview` / `hippreview` URL 参数
- [ ] 补新增面板项并标注对应 config 键：相机视场 `camera.adsFov` / `camera.hipFov`、开镜过渡 `timing.adsMs`、`viewmodel.adsStabilityK`、`viewmodel.swayPosGain` / `swayRotGain` / `maxSwayPos` / `maxSwayRotDeg`、`viewmodel.bobAmp` / `bobFreq`、`viewmodel.kickBack` / `kickRotDeg`、`viewmodel.sprintRot` 三轴、`viewmodel.gunLength`
- [ ] 补靶子击倒/起身最终口径：四态机（up / falling / down / standing）、倒地不可命中、`range.down` 的 downMs 4000 / standUpMs 600 / fallAngleDeg 90、横移靶相位连续
- [ ] 补快捷键表 P（面板）与指针锁行为：开面板释放锁并挂起移动/开火/视角，Esc 退出后点画面重新抢锁
- [ ] 补一句「面板参数存 localStorage，key `gunfeel.panel.v1`，URL 参数优先」
- [ ] 补已知局限：手臂贴合度仍在精修、独立 CDP profile 隔离未验证、从未 push
- [ ] 写完提一条 docs 提交并同步本清单状态

## 已完成

- [x] 移动真实生效（WASD/冲刺、速度回灌散布、准心环与枪身 bob） — 关联：04488c7
- [x] CDP 真机验收与摆位 A/B 截图工具 — 关联：1ebea19
- [x] README / USAGE 文档同步 — 关联：f476c1e、e9c576b
- [x] 收集手臂骨骼并随模型返回，供骨架之上叠加枢轴微调 — 关联：4a5fcbb
- [x] 注册表驱动实时摆位面板（滑杆/数值双向同步、回默认、URL 与 JSON 导出） — 关联：3190878
- [x] 靶子累计伤害击倒、倒地不可命中与自动起身、横移相位保持 — 关联：7c14c8b
- [x] idle 动作播放、面板实时回填、靶命中累计与自动化接口 — 关联：9f930ed
- [x] 补齐开关控件与开镜旋转，URL 参数优先并置灰锁定 — 关联：c1850e3
- [x] 面板参数 localStorage 持久化、来源标记与二次确认恢复默认 — 关联：44b47ec
- [x] 右键瞄准 hold/toggle 触发模式，失焦与锁丢失强制退镜 — 关联：b95539f
- [x] 套用存档时拍平 GROUPS 描述符，修复 savedGet 路径不可迭代的 boot 中断 — 关联：194abb9
- [x] 水平移动方向跟随相机 yaw，前/右向量解算、斜向归一化 — 关联：2b73335
- [x] `aimAt` 改用靶心世界坐标，修复自动瞄准时朝向算错 — 关联：1fac52f
- [x] 修正 `allDescriptors()` 误用 `flat` 未拍平分组导致持久化写不进，补齐手臂参数默认值与路径兜底 — 关联：f8aa75b
- [x] `showArms` 显隐随面板/存档实时重放，补 `armsMeshCount/armsVisible` 与 `debugArms` — 关联：a34f19b
- [x] 瞄准触发下拉标注按住/切换行为，新增只读 ADS 状态灯 — 关联：b93ff4b
- [x] 存档版本信封与类型兜底，修正角度二次换算，快照统一面板单位并打恢复日志 — 关联：3c72f98
- [x] 打开面板释放指针锁并挂起移动/开火/视角，关闭后点画面重新抢锁，补提示条 — 关联：2e3b9fd
- [x] 开镜参数补全：adsx/adsy 叠加偏移与 adsAdj 重算；开镜/腰射预览互斥开关；相机视场、晃动呼吸、后坐位移、冲刺姿态、枪身长度分组进面板并实时生效/快照持久化/URL 覆盖 — 关联：0d52280、a1eadbb、03a5ada
- [x] 冲刺预览开关：与开镜/腰射预览三向互斥，仅强制冲刺姿态与跑步动画混合，不改速度/散布/bob/后坐；支持 `sprintpreview`/`sprintPreview` URL 覆盖与快照持久化 — 关联：85e938c
