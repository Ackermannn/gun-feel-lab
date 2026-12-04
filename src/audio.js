/**
 * WebAudio 程序化枪声：mechanism / body / tail 三层 + 近场 crack
 * 不加载任何音频素材，全部用噪声 + 滤波器 + 包络合成
 */
export class GunAudio {
  constructor(cfg) {
    this.cfg = cfg.audio;
    this.ctx = null;
    this.noise = null;
    this.master = null;
  }

  /** 必须由用户手势触发（点开始/开火时初始化） */
  init() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.cfg.masterGain;

    // 3 秒白噪声，循环取样用
    const len = this.ctx.sampleRate * 3;
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i += 1) d[i] = Math.random() * 2 - 1;
    this.noise = buf;

    // 简易反馈延迟当空间感，wet 由参数控
    const delay = this.ctx.createDelay(0.12);
    delay.delayTime.value = 0.045;
    const fb = this.ctx.createGain(); fb.gain.value = this.cfg.reverbWet;
    const wet = this.ctx.createGain(); wet.gain.value = this.cfg.reverbWet;
    delay.connect(fb); fb.connect(delay); delay.connect(wet); wet.connect(this.master);
    this.space = delay;
    this.master.connect(this.ctx.destination);
  }

  resume() { if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume(); }

  #noiseSource() {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    src.loopStart = Math.random() * 2;
    return src;
  }

  #env(gainNode, t0, attack, hold, total, peak) {
    const g = gainNode.gain;
    g.setValueAtTime(0, t0);
    g.linearRampToValueAtTime(peak, t0 + attack);
    g.setValueAtTime(peak, t0 + attack + hold);
    g.exponentialRampToValueAtTime(0.0001, t0 + attack + hold + total);
  }

  /** 开一枪。near=true 时叠近场 crack */
  shot({ near = true } = {}) {
    if (!this.ctx) return;
    const t0 = this.ctx.currentTime + 0.001;
    const ms = (x) => x / 1000;

    // 1) mechanism：枪机/击发的短促高频
    const s1 = this.#noiseSource();
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass'; bp.frequency.value = 2600; bp.Q.value = 1.2;
    const g1 = this.ctx.createGain();
    s1.connect(bp); bp.connect(g1); g1.connect(this.master);
    this.#env(g1, t0, 0.001, 0, ms(this.cfg.mechMs), 0.55);
    s1.start(t0); s1.stop(t0 + ms(this.cfg.mechMs) + 0.02);

    // 2) body：低频冲击 + 中频噪声
    const s2 = this.#noiseSource();
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = 900; lp.Q.value = 0.7;
    const g2 = this.ctx.createGain();
    s2.connect(lp); lp.connect(g2); g2.connect(this.master);
    this.#env(g2, t0, 0.004, 0.01, ms(this.cfg.bodyMs), 0.7);
    s2.start(t0); s2.stop(t0 + ms(this.cfg.bodyMs) + 0.05);

    const osc = this.ctx.createOscillator();
    const go = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(120, t0);
    osc.frequency.exponentialRampToValueAtTime(48, t0 + ms(this.cfg.bodyMs));
    go.gain.setValueAtTime(0.0001, t0);
    go.gain.exponentialRampToValueAtTime(0.5, t0 + 0.005);
    go.gain.exponentialRampToValueAtTime(0.0001, t0 + ms(this.cfg.bodyMs) + 0.02);
    osc.connect(go); go.connect(this.master);
    osc.start(t0); osc.stop(t0 + ms(this.cfg.bodyMs) + 0.05);

    // 3) tail：枪口冲击波尾巴，衰减 420ms，走延迟当空间
    const s3 = this.#noiseSource();
    const bp3 = this.ctx.createBiquadFilter();
    bp3.type = 'bandpass'; bp3.frequency.value = 420; bp3.Q.value = 0.5;
    const g3 = this.ctx.createGain();
    s3.connect(bp3); bp3.connect(g3); g3.connect(this.master);
    if (this.space) g3.connect(this.space);
    this.#env(g3, t0 + 0.005, 0.01, 0.02, ms(this.cfg.tailMs), 0.35);
    s3.start(t0); s3.stop(t0 + ms(this.cfg.tailMs) + 0.1);

    // 4) near crack：近距离高频"啪"
    if (near) {
      const s4 = this.#noiseSource();
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'highpass'; hp.frequency.value = 5200;
      const g4 = this.ctx.createGain();
      s4.connect(hp); hp.connect(g4); g4.connect(this.master);
      this.#env(g4, t0, 0.0005, 0, 0.012, 0.5);
      s4.start(t0); s4.stop(t0 + 0.03);
    }
  }

  /** 命中确认音：短促金属叮 */
  hit() {
    if (!this.ctx) return;
    const t0 = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1650, t0);
    osc.frequency.exponentialRampToValueAtTime(1100, t0 + 0.05);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.22, t0 + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.07);
    osc.connect(g); g.connect(this.master);
    osc.start(t0); osc.stop(t0 + 0.09);
  }

  /** 靶倒：低沉闷响（低频下坠 + 一点低频噪声） */
  down() {
    if (!this.ctx) return;
    const t0 = this.ctx.currentTime + 0.001;
    const osc = this.ctx.createOscillator();
    const go = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(95, t0);
    osc.frequency.exponentialRampToValueAtTime(38, t0 + 0.18);
    go.gain.setValueAtTime(0.0001, t0);
    go.gain.exponentialRampToValueAtTime(0.35, t0 + 0.012);
    go.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.22);
    osc.connect(go); go.connect(this.master);
    osc.start(t0); osc.stop(t0 + 0.25);

    const s = this.#noiseSource();
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = 300;
    const g = this.ctx.createGain();
    s.connect(lp); lp.connect(g); g.connect(this.master);
    this.#env(g, t0, 0.004, 0.01, 0.12, 0.2);
    s.start(t0); s.stop(t0 + 0.16);
  }

  /** 换弹：两声机械咔嗒 */
  reload(durationMs) {
    if (!this.ctx) return;
    for (const [at, freq, dur] of [[0.04, 1200, 0.05], [durationMs / 1000 - 0.12, 800, 0.08]]) {
      const t0 = this.ctx.currentTime + at;
      const s = this.#noiseSource();
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass'; bp.frequency.value = freq; bp.Q.value = 2;
      const g = this.ctx.createGain();
      s.connect(bp); bp.connect(g); g.connect(this.master);
      this.#env(g, t0, 0.001, 0, dur, 0.3);
      s.start(t0); s.stop(t0 + dur + 0.03);
    }
  }
}
