import * as THREE from 'three';
import { boxFromSpec } from './ballistics.js';

function makeBullseyeTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#e8e6df'; g.fillRect(0, 0, 256, 256);
  for (let i = 6; i >= 0; i -= 1) {
    const r = 20 + i * 16;
    g.beginPath(); g.arc(128, 128, r, 0, Math.PI * 2);
    g.fillStyle = i % 2 === 0 ? '#cf3325' : '#f2efe6';
    g.fill();
  }
  g.beginPath(); g.arc(128, 128, 7, 0, Math.PI * 2); g.fillStyle = '#1b1b1b'; g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export class Range {
  constructor(cfg, scene) {
    this.cfg = cfg;
    this.specs = cfg.range.targets.map((s) => ({ ...s }));
    this.time = 0;
    this.texture = makeBullseyeTexture();
    this.group = new THREE.Group();
    scene.add(this.group);
    this.items = [];

    for (const spec of this.specs) {
      const plane = new THREE.Mesh(
        new THREE.PlaneGeometry(spec.w, spec.h),
        new THREE.MeshStandardMaterial({
          map: this.texture,
          roughness: 0.75,
          metalness: 0.0,
          emissive: new THREE.Color(0x000000),
        }),
      );
      plane.position.set(spec.x, cfg.range.eyeHeight + 0.12 - spec.h / 2, spec.z);
      this.group.add(plane);

      const pole = new THREE.Mesh(
        new THREE.CylinderGeometry(0.022, 0.022, cfg.range.eyeHeight + 0.12 - spec.h + 0.02, 8),
        new THREE.MeshStandardMaterial({ color: 0x3a4048, roughness: 0.6, metalness: 0.5 }),
      );
      pole.position.set(spec.x, (cfg.range.eyeHeight + 0.12 - spec.h) / 2, spec.z - 0.02);
      this.group.add(pole);

      // 地面圆环，远距离也好判断落点
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.02, 0.22, 24),
        new THREE.MeshBasicMaterial({ color: 0x2b3540, transparent: true, opacity: 0.75, side: THREE.DoubleSide }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(spec.x, 0.002, spec.z);
      this.group.add(ring);

      this.items.push({ spec, plane, pole, ring, flash: 0 });
    }
  }

  update(dt) {
    this.time += dt;
    for (const it of this.items) {
      const { spec } = it;
      const x = spec.mover ? spec.x + Math.sin(this.time * Math.PI * 2 * spec.mover.hz) * spec.mover.amp : spec.x;
      it.plane.position.x = x;
      it.pole.position.x = x;
      it.ring.position.x = x;
      if (it.flash > 0) {
        it.flash = Math.max(0, it.flash - dt * 6);
        it.plane.material.emissive.setScalar(it.flash * 0.9);
        it.plane.material.emissive.setRGB(it.flash * 0.9, it.flash * 0.25, it.flash * 0.15);
      }
    }
  }

  /** 给 ballistics 用的世界 AABB（横移靶要实时） */
  boxes() {
    return this.items.map((it) => {
      const spec = { ...it.spec, x: it.plane.position.x };
      const b = boxFromSpec(spec, this.cfg.range.eyeHeight);
      b.id = it.spec.id;
      return b;
    });
  }

  hit(id) {
    const it = this.items.find((i) => i.spec.id === id);
    if (it) it.flash = 1;
  }
}
