/** 输入：raw pointer lock，鼠标位移直接进角度（不做平滑，抖动靠人） */
export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.locked = false;
    this.dx = 0; this.dy = 0;          // 本帧累计的鼠标位移
    this.keys = new Set();
    this.fireHeld = false;
    this.aimHeld = false;
    this.reloadEdge = false;
    this.paused = false;               // 面板打开时挂起玩法输入
    this.sensitivity = 0.0022;         // 弧度/像素
    this.adsSensRatio = 0.8;

    canvas.addEventListener('mousedown', (e) => {
      if (!this.locked) { canvas.requestPointerLock(); return; }
      if (e.button === 0) this.fireHeld = true;
      if (e.button === 2) this.aimHeld = true;
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.fireHeld = false;
      if (e.button === 2) this.aimHeld = false;
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === canvas;
      if (!this.locked) this.clearHeld();
    });

    window.addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      this.dx += e.movementX || 0;
      this.dy += e.movementY || 0;
    });

    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      this.keys.add(e.code);
      if (e.code === 'KeyR') this.reloadEdge = true;
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
  }

  /** 清空按住的瞄准/开火态：失焦、退锁、面板开合共用这一个入口 */
  clearHeld() {
    this.fireHeld = false;
    this.aimHeld = false;
  }

  get sprintHeld() { return this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'); }

  moveVector() {
    let x = 0, z = 0;
    if (this.keys.has('KeyW')) z -= 1;
    if (this.keys.has('KeyS')) z += 1;
    if (this.keys.has('KeyA')) x -= 1;
    if (this.keys.has('KeyD')) x += 1;
    const l = Math.hypot(x, z);
    return l > 0 ? { x: x / l, z: z / l } : { x: 0, z: 0 };
  }

  /** 每帧取一次状态，取完清零位移与边沿；暂停时玩法输入全部挂起 */
  sample(adsProgress) {
    const sens = this.sensitivity * (1 - (1 - this.adsSensRatio) * adsProgress);
    if (this.paused) {
      this.reloadEdge = false;
      this.dx = 0; this.dy = 0;
      return { aim: false, fire: false, sprint: false, reload: false, moving: { x: 0, z: 0 }, lookDx: 0, lookDy: 0, sens };
    }
    const out = {
      aim: this.aimHeld,
      fire: this.fireHeld,
      sprint: this.sprintHeld,
      reload: this.reloadEdge,
      moving: this.moveVector(),
      lookDx: this.dx,
      lookDy: this.dy,
      sens,
    };
    this.reloadEdge = false;
    this.dx = 0; this.dy = 0;
    return out;
  }
}
