/* 找出 bLit 里位于起点线附近、高度 > 6m 的三角形，定位「黑色尖刺」 */
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const ROOT = path.join(__dirname, '..');

function ctx2d() {
  const noop = () => {};
  const o = {
    fillRect: noop, strokeRect: noop, beginPath: noop, moveTo: noop, lineTo: noop,
    closePath: noop, fill: noop, stroke: noop, arc: noop, save: noop, restore: noop,
    translate: noop, rotate: noop, scale: noop, clearRect: noop, fillText: noop,
    createLinearGradient: () => ({ addColorStop: noop }),
    createRadialGradient: () => ({ addColorStop: noop }),
    createPattern: () => null,
    measureText: () => ({ width: 10 }),
  };
  return new Proxy(o, { get(t, k) { return k in t ? t[k] : (t[k] = 0); }, set(t, k, v) { t[k] = v; return true; } });
}
function mkCanvas() {
  const cv = { width: 256, height: 256, getContext: () => ctx2d(), style: {} };
  return cv;
}
const win = {
  console, Math, Date, performance: { now: () => Date.now() },
  document: { createElement: (t) => (t === 'canvas' ? mkCanvas() : { style: {} }) },
  devicePixelRatio: 1, innerWidth: 1280, innerHeight: 720,
  requestAnimationFrame: () => 0, addEventListener: () => {}, localStorage: null,
};
win.window = win; win.globalThis = win;
const sandbox = vm.createContext(win);
for (const f of ['util.js', 'build.js', 'track.js', 'world.js']) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), sandbox, { filename: f });
}
const r = vm.runInContext('(function(){const s=Track.T; return {x:s.X[0],z:s.Z[0],y:s.Y[0],w:World.build(),n:s.N};})()', sandbox);
console.log('start point', r.x.toFixed(1), r.y.toFixed(1), r.z.toFixed(1), 'N=', r.n);

const batches = ['bLit', 'bRoad', 'bCheck', 'bBanner', 'bSky', 'bBlob', 'bCloud', 'bFar'];
for (const name of batches) {
  const b = r.w[name];
  if (!b) { console.log(name, 'MISSING'); continue; }
  const pos = b.pos;
  let hi = 0, hiY = -1e9, near = 0;
  for (let i = 0; i < pos.length; i += 9) {
    const ymax = Math.max(pos[i + 1], pos[i + 4], pos[i + 7]);
    if (ymax > hiY) hiY = ymax;
    if (ymax > 6.5) {
      hi++;
      // 距起点线的水平距离
      const cx = (pos[i] + pos[i + 3] + pos[i + 6]) / 3, cz = (pos[i + 2] + pos[i + 5] + pos[i + 8]) / 3;
      const d = Math.hypot(cx - r.x, cz - r.z);
      if (d < 90) near++;
    }
  }
  console.log(name.padEnd(8), 'tris', String(pos.length / 9).padStart(6), 'maxY', hiY.toFixed(2), 'tris>y6.5', hi, 'near90m', near);
}

/* 详细列出 bLit 中 y>6.5 且距起点 <90m 的三角形（按颜色聚类） */
const b = r.w.bLit, pos = b.pos, col = b.col;
const hits = [];
for (let i = 0; i < pos.length; i += 9) {
  const ymax = Math.max(pos[i + 1], pos[i + 4], pos[i + 7]);
  const cx = (pos[i] + pos[i + 3] + pos[i + 6]) / 3, cz = (pos[i + 2] + pos[i + 5] + pos[i + 8]) / 3;
  const d = Math.hypot(cx - r.x, cz - r.z);
  if (ymax > 6.5 && d < 90) hits.push({ i, y: ymax, d, cx, cz, cy: (pos[i + 1] + pos[i + 4] + pos[i + 7]) / 3, c: [col[i], col[i + 1], col[i + 2]] });
}
console.log('hits', hits.length);
hits.sort((a, b2) => a.d - b2.d);
for (const h of hits.slice(0, 80)) {
  console.log(h.d.toFixed(1).padStart(6), 'y', h.cy.toFixed(2).padStart(6), 'ymax', h.y.toFixed(2).padStart(6),
    'x', h.cx.toFixed(1).padStart(8), 'z', h.cz.toFixed(1).padStart(8),
    'col', h.c.map(v => v.toFixed(2)).join(','));
}
