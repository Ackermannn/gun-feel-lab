#!/usr/bin/env node
/**
 * Arms 骨架取证：解析 weapon.glb 的 nodes / skins / inverseBindMatrices / 动画通道，
 * 落成可复盘的 JSON（metrics/arms/glb-skeleton.json）。
 * 用法：node ai-notes/取证脚本/手臂骨骼取证.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GLB = path.join(ROOT, 'assets/weapon.glb');
const OUT = path.join(ROOT, 'metrics/arms/glb-skeleton.json');

const buf = fs.readFileSync(GLB);
const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
let off = 12;
const chunks = [];
while (off < buf.byteLength) {
  const len = dv.getUint32(off, true);
  const type = dv.getUint32(off + 4, true);
  chunks.push({ type, start: off + 8, len });
  off += 8 + len;
}
const jsonChunk = chunks.find((c) => c.type === 0x4e4f534a);
const binChunk = chunks.find((c) => c.type !== 0x4e4f534a);
const json = JSON.parse(buf.slice(jsonChunk.start, jsonChunk.start + jsonChunk.len).toString('utf8'));

const { nodes = [], meshes = [], accessors = [], bufferViews = [], animations = [], skins = [] } = json;

function readAccessor(accIdx) {
  const acc = accessors[accIdx];
  const bv = bufferViews[acc.bufferView];
  const compSize = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[acc.type];
  const start = (bv.byteOffset || 0) + (acc.byteOffset || 0);
  const stride = bv.byteStride || compSize * 4;
  const out = [];
  for (let i = 0; i < acc.count; i += 1) {
    const row = [];
    for (let c = 0; c < compSize; c += 1) {
      row.push(dv.getFloat32(binChunk.start + start + i * stride + c * 4, true));
    }
    out.push(row);
  }
  return out;
}

// ---------- 小矩阵工具（列主序，glTF 约定） ----------
const mul = (a, b) => {
  const r = new Array(16).fill(0);
  for (let col = 0; col < 4; col += 1) {
    for (let row = 0; row < 4; row += 1) {
      let s = 0;
      for (let k = 0; k < 4; k += 1) s += a[k * 4 + row] * b[col * 4 + k];
      r[col * 4 + row] = s;
    }
  }
  return r;
};
const ident = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function quatMat(q) {
  const [x, y, z, w] = q;
  const n = x * x + y * y + z * z + w * w || 1;
  const s = 2 / n;
  const xx = x * x * s, yy = y * y * s, zz = z * z * s;
  const xy = x * y * s, xz = x * z * s, yz = y * z * s;
  const wx = w * x * s, wy = w * y * s, wz = w * z * s;
  return [
    1 - (yy + zz), xy + wz, xz - wy, 0,
    xy - wz, 1 - (xx + zz), yz + wx, 0,
    xz + wy, yz - wx, 1 - (xx + yy), 0,
    0, 0, 0, 1,
  ];
}
function trsMat(n) {
  const t = n.translation || [0, 0, 0];
  const r = n.rotation || [0, 0, 0, 1];
  const s = n.scale || [1, 1, 1];
  const m = quatMat(r);
  for (let col = 0; col < 3; col += 1) for (let row = 0; row < 3; row += 1) m[col * 4 + row] *= s[col];
  m[12] = t[0]; m[13] = t[1]; m[14] = t[2];
  return m;
}
function matTranslation(m) { return [m[12], m[13], m[14]]; }
function matScale(m) {
  return [0, 1, 2].map((c) => Math.hypot(m[c * 4], m[c * 4 + 1], m[c * 4 + 2]));
}

// ---------- 计算每个节点的世界矩阵 ----------
const world = new Array(nodes.length).fill(null);
const roots = nodes.map((n, i) => i).filter((i) => !nodes.some((p) => (p.children || []).includes(i)));
function walk(i, parentMat) {
  const local = trsMat(nodes[i]);
  const w = mul(parentMat, local);
  world[i] = w;
  for (const c of nodes[i].children || []) walk(c, w);
}
for (const r of roots) walk(r, ident());

// ---------- 蒙皮信息 ----------
const skinOut = skins.map((skin) => {
  const ibm = skin.inverseBindMatrices != null ? readAccessor(skin.inverseBindMatrices) : [];
  const joints = skin.joints.map((ji, k) => {
    const n = nodes[ji];
    const w = world[ji] || ident();
    const ib = ibm[k] || [];
    return {
      nodeIndex: ji,
      name: n.name || '',
      localTRS: {
        translation: n.translation || null,
        rotation: n.rotation || null,
        scale: n.scale || null,
      },
      worldPos: matTranslation(w).map((v) => +v.toFixed(4)),
      worldScale: matScale(w).map((v) => +v.toFixed(4)),
      inverseBind: ib.length === 16
        ? {
            translation: [ib[12], ib[13], ib[14]].map((v) => +v.toFixed(4)),
            scale: matScale(ib.map((x, ci) => x)).map((v) => +v.toFixed(4)),
            raw: ib.map((v) => +v.toFixed(4)),
          }
        : null,
    };
  });
  return { name: skin.name, jointCount: joints.length, joints };
});

// ---------- 网格包围盒 ----------
const meshOut = nodes.map((n, i) => {
  if (n.mesh == null) return null;
  const m = meshes[n.mesh];
  const prims = m.primitives.map((p) => {
    const pos = accessors[p.attributes.POSITION];
    const joints = p.attributes.JOINTS_0 != null ? accessors[p.attributes.JOINTS_0] : null;
    const weights = p.attributes.WEIGHTS_0 != null ? accessors[p.attributes.WEIGHTS_0] : null;
    return {
      mesh: m.name,
      skinned: n.skin != null,
      positionMin: pos.min?.map((v) => +v.toFixed(3)),
      positionMax: pos.max?.map((v) => +v.toFixed(3)),
      jointMin: joints?.min?.map((v) => +v.toFixed(3)),
      jointMax: joints?.max?.map((v) => +v.toFixed(3)),
      weightMin: weights?.min?.map((v) => +v.toFixed(3)),
      weightMax: weights?.max?.map((v) => +v.toFixed(3)),
    };
  });
  return { nodeIndex: i, name: n.name, skin: n.skin ?? null, prims };
}).filter(Boolean);

// ---------- 动画通道 ----------
const animOut = animations.map((a) => ({
  name: a.name,
  channelCount: a.channels.length,
  channels: a.channels.map((ch) => {
    const node = nodes[ch.target.node];
    return {
      targetNode: node?.name || `#${ch.target.node}`,
      path: ch.target.path,
      sampler: ch.sampler,
    };
  }),
}));

// ---------- 武器节点世界位姿（手臂对齐参照） ----------
const weaponNodes = [41, 43, 40, 42].filter((i) => nodes[i]).map((i) => ({
  nodeIndex: i,
  name: nodes[i].name,
  worldPos: matTranslation(world[i]).map((v) => +v.toFixed(4)),
  worldScale: matScale(world[i]).map((v) => +v.toFixed(4)),
  mesh: nodes[i].mesh != null ? meshes[nodes[i].mesh].name : null,
}));

const report = {
  glb: path.relative(ROOT, GLB),
  nodeCount: nodes.length,
  meshCount: meshes.length,
  skinCount: skins.length,
  weaponNodes,
  meshes: meshOut,
  skins: skinOut,
  animations: animOut,
};
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(report, null, 2));
console.log('written', path.relative(ROOT, OUT));
console.log('joints:', skinOut[0]?.joints.length, '| meshes:', meshOut.length, '| anims:', animOut.length);
