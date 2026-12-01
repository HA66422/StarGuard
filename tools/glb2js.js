/* 把 assets/car_<id>.glb 转成 base64 内联的 js 资源（避免 file:// 下的 fetch 被 CORS 拦）
 * 同时把 assets/meta.json（车轮位置/半径）一起写进去。
 * 用法：node tools/glb2js.js
 */
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const assets = path.join(root, 'assets');
const dst = path.join(root, 'js', 'carmodels.js');

const IDS = ['gt', 'wedge', 'hatch', 'muscle'];
const meta = JSON.parse(fs.readFileSync(path.join(assets, 'meta.json'), 'utf8'));

let out = '/* 自动生成：tools/glb2js.js 由 assets/car_*.glb + assets/meta.json 生成，请勿手改 */\n';
out += 'window.CAR_META = ' + JSON.stringify(meta) + ';\n';
out += 'window.CAR_MODELS_GLB = {\n';
let total = 0;
for (const id of IDS) {
  const file = path.join(assets, 'car_' + id + '.glb');
  const buf = fs.readFileSync(file);
  total += buf.length;
  out += '  ' + id + ': "' + buf.toString('base64') + '",\n';
  console.log(id, buf.length, 'bytes');
}
out += '};\n';
fs.writeFileSync(dst, out, 'utf8');
console.log(JSON.stringify({ dst, glbTotal: total, js: out.length, kb: +(out.length / 1024).toFixed(1) }));
