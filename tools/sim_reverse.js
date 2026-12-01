'use strict';
/* 倒车 / 撞墙后脱困 自测：node tools/sim_reverse.js */
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '..');
const win = { console, Math, Float64Array, Float32Array, Array, Object, String, Number };
win.window = win;
vm.createContext(win);
for (const f of ['util.js', 'track.js', 'physics.js']) {
  vm.runInContext(fs.readFileSync(path.join(root, 'js', f), 'utf8'), win, { filename: f });
}
const TK = win.Track, T = TK.T, Car = win.CarPhys, STEP = T.step, N = T.N, LIM = TK.HALF_W + TK.WALL_OFF - 0.6;

function idxOf(s) { return ((Math.round(s / STEP) % N) + N) % N; }
function at(s, lat) {
  const i = idxOf(s);
  return { x: T.X[i] + T.NX[i] * lat, z: T.Z[i] + T.NZ[i] * lat, h: Math.atan2(T.TZ[i], T.TX[i]), i };
}
function mk(s, lat, heading) {
  const p = at(s, lat);
  const c = new Car({ x: p.x, z: p.z, heading: heading === undefined ? p.h : heading });
  c.idx = p.i;
  c.s = s;
  return c;
}
function run(c, input, seconds) {
  const dt = 1 / 120, n = Math.round(seconds / dt);
  Object.assign(c.input, { throttle: 0, brake: 0, steer: 0, hand: 0, nitro: 0 }, input);
  for (let k = 0; k < n; k++) c.step(dt);
  return { u: +c.u.toFixed(2), s: +c.s.toFixed(2), lat: +c.lat.toFixed(2) };
}
const out = {};

/* A. 停在主直道按 S：应该倒车，且 s 减小 */
{
  const c = mk(150, 0);
  const r = run(c, { brake: 1 }, 2.0);
  out.restReverse = { u: r.u, s0: 150, s: r.s, ds: +(r.s - 150).toFixed(2), ok: c.u < -2.5 && r.s < 148 };
}

/* B. 按住 S 10 秒（主直道）：倒车速度应封顶在 9.5 m/s 左右 */
{
  const c = mk(150, 0);
  const r = run(c, { brake: 1 }, 10);
  out.reverseTopSpeed = { u: r.u, kmh: +(Math.abs(r.u) * 3.6).toFixed(1), s: r.s, lat: r.lat, ok: r.u > -11 && r.u < -8 };
}

/* C. 倒车中踩油门：先减速再正向行驶 */
{
  const c = mk(150, 0);
  run(c, { brake: 1 }, 2);
  const uBack = +c.u.toFixed(2);
  run(c, { throttle: 1 }, 1.5);
  out.reverseThenThrottle = { uBack: uBack, uAfter: +c.u.toFixed(2), ok: uBack < -2 && c.u > 0 };
}

/* D. 正面撞墙后按 S：应该退开 */
{
  const c = mk(400, 0);
  const i = idxOf(400);
  c.heading = Math.atan2(T.NZ[i] * 0.97 + T.TZ[i] * 0.24, T.NX[i] * 0.97 + T.TX[i] * 0.24);
  run(c, { throttle: 1 }, 2.5);
  const pinLat = +c.lat.toFixed(2), pinS = +c.s.toFixed(2);
  const r = run(c, { brake: 1 }, 2.0);
  out.headOnWallEscape = {
    pinLat: pinLat, pinS: pinS, latAfter: r.lat, sAfter: r.s, u: r.u,
    ok: Math.abs(r.lat) < Math.abs(pinLat) - 0.8 || Math.abs(r.s - pinS) > 1.5
  };
}

/* E. 斜着贴墙（30°）按 S：应该能倒出来 */
{
  const c = mk(600, 0);
  const i = idxOf(600);
  c.heading = Math.atan2(T.NZ[i] * 0.5 + T.TZ[i] * 0.87, T.NX[i] * 0.5 + T.TX[i] * 0.87);
  run(c, { throttle: 1 }, 2.0);
  const pinLat = +c.lat.toFixed(2), pinS = +c.s.toFixed(2);
  const r = run(c, { brake: 1 }, 2.0);
  out.obliqueWallEscape = {
    pinLat: pinLat, pinS: pinS, latAfter: r.lat, sAfter: r.s, u: r.u,
    ok: Math.abs(r.lat) < Math.abs(pinLat) - 0.5 || Math.abs(r.s - pinS) > 1.5
  };
}

/* F. 卡在墙角且车头朝墙：按住 S 同时打方向，应该能掉头出来 */
{
  const c = mk(953, 0);   // 最小半径弯心
  const i = idxOf(953);
  c.heading = Math.atan2(T.NZ[i], T.NX[i]);
  run(c, { throttle: 1 }, 2.0);
  const pinLat = +c.lat.toFixed(2);
  run(c, { brake: 1, steer: 1 }, 3.0);
  const moved = Math.abs(c.lat) < Math.abs(pinLat) - 0.3;
  out.cornerUnstick = { pinLat: pinLat, latAfter: +c.lat.toFixed(2), s: +c.s.toFixed(2), u: +c.u.toFixed(2), ok: moved };
}

/* G. 贴着墙平行往前蹭，然后按 S 倒车：应该能沿墙倒退而不是被墙黏住 */
{
  const c = mk(150, 0);
  const i = idxOf(150);
  const p = at(150, LIM);
  c.x = p.x; c.z = p.z; c.idx = p.i; c.s = 150;
  c.heading = Math.atan2(T.TZ[i], T.TX[i]);
  run(c, { throttle: 1 }, 1.2);
  const s0 = +c.s.toFixed(2), lat0 = +c.lat.toFixed(2);
  const r = run(c, { brake: 1 }, 2.0);
  out.grindReverse = {
    lat0: lat0, s0: s0, latAfter: r.lat, sAfter: r.s, u: r.u,
    ok: Math.abs(r.s - s0) > 3 && r.u < -3
  };
}

console.log(JSON.stringify(out, null, 1));
const bad = Object.keys(out).filter(k => !out[k].ok);
console.log(bad.length ? 'FAIL: ' + bad.join(',') : 'ALL OK');
