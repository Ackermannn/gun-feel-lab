// 解析 glb 的 JSON 块，打印节点层级 + 每个 mesh 的局部包围盒，用来看模型真实朝向
import fs from 'node:fs';

const buf = fs.readFileSync(process.argv[2]);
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
const json = JSON.parse(buf.slice(jsonChunk.start, jsonChunk.start + jsonChunk.len).toString('utf8'));

const nodes = json.nodes || [];
const meshes = json.meshes || [];
const acc = json.accessors || [];

console.log('meshes:', meshes.length, 'nodes:', nodes.length, 'skins:', (json.skins || []).length);
console.log('--- node tree ---');
const roots = nodes.map((n, i) => ({ n, i })).filter(({ n, i }) => !nodes.some((p) => (p.children || []).includes(i)));
const walk = (i, depth) => {
  const n = nodes[i];
  const t = n.translation ? n.translation.map((v) => v.toFixed(2)).join(',') : '-';
  const r = n.rotation ? n.rotation.map((v) => v.toFixed(3)).join(',') : '-';
  const s = n.scale ? n.scale.map((v) => v.toFixed(3)).join(',') : '-';
  let info = '';
  if (n.mesh != null) {
    const m = meshes[n.mesh];
    const prims = m.primitives.map((p) => {
      const a = acc[p.attributes.POSITION];
      return 'min[' + a.min.map((v) => v.toFixed(2)).join(',') + '] max[' + a.max.map((v) => v.toFixed(2)).join(',') + ']';
    });
    info = ' MESH ' + (m.name || '') + ' skin=' + (n.skin != null ? 'yes' : 'no') + ' ' + prims.join(' ; ');
  }
  console.log(' '.repeat(depth * 2) + '#' + i + ' ' + (n.name || '') + ' T(' + t + ') R(' + r + ') S(' + s + ')' + info);
  for (const c of n.children || []) walk(c, depth + 1);
};
for (const { i } of roots) walk(i, 0);
console.log('--- animations ---');
for (const a of json.animations || []) {
  const dur = Math.max(...a.samplers.map((s) => acc[s.input].max[0]));
  console.log(a.name, dur.toFixed(3) + 's', 'channels=' + a.channels.length);
}
