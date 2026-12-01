'use strict';
/* 调试：NaN 从哪一步开始 */
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '..');
const win = { console, Math, Float64Array, Float32Array, Array, Object, String, Number };
win.window = win;
vm.createContext(win);
for (const f of ['util.js', 'track.js', 'physics.js'])
  vm.runInContext(fs.readFileSync(path.join(root, 'js', f), 'utf8'), win, { filename: f });
const T = win.Track.T, Car = win.CarPhys;
const step = win.Track.step;

function at(s0, lat) {
  const i = Math.round(s0 / step) % T.N;
  return { x: T.X[i] + T.NX[i] * lat, z: T.Z[i] + T.NZ[i] * lat, h: Math.atan2(T.TZ[i], T.TX[i]), i };
}
const p = at(400, 0);
console.log('track point', p.x.toFixed(2), p.z.toFixed(2), 'heading', p.h.toFixed(3), 'idx', p.i);
const c = new Car({ x: p.x, z: p.z, heading: p.h });
c.idx = p.i;
const pr = win.Track.project(c.x, c.z, p.i, {});
console.log('project ->', JSON.stringify(pr));
c.input.throttle = 1;
for (let k = 0; k < 360; k++) {
  c.step(1 / 120);
  if (k % 60 === 0 || !isFinite(c.x) || !isFinite(c.lat)) {
    console.log(k, 'x', c.x.toFixed(2), 'z', c.z.toFixed(2), 'u', c.u.toFixed(2),
      'lat', c.lat, 's', c.s, 'idx', c.idx, 'r', c.r.toFixed(3), 'v', c.v.toFixed(3));
    if (!isFinite(c.x)) break;
  }
}
