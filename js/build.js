'use strict';
/* 低多边形网格构建器：所有几何都是运行时程序化生成的三角面片。
   每个面单独计算法线 → 平面着色（flat shading），得到低多边形质感。 */
window.MB = (function () {
  const C = c => (typeof c === 'string' ? U.hex(c) : c);

  function create() { return { pos: [], nrm: [], col: [], uv: [] }; }

  function tri(b, ax, ay, az, bx, by, bz, cx, cy, cz, col, ua, ub, uc) {
    const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
    let nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    const c = C(col);
    b.pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    b.nrm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    b.col.push(c[0], c[1], c[2], c[0], c[1], c[2], c[0], c[1], c[2]);
    if (ua) b.uv.push(ua[0], ua[1], ub[0], ub[1], uc[0], uc[1]);
    else b.uv.push(0, 0, 0, 0, 0, 0);
  }

  /* 四点面：p0→p1→p2→p3 逆时针（从法线一侧看） */
  function quad(b, p0, p1, p2, p3, col, uvs) {
    const u = uvs || null;
    tri(b, p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2], col, u && u[0], u && u[1], u && u[2]);
    tri(b, p0[0], p0[1], p0[2], p2[0], p2[1], p2[2], p3[0], p3[1], p3[2], col, u && u[0], u && u[2], u && u[3]);
  }

  /* 轴对齐盒（可绕 y 旋转），中心 + 尺寸 */
  function box(b, cx, cy, cz, sx, sy, sz, col, opt) {
    opt = opt || {};
    const yaw = opt.yaw || 0, cyw = Math.cos(yaw), syw = Math.sin(yaw);
    const hx = sx / 2, hy = sy / 2, hz = sz / 2;
    const P = (x, y, z) => [cx + x * cyw + z * syw, cy + y, cz - x * syw + z * cyw];
    const vox = opt.uv || null; // [uPerMeter, vPerMeter] 或 null
    const a = P(-hx, -hy, -hz), bb = P(hx, -hy, -hz), c = P(hx, -hy, hz), d = P(-hx, -hy, hz);
    const e = P(-hx, hy, -hz), f = P(hx, hy, -hz), g = P(hx, hy, hz), h = P(-hx, hy, hz);
    const topCol = opt.top || col, botCol = opt.bottom || col, sideCol = opt.side || col;
    const uvq = (w, hh) => vox ? [[0, 0], [w * vox[0], 0], [w * vox[0], hh * vox[1]], [0, hh * vox[1]]] : null;
    quad(b, e, f, g, h, topCol, uvq(sx, sz));
    quad(b, a, d, c, bb, botCol, uvq(sx, sz));
    quad(b, a, e, h, d, sideCol, uvq(sz, sy));
    quad(b, bb, c, g, f, sideCol, uvq(sz, sy));
    quad(b, a, bb, f, e, sideCol, uvq(sx, sy));
    quad(b, d, h, g, c, sideCol, uvq(sx, sy));
  }

  /* 8 角点六面体（用于车身楔形）。pts 顺序：底面 0-3，顶面 4-7，同向 */
  function hull(b, p, col, opt) {
    opt = opt || {};
    quad(b, p[4], p[5], p[6], p[7], opt.top || col);
    quad(b, p[0], p[3], p[2], p[1], opt.bottom || col);
    quad(b, p[0], p[1], p[5], p[4], opt.side || col);
    quad(b, p[1], p[2], p[6], p[5], opt.side || col);
    quad(b, p[2], p[3], p[7], p[6], opt.side || col);
    quad(b, p[3], p[0], p[4], p[7], opt.side || col);
  }

  /* 圆柱 / 圆锥：axis 'x'|'y'|'z' */
  function cyl(b, cx, cy, cz, r, h, col, opt) {
    opt = opt || {};
    const segs = opt.segs || 10, axis = opt.axis || 'y';
    const r2 = opt.r2 === undefined ? r : opt.r2;   // 顶面半径（锥）
    const caps = opt.caps !== false;
    const P = (a, rad, t) => {
      const c = Math.cos(a) * rad, s = Math.sin(a) * rad;
      if (axis === 'z') return [cx + c, cy + s, cz + t];
      if (axis === 'x') return [cx + t, cy + c, cz + s];
      return [cx + c, cy + t, cz + s];
    };
    const sideCol = opt.side || col, topCol = opt.top || col;
    for (let i = 0; i < segs; i++) {
      const a0 = i / segs * U.TAU, a1 = (i + 1) / segs * U.TAU;
      const p0 = P(a0, r, -h / 2), p1 = P(a1, r, -h / 2), p2 = P(a1, r2, h / 2), p3 = P(a0, r2, h / 2);
      quad(b, p0, p1, p2, p3, sideCol);
      if (caps) {
        tri(b, ...P(0, 0, h / 2), ...p2, ...p3, topCol);
        tri(b, ...P(0, 0, -h / 2), ...p1, ...p0, sideCol);
      }
    }
  }

  /* 沿中心线的带状面（路面/路肩/护栏）：stations = [{l:[x,y,z], r:[x,y,z]}] */
  function strip(b, stations, colFn, uvFn) {
    for (let i = 0; i < stations.length - 1; i++) {
      const a = stations[i], c = stations[i + 1];
      const u0 = uvFn ? uvFn(i) : null, u1 = uvFn ? uvFn(i + 1) : null;
      quad(b, a.l, c.l, c.r, a.r, colFn(i), u0 && u1 ? [u0[0], u1[0], u1[1], u0[1]] : null);
    }
  }

  /* 竖直墙（沿中心线）：h 高度，内侧为 stations 的 l/r */
  function wall(b, stations, y0Fn, h, colFn, opt) {
    opt = opt || {};
    for (let i = 0; i < stations.length - 1; i++) {
      const a = stations[i], c = stations[i + 1];
      const ya0 = y0Fn(i), ya1 = ya0 + h, yc0 = y0Fn(i + 1), yc1 = yc0 + h;
      const col = colFn ? colFn(i) : col;
      quad(b,
        [a.l[0], ya0, a.l[2]], [a.r[0], yc0, a.r[2]], [a.r[0], yc1, a.r[2]], [a.l[0], ya1, a.l[2]], col);
    }
  }

  function meshOf(b) { return b; }

  return { create, tri, quad, box, hull, cyl, strip, wall, meshOf };
})();
