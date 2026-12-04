/**
 * 武器状态机（纯逻辑，不依赖 three / DOM）
 * 状态：idle | ads | sprint | reload
 * 事件：shoot / reloadStart / reloadEnd / sprintStart / adsDone
 */
export class Weapon {
  constructor(cfg) {
    this.cfg = cfg;
    this.reset();
  }

  reset() {
    this.state = 'idle';
    this.ammo = this.cfg.mag;
    this.adsProgress = 0;      // 0=腰射 1=完全开镜
    this.shotTimer = 0;        // 距离下一发的冷却
    this.reloadTimer = 0;
    this.sprintTimer = 0;
    this.adsElapsed = null;    // 记录开镜耗时（ms）
    this.shots = 0;
    this.sprintOutDone = false;
  }

  get canFire() {
    return this.state !== 'reload' && this.state !== 'sprint' && this.ammo > 0 && this.shotTimer <= 0;
  }

  get isAds() { return this.adsProgress > 0.5; }

  update(dtMs, input) {
    const events = [];
    const t = this.cfg.timing;
    this.shotTimer = Math.max(0, this.shotTimer - dtMs);

    // ---- 换弹优先
    if (this.state === 'reload') {
      this.reloadTimer -= dtMs;
      this.adsProgress = Math.max(0, this.adsProgress - dtMs / t.adsMs);
      if (this.reloadTimer <= 0) {
        this.ammo = this.cfg.mag;
        this.state = input.aim ? 'ads' : 'idle';
        events.push({ type: 'reloadEnd' });
      }
      return events;
    }

    if (input.reload && this.ammo < this.cfg.mag) {
      const empty = this.ammo === 0;
      this.reloadTimer = empty ? t.reloadEmptyMs : t.reloadMs;
      this.state = 'reload';
      events.push({ type: 'reloadStart', durationMs: this.reloadTimer });
      return events;
    }

    // ---- 冲刺
    const wantSprint = input.sprint && !input.aim && !input.fire;
    if (wantSprint) {
      if (this.state !== 'sprint') {
        this.state = 'sprint';
        this.sprintTimer = t.sprintOutMs;
        events.push({ type: 'sprintStart' });
      }
      this.adsProgress = Math.max(0, this.adsProgress - dtMs / t.adsMs);
      return events;
    } else if (this.state === 'sprint') {
      this.sprintTimer -= dtMs;
      if (this.sprintTimer <= 0 && !input.sprint) this.state = 'idle';
      if (input.aim || input.fire) return events; // 冲刺出枪有一小段抬起时间
      return events;
    }

    // ---- 开镜进度
    const adsTarget = input.aim && !input.sprint ? 1 : 0;
    const step = dtMs / t.adsMs;
    if (this.adsProgress < adsTarget) {
      this.adsProgress = Math.min(adsTarget, this.adsProgress + step);
      if (this.adsProgress >= 1 && this.adsElapsed === null) {
        this.adsElapsed = 0; // 由 main 侧计时更准，这里只做状态
      }
      if (this.adsProgress >= 1) events.push({ type: 'adsDone' });
      this.state = 'ads';
    } else if (this.adsProgress > adsTarget) {
      this.adsProgress = Math.max(adsTarget, this.adsProgress - step);
      this.state = this.adsProgress > 0 ? 'ads' : 'idle';
    }

    // ---- 开火
    if (input.fire && this.canFire) {
      this.ammo -= 1;
      this.shots += 1;
      this.shotTimer = this.cfg.shotIntervalMs;
      events.push({ type: 'shoot', index: this.shots - 1, ammo: this.ammo });

      // 打空即自动换弹（打最后一发的同一帧就进 reload，省掉一次空扳机）
      if (this.ammo === 0 && this.cfg.autoReloadOnEmpty !== false) {
        this.reloadTimer = t.reloadEmptyMs;
        this.state = 'reload';
        events.push({ type: 'reloadStart', durationMs: this.reloadTimer, auto: true });
      }
    }
    return events;
  }
}
