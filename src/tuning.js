export const DEG = Math.PI / 180;

const clone = (o) => JSON.parse(JSON.stringify(o));

/** 把 weapon.json + pattern.json 合成运行期配置（纯数据，Node 里也能跑） */
export function hydrate(weaponJson, patternJson) {
  const cfg = clone(weaponJson);
  cfg.pattern = (patternJson.pattern || patternJson).map((p) => ({ x: p.x, y: p.y }));
  // rpm -> 两发之间的毫秒
  cfg.shotIntervalMs = 60000 / cfg.rpm;
  // 动画时长要跟参数表对齐：换弹 clip 按 reloadMs 拉伸
  cfg.animTimeScale = {
    reload: null, // 载入模型后按 clip 长度回填
    shoot: null,
  };
  return cfg;
}

/** 浏览器里从 config/ 拉两份 json */
export async function loadTuning(basePath = './config/') {
  const [w, p] = await Promise.all([
    fetch(basePath + 'weapon.config.json').then((r) => r.json()),
    fetch(basePath + 'recoil-pattern.json').then((r) => r.json()),
  ]);
  return hydrate(w, p);
}
