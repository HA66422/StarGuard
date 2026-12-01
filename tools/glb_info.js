/* 检查 GLB：结构 + COLOR_0 前几个顶点值（判断颜色空间是否被 sRGB 转换） */
const fs = require('fs');
const f = process.argv[2];
const buf = fs.readFileSync(f);
let off = 12, json = null, bin = null;
while (off < buf.length) {
  const clen = buf.readUInt32LE(off), ctype = buf.readUInt32LE(off + 4);
  const data = buf.slice(off + 8, off + 8 + clen);
  if (ctype === 0x4e4f534a) json = JSON.parse(data.toString('utf8'));
  if (ctype === 0x004e4942) bin = data;
  off += 8 + clen + ((4 - (clen % 4)) % 4);
}
function acc(i) {
  const a = json.accessors[i], bv = json.bufferViews[a.bufferView];
  const start = (bv.byteOffset || 0) + (a.byteOffset || 0);
  const n = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type];
  const comp = { 5120: [1, 'readInt8'], 5121: [1, 'readUInt8'], 5122: [2, 'readInt16LE'], 5123: [2, 'readUInt16LE'], 5125: [4, 'readUInt32LE'], 5126: [4, 'readFloatLE'] }[a.componentType];
  const stride = bv.byteStride || n * comp[0];
  const out = [];
  for (let k = 0; k < Math.min(a.count, 4); k++) {
    const row = [];
    for (let c = 0; c < n; c++) {
      const p = start + k * stride + c * comp[0];
      let v = bin[comp[1]](p);
      if (a.componentType === 5123) v = v / 65535; else if (a.componentType === 5121) v = v / 255;
      if (a.normalized) v = v; // 已归一
      row.push(+v.toFixed(4));
    }
    out.push(row);
  }
  return out;
}
console.log('nodes names:', (json.nodes || []).map(n => n.name).join(', '));
(json.meshes || []).forEach((m, mi) => {
  console.log('mesh', mi, m.name, m.primitives.map(p => 'prim[' + Object.keys(p.attributes).join('/') + '] mat=' + p.material).join(' '));
  m.primitives.forEach(p => {
    const pos = json.accessors[p.attributes.POSITION];
    console.log('   verts', pos.count, 'bounds', JSON.stringify(pos.min), JSON.stringify(pos.max));
    if (p.attributes.COLOR_0 !== undefined) console.log('   COLOR_0 first:', JSON.stringify(acc(p.attributes.COLOR_0)));
    if (p.indices !== undefined) console.log('   indices', json.accessors[p.indices].count);
  });
});
console.log('materials:', (json.materials || []).map(m => m.name + ' base=' + JSON.stringify(m.pbrMetallicRoughness && m.pbrMetallicRoughness.baseColorFactor)).join('\n  '));
