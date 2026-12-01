'use strict';
/* 物理自测：用一个简单的纯追踪驾驶员跑 3 圈，输出圈速 / 速度 / 出界 / 撞墙统计 */
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = process.argv[2] || path.join(__dirname, '..');
const win = { console, Math, Float64Array, Float32Array, Array, Object, isFinite, parseFloat, String, Number, Date };
win.window = win;
vm.createContext(win);
for (const f of ['util.js', 'track.js', 'physics.js']) {
  vm.runInContext(fs.readFileSync(path.join(root, 'js', f), 'utf8'), win, { filename: f });
}
const U = win.U, Track = win.Track, CarPhys = win.CarPhys, T = Track.T, L = T.len;

const p0 = Track.racingPoint(0, 0, {});
const car = new CarPhys({ x: p0.x, z: p0.z, heading: Math.atan2(p0.tz, p0.tx) });
const dt = 1 / 120;
let t = 0, prevS = car.s, acc = 0, lapStart = 0;
const laps = [];
let maxSpeed = 0, wallHits = 0, offTime = 0, prevWall = 0, maxLat = 0, minLat = 0;

const tp = {};
for (let step = 0; step < 120 * 240; step++) {
  // --- 驾驶员 ---
  const spd = Math.hypot(car.u, car.v);
  const look = 9 + spd * 0.55;
  const target = Track.racingPoint(car.s + look, 0, tp);
  const want = Math.atan2(target.z - car.z, target.x - car.x);
  const err = U.wrapAngle(want - car.heading);
  car.input.steer = U.clamp(err * 2.6, -1, 1);

  // 目标速度：前方 0..90m 的最大曲率
  let vT = 200;
  for (let d = 0; d <= 90; d += 5) {
    const q = Track.at(car.s + d, {});
    const R = 1 / Math.max(1e-4, Math.abs(q.k));
    const v = Math.sqrt(13.2 * R);
    vT = Math.min(vT, v + d * 0.55);   // 越远允许越快
  }
  if (spd < vT) { car.input.throttle = 1; car.input.brake = 0; }
  else { car.input.throttle = 0; car.input.brake = U.clamp((spd - vT) / 5, 0, 1); }
  car.input.hand = 0;
  car.input.nitro = (spd < vT - 3 && car.nitro > 0.2) ? 1 : 0;

  car.step(dt);
  car.pose(dt);
  t += dt;

  maxSpeed = Math.max(maxSpeed, spd);
  maxLat = Math.max(maxLat, car.lat); minLat = Math.min(minLat, car.lat);
  if (Math.abs(car.lat) > Track.HALF_W + 1.5) offTime += dt;
  if (car.hitWall > prevWall + 0.2) wallHits++;
  prevWall = car.hitWall;

  let ds = car.s - prevS;
  if (ds < -L / 2) ds += L; if (ds > L / 2) ds -= L;
  acc += ds; prevS = car.s;
  if (acc >= L) { laps.push(t - lapStart); lapStart = t; acc -= L; }
}

const fmt = s => (s / 60 | 0) + ':' + (s % 60).toFixed(3).padStart(6, '0');
console.log(JSON.stringify({
  laps: laps.map(l => +l.toFixed(3)),
  lapStr: laps.map(fmt),
  best: laps.length ? +Math.min(...laps).toFixed(3) : null,
  maxSpeedKmh: +(maxSpeed * 3.6).toFixed(0),
  avgSpeedKmh: laps.length ? +((L * laps.length / laps.reduce((a, b) => a + b, 0)) * 3.6).toFixed(1) : null,
  offTrackSeconds: +offTime.toFixed(2),
  wallHits,
  latRange: [+minLat.toFixed(2), +maxLat.toFixed(2)],
  endS: +car.s.toFixed(0), dist: +t.toFixed(0)
}, null, 1));
