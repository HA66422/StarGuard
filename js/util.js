'use strict';
/* 极速环道 APEX CIRCUIT — 基础数学 / 颜色 / 样条（无依赖） */
window.U = (function () {
  const TAU = Math.PI * 2;

  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const lerp = (a, b, t) => a + (b - a) * t;
  function smooth(e0, e1, x) { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); }
  function wrapAngle(a) { a = (a + Math.PI) % TAU; if (a < 0) a += TAU; return a - Math.PI; }
  function damp(cur, target, lambda, dt) { return lerp(cur, target, 1 - Math.exp(-lambda * dt)); }
  function sgn(x) { return x < 0 ? -1 : 1; }

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function hex(h) {
    const n = parseInt(h.slice(1), 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }
  function mix(a, b, t) { return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]; }
  function shade(c, k) { return [clamp(c[0] * k, 0, 1), clamp(c[1] * k, 0, 1), clamp(c[2] * k, 0, 1)]; }
  function rgb(c) { return 'rgb(' + Math.round(c[0] * 255) + ',' + Math.round(c[1] * 255) + ',' + Math.round(c[2] * 255) + ')'; }
  function time(sec) {
    if (!isFinite(sec) || sec < 0) return '--:--.---';
    const m = Math.floor(sec / 60), s = sec - m * 60;
    return m + ':' + (s < 10 ? '0' : '') + s.toFixed(3);
  }

  /* ---------------- mat4（列主序） ---------------- */
  function m4() { const m = new Float32Array(16); m[0] = m[5] = m[10] = m[15] = 1; return m; }
  function identity(out) { out.fill(0); out[0] = out[5] = out[10] = out[15] = 1; return out; }

  function mul(out, a, b) {
    const r = new Float32Array(16);
    for (let c = 0; c < 4; c++) {
      for (let row = 0; row < 4; row++) {
        r[c * 4 + row] = a[row] * b[c * 4] + a[4 + row] * b[c * 4 + 1] + a[8 + row] * b[c * 4 + 2] + a[12 + row] * b[c * 4 + 3];
      }
    }
    out.set(r);
    return out;
  }

  function perspective(out, fovy, aspect, near, far) {
    const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
    out.fill(0);
    out[0] = f / aspect; out[5] = f;
    out[10] = (far + near) * nf; out[11] = -1; out[14] = 2 * far * near * nf;
    return out;
  }

  function lookAt(out, eye, center, up) {
    let zx = eye[0] - center[0], zy = eye[1] - center[1], zz = eye[2] - center[2];
    let l = 1 / (Math.hypot(zx, zy, zz) || 1); zx *= l; zy *= l; zz *= l;
    let xx = up[1] * zz - up[2] * zy, xy = up[2] * zx - up[0] * zz, xz = up[0] * zy - up[1] * zx;
    l = 1 / (Math.hypot(xx, xy, xz) || 1); xx *= l; xy *= l; xz *= l;
    const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
    out[0] = xx; out[1] = yx; out[2] = zx; out[3] = 0;
    out[4] = xy; out[5] = yy; out[6] = zy; out[7] = 0;
    out[8] = xz; out[9] = yz; out[10] = zz; out[11] = 0;
    out[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
    out[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
    out[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
    out[15] = 1;
    return out;
  }

  /* 平移 + 偏航(y) + 俯仰(x) + 翻滚(z)，再缩放；顺序 R = Ry*Rx*Rz */
  function trs(out, px, py, pz, yaw, pitch, roll, sx, sy, sz) {
    const cy = Math.cos(yaw), sw = Math.sin(yaw);
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const cr = Math.cos(roll), sr = Math.sin(roll);

    // a = Ry * Rx
    const a00 = cy, a01 = sw * sp, a02 = sw * cp;
    const a10 = 0, a11 = cp, a12 = -sp;
    const a20 = -sw, a21 = cy * sp, a22 = cy * cp;

    // m = a * Rz
    const m00 = a00 * cr + a01 * sr, m01 = -a00 * sr + a01 * cr, m02 = a02;
    const m10 = a10 * cr + a11 * sr, m11 = -a10 * sr + a11 * cr, m12 = a12;
    const m20 = a20 * cr + a21 * sr, m21 = -a20 * sr + a21 * cr, m22 = a22;

    out[0] = m00 * sx; out[1] = m10 * sx; out[2] = m20 * sx; out[3] = 0;
    out[4] = m01 * sy; out[5] = m11 * sy; out[6] = m21 * sy; out[7] = 0;
    out[8] = m02 * sz; out[9] = m12 * sz; out[10] = m22 * sz; out[11] = 0;
    out[12] = px; out[13] = py; out[14] = pz; out[15] = 1;
    return out;
  }

  /* ---------------- 闭合 Catmull-Rom ---------------- */
  function crEval(pts, t) {
    const n = pts.length;
    let i = Math.floor(t); const f = t - i;
    i = ((i % n) + n) % n;
    const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[(i + 2) % n];
    const f2 = f * f, f3 = f2 * f;
    const out = [0, 0];
    for (let k = 0; k < 2; k++) {
      out[k] = 0.5 * ((2 * p1[k]) + (-p0[k] + p2[k]) * f +
        (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * f2 +
        (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * f3);
    }
    return out;
  }

  function crTangent(pts, t) {
    const n = pts.length;
    let i = Math.floor(t); const f = t - i;
    i = ((i % n) + n) % n;
    const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[(i + 2) % n];
    const f2 = f * f;
    const out = [0, 0];
    for (let k = 0; k < 2; k++) {
      out[k] = 0.5 * ((-p0[k] + p2[k]) +
        2 * (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * f +
        3 * (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * f2);
    }
    return out;
  }

  return {
    TAU, clamp, lerp, smooth, wrapAngle, damp, sgn, mulberry32, hex, mix, shade, rgb, time,
    m4, identity, mul, perspective, lookAt, trs, crEval, crTangent
  };
})();
