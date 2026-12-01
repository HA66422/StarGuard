'use strict';
/* 在 node 里加载 track.js，输出赛道统计 + 供 python 画图的 JSON */
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = process.argv[2] || path.join(__dirname, '..');
const win = { console, Math, Float64Array, Float32Array, Array, Object, String, Number };
win.window = win;
vm.createContext(win);
for (const f of ['util.js', 'track.js']) {
  vm.runInContext(fs.readFileSync(path.join(root, 'js', f), 'utf8'), win, { filename: f });
}
const Track = win.Track, T = Track.T;
const N = T.N;
let len = 0;
for (let i = 0; i < N; i++) len += Math.hypot(T.X[(i + 1) % N] - T.X[i], T.Z[(i + 1) % N] - T.Z[i]);

let minR = 1e9, minRi = 0, maxSlope = 0, selfX = 0;
for (let i = 0; i < N; i++) {
  const R = Math.abs(1 / (T.K[i] || 1e-9));
  if (R < minR) { minR = R; minRi = i; }
  maxSlope = Math.max(maxSlope, Math.abs(T.TY[i]));
}
const step2 = 6;
for (let i = 0; i < N; i += step2) {
  const a = i, b = (i + step2) % N;
  for (let j = i + step2 * 3; j < N; j += step2) {
    const c = j, d = (j + step2) % N;
    if (Math.abs(c - a) < 3 * step2 || Math.abs(c - a) > N - 3 * step2) continue;
    if (segHit(T.X[a], T.Z[a], T.X[b], T.Z[b], T.X[c], T.Z[c], T.X[d], T.Z[d])) selfX++;
  }
}
function segHit(x1, z1, x2, z2, x3, z3, x4, z4) {
  const d = (x2 - x1) * (z4 - z3) - (z2 - z1) * (x4 - x3);
  if (Math.abs(d) < 1e-9) return false;
  const t = ((x3 - x1) * (z4 - z3) - (z3 - z1) * (x4 - x3)) / d;
  const u = ((x3 - x1) * (z2 - z1) - (z3 - z1) * (x2 - x1)) / d;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1;
}

console.log(JSON.stringify({
  points: N, length: +len.toFixed(1), minRadius: +minR.toFixed(1), minRadiusAtS: +T.S[minRi].toFixed(0),
  maxSlopePct: +(maxSlope * 100).toFixed(1), selfCrossings: selfX,
  startK: +T.K[0].toFixed(4), startBankDeg: +(T.BANK[0] * 180 / Math.PI).toFixed(1),
  yMin: +Math.min(...T.Y).toFixed(2), yMax: +Math.max(...T.Y).toFixed(2),
  bankMinDeg: +(Math.min(...T.BANK) * 180 / Math.PI).toFixed(1),
  bankMaxDeg: +(Math.max(...T.BANK) * 180 / Math.PI).toFixed(1),
  offRange: [+Math.min(...T.OFF).toFixed(2), +Math.max(...T.OFF).toFixed(2)]
}, null, 1));

const dump = [];
for (let i = 0; i < N; i++) {
  dump.push([+T.X[i].toFixed(2), +T.Y[i].toFixed(2), +T.Z[i].toFixed(2),
    +T.K[i].toFixed(5), +T.BANK[i].toFixed(4), +T.OFF[i].toFixed(2)]);
}
fs.writeFileSync(path.join(root, 'tools', 'track_spec.json'), JSON.stringify({ len: T.len, half: Track.HALF_W, pts: dump }));
console.log('spec written, len=' + T.len.toFixed(1));
