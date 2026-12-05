import * as THREE from 'three';

function flashTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 4, 64, 64, 62);
  grad.addColorStop(0, 'rgba(255,255,235,1)');
  grad.addColorStop(0.35, 'rgba(255,196,92,0.85)');
  grad.addColorStop(1, 'rgba(255,120,20,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** 反馈层：命中标记、屏幕震动、hitstop、枪口焰、弹壳、曳光 */
export class Feedback {
  constructor(cfg, viewmodelScene, worldScene, dom) {
    this.cfg = cfg;
    this.vmScene = viewmodelScene;
    this.world = worldScene;
    this.hitEl = dom.hitmarker;
    this.hitTimer = 0;
    this.hitstopLeft = 0;
    this.flashTimer = 0;
    this.tracers = [];
    this.shells = [];

    this.flash = new THREE.Mesh(
      new THREE.PlaneGeometry(0.16, 0.16),
      new THREE.MeshBasicMaterial({
        map: flashTexture(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
      }),
    );
    this.flash.visible = false;
    viewmodelScene.add(this.flash);

    this.shellGeo = new THREE.BoxGeometry(0.007, 0.007, 0.022);
    this.shellMat = new THREE.MeshStandardMaterial({ color: 0xc59a3c, metalness: 0.9, roughness: 0.35 });
  }

  /** part: head | body ；返回本发是否触发 hitstop */
  onHit(part) {
    this.hitEl.classList.remove('show');
    void this.hitEl.offsetWidth; // 强制重排，连续命中也能重播动画
    this.hitEl.classList.add('show');
    this.hitEl.dataset.part = part;
    this.hitTimer = this.cfg.feedback.hitmarkerMs / 1000;
    if (part === 'head') this.hitstopLeft = this.cfg.feedback.hitstopMs / 1000;
  }

  onMiss() { /* 预留：弹着点/尘土 */ }

  /** 枪口焰：位置在 viewmodel 局部空间 */
  muzzleFlash(pos) {
    this.flash.position.copy(pos);
    this.flash.rotation.z = Math.random() * Math.PI;
    const s = 0.7 + Math.random() * 0.7;
    this.flash.scale.set(s, s, s);
    this.flash.material.opacity = 1;
    this.flash.visible = true;
    this.flashTimer = this.cfg.feedback.muzzleFlashMs / 1000;
  }

  /** 曳光弹：世界空间，从枪口到弹着点 */
  tracer(from, to) {
    const geo = new THREE.BufferGeometry().setFromPoints([from, to]);
    const line = new THREE.Line(geo, new THREE.LineBasicMaterial({
      color: 0xffd27a, transparent: true, opacity: 0.55, depthWrite: false, fog: false,
    }));
    this.world.add(line);
    this.tracers.push({ line, life: 0.12 });
  }

  /** 抛壳：viewmodel 空间里弹壳往右后飞 */
  shell(ejectPos) {
    const m = new THREE.Mesh(this.shellGeo, this.shellMat);
    m.position.copy(ejectPos);
    m.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
    m.userData = {
      v: new THREE.Vector3(0.12 + Math.random() * 0.05, 0.10 + Math.random() * 0.05, 0.02),
      spin: new THREE.Vector3(Math.random() * 8, Math.random() * 8, Math.random() * 8),
      life: 1.2,
    };
    this.vmScene.add(m);
    this.shells.push(m);
  }

  update(dtReal) {
    // 枪口焰
    if (this.flashTimer > 0) {
      this.flashTimer -= dtReal;
      if (this.flashTimer <= 0) this.flash.visible = false;
      else this.flash.material.opacity = Math.max(0, this.flashTimer / (this.cfg.feedback.muzzleFlashMs / 1000));
    }
    // 命中标记
    if (this.hitTimer > 0) {
      this.hitTimer -= dtReal;
      if (this.hitTimer <= 0) this.hitEl.classList.remove('show');
    }
    // hitstop 计时
    if (this.hitstopLeft > 0) this.hitstopLeft -= dtReal;
    // 曳光
    for (let i = this.tracers.length - 1; i >= 0; i -= 1) {
      const t = this.tracers[i];
      t.life -= dtReal;
      const k = Math.max(0, t.life / 0.12);
      t.line.material.opacity = 0.55 * k * k;
      if (t.life <= 0) {
        this.world.remove(t.line);
        t.line.geometry.dispose(); t.line.material.dispose();
        this.tracers.splice(i, 1);
      }
    }
    // 弹壳
    for (let i = this.shells.length - 1; i >= 0; i -= 1) {
      const m = this.shells[i];
      const u = m.userData;
      u.v.y -= 9.8 * dtReal * 0.02;
      m.position.addScaledVector(u.v, dtReal);
      m.rotation.x += u.spin.x * dtReal;
      m.rotation.y += u.spin.y * dtReal;
      m.rotation.z += u.spin.z * dtReal;
      u.life -= dtReal;
      if (u.life <= 0) { this.vmScene.remove(m); this.shells.splice(i, 1); }
    }
  }

  /** hitstop 期间游戏时间放慢，渲染照常 */
  get timeScale() { return this.hitstopLeft > 0 ? 0.05 : 1; }
}
