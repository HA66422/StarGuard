/* 在 node 里校验 glb.js 的解析结果（三角形数/包围盒/颜色） */
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const root = path.join(__dirname, '..');

const win = { console, Math, Float32Array, Uint8Array, Uint32Array, JSON, TextDecoder, DataView, ArrayBuffer, Error };
win.window = win;
win.atob = (b64) => Buffer.from(b64, 'base64').toString('binary');
vm.createContext(win);
vm.runInContext(fs.readFileSync(path.join(root, 'js', 'glb.js'), 'utf8'), win, { filename: 'glb.js' });
const b64 = fs.readFileSync(path.join(root, 'assets', 'car.glb')).toString('base64');
win.__b64 = b64;
const parts = vm.runInContext('GLBModel.parse(__b64)', win);

let totTri = 0;
for (const p of parts) {
  totTri += p.tri;
  let mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
  for (let i = 0; i < p.pos.length; i += 3) {
    for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], p.pos[i + k]); mx[k] = Math.max(mx[k], p.pos[i + k]); }
  }
  // 平均颜色（用来确认 COLOR_0 解码正确）
  let c = [0, 0, 0];
  for (let i = 0; i < p.col.length; i += 4) { c[0] += p.col[i]; c[1] += p.col[i + 1]; c[2] += p.col[i + 2]; }
  const n = p.col.length / 4;
  console.log(p.name.padEnd(8), 'tri', String(p.tri).padStart(5),
    'bbox', mn.map(v => v.toFixed(2)).join(','), '→', mx.map(v => v.toFixed(2)).join(','),
    'avgCol', c.map(v => (v / n).toFixed(3)).join(','));
}
console.log('parts', parts.length, 'total tri', totTri);
