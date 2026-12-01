/* 极简 glTF 2.0 二进制（.glb）运行时解析器
 * 只处理本工程用到的子集：POSITION(float32 VEC3) + COLOR_0(normalized u16 VEC4) + 索引
 * 导出时已关闭法线/UV，这里按三角形展开并计算平面法线（与 MB 构建器的平面着色一致）。
 * 用法：window.GLBModel.parse(base64) -> [{ name, pos, nrm, col, tri }]
 */
(function (global) {
  'use strict';

  function b64ToBytes(b64) {
    const bin = atob(b64);
    const n = bin.length;
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  const COMP = {
    5120: { size: 1, get: 'getInt8', norm: 127 },
    5121: { size: 1, get: 'getUint8', norm: 255 },
    5122: { size: 2, get: 'getInt16', norm: 32767 },
    5123: { size: 2, get: 'getUint16', norm: 65535 },
    5125: { size: 4, get: 'getUint32', norm: 4294967295 },
    5126: { size: 4, get: 'getFloat32', norm: 1 },
  };
  const NCOMP = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

  function readAccessor(gltf, bin, idx) {
    const acc = gltf.accessors[idx];
    const bv = gltf.bufferViews[acc.bufferView];
    const comp = COMP[acc.componentType];
    const nc = NCOMP[acc.type];
    const base = (bv.byteOffset || 0) + (acc.byteOffset || 0);
    const stride = bv.byteStride || comp.size * nc;
    const dv = new DataView(bin.buffer, bin.byteOffset);
    const out = new Float32Array(acc.count * nc);
    for (let i = 0; i < acc.count; i++) {
      const o = base + i * stride;
      for (let c = 0; c < nc; c++) {
        const v = dv[comp.get](o + c * comp.size, true);
        out[i * nc + c] = acc.normalized ? v / comp.norm : v;
      }
    }
    return out;
  }

  function parse(b64) {
    const bytes = b64ToBytes(b64);
    const dv = new DataView(bytes.buffer, bytes.byteOffset);
    if (dv.getUint32(0, true) !== 0x46546c67) throw new Error('not a glb');
    const total = dv.getUint32(8, true);
    let p = 12, json = null, bin = null;
    while (p < total) {
      const len = dv.getUint32(p, true), type = dv.getUint32(p + 4, true);
      const data = new Uint8Array(bytes.buffer, bytes.byteOffset + p + 8, len);
      if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder('utf-8').decode(data));
      else if (type === 0x004e4942) bin = data;
      p += 8 + len;
    }
    if (!json || !bin) throw new Error('bad glb chunks');

    const out = [];
    const nodes = json.nodes || [];
    for (let ni = 0; ni < nodes.length; ni++) {
      const node = nodes[ni];
      if (node.mesh == null) continue;
      const mesh = json.meshes[node.mesh];
      for (const prim of mesh.primitives) {
        const attrs = prim.attributes || {};
        if (attrs.POSITION == null) continue;
        const pos = readAccessor(json, bin, attrs.POSITION);
        const col = attrs.COLOR_0 != null ? readAccessor(json, bin, attrs.COLOR_0) : null;
        const nv = pos.length / 3;
        let idx;
        if (prim.indices != null) {
          const raw = readAccessor(json, bin, prim.indices);
          idx = new Uint32Array(raw.length);
          for (let i = 0; i < raw.length; i++) idx[i] = raw[i];
        } else {
          idx = new Uint32Array(nv);
          for (let i = 0; i < nv; i++) idx[i] = i;
        }
        // 三角形展开 + 平面法线
        const tri = idx.length / 3;
        const P = new Float32Array(tri * 9), N = new Float32Array(tri * 9);
        const C = new Float32Array(tri * 9);   // 顶点色按 RGB 3 分量（与 GL.mesh 一致）
        for (let t = 0; t < tri; t++) {
          const a = idx[t * 3], b = idx[t * 3 + 1], c = idx[t * 3 + 2];
          const ax = pos[a * 3], ay = pos[a * 3 + 1], az = pos[a * 3 + 2];
          const bx = pos[b * 3], by = pos[b * 3 + 1], bz = pos[b * 3 + 2];
          const cx = pos[c * 3], cy = pos[c * 3 + 1], cz = pos[c * 3 + 2];
          let ux = bx - ax, uy = by - ay, uz = bz - az;
          let vx = cx - ax, vy = cy - ay, vz = cz - az;
          let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
          const L = Math.hypot(nx, ny, nz) || 1;
          nx /= L; ny /= L; nz /= L;
          const o9 = t * 9;
          P[o9] = ax; P[o9 + 1] = ay; P[o9 + 2] = az;
          P[o9 + 3] = bx; P[o9 + 4] = by; P[o9 + 5] = bz;
          P[o9 + 6] = cx; P[o9 + 7] = cy; P[o9 + 8] = cz;
          for (let k = 0; k < 3; k++) {
            N[o9 + k * 3] = nx; N[o9 + k * 3 + 1] = ny; N[o9 + k * 3 + 2] = nz;
          }
          for (let k = 0; k < 3; k++) {
            const vi = k === 0 ? a : (k === 1 ? b : c);
            if (col) {
              C[o9 + k * 3] = col[vi * 4];
              C[o9 + k * 3 + 1] = col[vi * 4 + 1];
              C[o9 + k * 3 + 2] = col[vi * 4 + 2];
            } else {
              C[o9 + k * 3] = 1; C[o9 + k * 3 + 1] = 1; C[o9 + k * 3 + 2] = 1;
            }
          }
        }
        out.push({ name: node.name || mesh.name || ('part' + ni), pos: P, nrm: N, col: C, tri });
      }
    }
    return out;
  }

  global.GLBModel = { parse: parse };
})(typeof window !== 'undefined' ? window : globalThis);
