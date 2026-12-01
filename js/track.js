'use strict';
/* 极速环道 — 赛道几何
   多边形顶点 + 每个弯的圆角半径 → 直道+圆弧自动闭合（与 tools/design_track.py 同一算法）。
   结果重采样成 1m 等弧长点列，并生成高程、倾斜(bank)、赛车线、检查点。 */
window.Track = (function () {
  const TAU = Math.PI * 2;

  // 设计多边形（米，俯视 +z 向下），逆时针
  const POLY = [
    [-150, -150], [160, -150], [235, -115], [255, -40], [225, 5],
    [245, 65], [200, 125], [110, 160], [0, 168], [-95, 125],
    [-60, 60], [-130, 30], [-190, -95]
  ];
  const RADII = [40, 55, 60, 40, 30, 45, 55, 50, 40, 22, 18, 30, 45];

  const HALF_W = 7.0;     // 路面半宽
  const CURB_W = 1.5;     // 路肩宽
  const WALL_OFF = 4.2;   // 护栏距路面边缘
  const STEP = 1.0;       // 采样间距

  /* ---------- 1. 多边形圆角 → 折线（未等距） ---------- */
  function filletRaw() {
    const n = POLY.length, V = [];
    for (let i = 0; i < n; i++) {
      const a = POLY[(i - 1 + n) % n], p = POLY[i], b = POLY[(i + 1) % n];
      let ux = p[0] - a[0], uz = p[1] - a[1]; const ul = Math.hypot(ux, uz) || 1;
      let vx = b[0] - p[0], vz = b[1] - p[1]; const vl = Math.hypot(vx, vz) || 1;
      ux /= ul; uz /= ul; vx /= vl; vz /= vl;
      const phi = Math.atan2(ux * vz - uz * vx, ux * vx + uz * vz);
      let R = RADII[i], t = R * Math.tan(Math.abs(phi) / 2);
      const tmax = 0.46 * Math.min(ul, vl);
      if (t > tmax) { t = tmax; R = t / Math.max(1e-6, Math.tan(Math.abs(phi) / 2)); }
      const entry = [p[0] - ux * t, p[1] - uz * t];
      const exit = [p[0] + vx * t, p[1] + vz * t];
      const wx = vx - ux, wz = vz - uz, wl = Math.hypot(wx, wz) || 1;
      const dist = R / Math.cos(Math.abs(phi) / 2);
      const C = [p[0] + (wx / wl) * dist, p[1] + (wz / wl) * dist];
      const a0 = Math.atan2(entry[1] - C[1], entry[0] - C[0]);
      V.push({ p, phi, R, entry, exit, C, a0 });
    }

    const raw = [];
    let prev = V[n - 1].exit;
    for (let i = 0; i < n; i++) {
      const s = V[i];
      // 直道
      const L = Math.hypot(s.entry[0] - prev[0], s.entry[1] - prev[1]);
      const m = Math.max(1, Math.ceil(L / 1.5));
      for (let k = 1; k <= m; k++) {
        const f = k / m;
        raw.push([prev[0] + (s.entry[0] - prev[0]) * f, prev[1] + (s.entry[1] - prev[1]) * f]);
      }
      // 圆弧
      const arcLen = Math.abs(s.phi) * s.R;
      const ma = Math.max(2, Math.ceil(arcLen / 1.0));
      for (let k = 1; k <= ma; k++) {
        const ang = s.a0 + s.phi * (k / ma);
        raw.push([s.C[0] + s.R * Math.cos(ang), s.C[1] + s.R * Math.sin(ang)]);
      }
      prev = s.exit;
    }
    // 闭合回第一个 exit
    const L0 = Math.hypot(raw[0][0] - prev[0], raw[0][1] - prev[1]);
    const m0 = Math.max(1, Math.ceil(L0 / 1.5));
    for (let k = 1; k <= m0; k++) {
      const f = k / m0;
      raw.push([prev[0] + (raw[0][0] - prev[0]) * f, prev[1] + (raw[0][1] - prev[1]) * f]);
    }
    return raw;
  }

  /* ---------- 2. 等弧长重采样 ---------- */
  function resample(raw) {
    const cum = [0];
    for (let i = 1; i < raw.length; i++) cum.push(cum[i - 1] + Math.hypot(raw[i][0] - raw[i - 1][0], raw[i][1] - raw[i - 1][1]));
    const total = cum[cum.length - 1];
    const N = Math.max(64, Math.round(total / STEP));
    const step = total / N;
    const X = new Float64Array(N), Z = new Float64Array(N);
    let j = 0;
    for (let i = 0; i < N; i++) {
      const target = i * step;
      while (j < cum.length - 2 && cum[j + 1] < target) j++;
      const seg = cum[j + 1] - cum[j] || 1e-9;
      const f = (target - cum[j]) / seg;
      X[i] = raw[j][0] + (raw[j + 1][0] - raw[j][0]) * f;
      Z[i] = raw[j][1] + (raw[j + 1][1] - raw[j][1]) * f;
    }
    return { X, Z, N, step, total: step * N };
  }

  /* ---------- 3. 构建 ---------- */
  function build() {
    const base = resample(filletRaw());
    const N = base.N, L = base.total, step = base.step;
    const X = base.X, Y = new Float64Array(N), Z = base.Z;
    const TX = new Float64Array(N), TZ = new Float64Array(N), TY = new Float64Array(N);
    const NX = new Float64Array(N), NZ = new Float64Array(N);   // 右侧单位向量
    const K = new Float64Array(N);                              // 曲率（>0 表示向 +z 侧转）
    const BANK = new Float64Array(N);                           // 倾斜角，dy/dlat = tan(bank)
    const OFF = new Float64Array(N);                            // 赛车线横向偏移（+ = 右侧）
    const S = new Float64Array(N);
    const H = new Float64Array(N);                              // 高程（未减起点）

    // 高程：周期函数保证首尾闭合
    const elev = u => 3.2 * Math.sin(TAU * u) + 1.4 * Math.sin(2 * TAU * u + 1.0) + 0.7 * Math.sin(3 * TAU * u + 2.2);
    const y0 = elev(0);
    for (let i = 0; i < N; i++) {
      S[i] = i * step;
      H[i] = elev(i / N) - y0;
    }
    for (let i = 0; i < N; i++) Y[i] = H[i];

    // 切线 / 法线 / 曲率（中心差分，闭合）
    const th = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      const a = (i - 1 + N) % N, b = (i + 1) % N;
      let dx = X[b] - X[a], dz = Z[b] - Z[a];
      const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
      TX[i] = dx; TZ[i] = dz;
      th[i] = Math.atan2(dz, dx);
      NX[i] = -dz; NZ[i] = dx;
    }
    for (let i = 0; i < N; i++) {
      const a = (i - 1 + N) % N, b = (i + 1) % N;
      let d = th[b] - th[a];
      while (d > Math.PI) d -= TAU;
      while (d < -Math.PI) d += TAU;
      K[i] = d / (2 * step);
      TY[i] = Math.atan((Y[b] - Y[a]) / (2 * step));
    }
    // 曲率平滑（3 次盒式滤波 ±6m）
    const Ks = new Float64Array(N), w = 6;
    for (let i = 0; i < N; i++) {
      let acc = 0, cnt = 0;
      for (let k = -w; k <= w; k++) { acc += K[(i + k + N) % N]; cnt++; }
      Ks[i] = acc / cnt;
    }
    K.set(Ks);

    // 倾斜：曲率越大越倾斜，外侧抬高
    for (let i = 0; i < N; i++) {
      const R = Math.abs(1 / (K[i] || 1e-6));
      const amt = Math.min(1, Math.max(0, (95 - R) / 70));
      BANK[i] = -Math.sign(K[i] || 1) * 0.105 * amt * amt;
    }
    // 倾斜平滑
    const Bs = new Float64Array(N), bw = 10;
    for (let i = 0; i < N; i++) {
      let acc = 0;
      for (let k = -bw; k <= bw; k++) acc += BANK[(i + k + N) % N];
      Bs[i] = acc / (2 * bw + 1);
    }
    BANK.set(Bs);

    // 赛车线：向弯心偏移（弯心侧 = -sign(K)*右向量… 由中心曲率定义，内侧 = sign(K) 方向）
    const OFF_RAW = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      const R = Math.abs(1 / (K[i] || 1e-6));
      const amt = Math.min(1, Math.max(0, (150 - R) / 110));
      OFF_RAW[i] = Math.sign(K[i] || 1) * amt * (HALF_W - 2.6);
    }
    const OW = 22;
    for (let i = 0; i < N; i++) {
      let acc = 0, ws = 0;
      for (let k = -OW; k <= OW; k++) {
        const wgt = 1 - Math.abs(k) / (OW + 1);
        acc += OFF_RAW[(i + k + N) % N] * wgt; ws += wgt;
      }
      OFF[i] = acc / ws;
    }

    // ---- 把 s=0 对齐到主直道（起跑线）----
    // 找最长的一段 |K|<0.0015 的直道，起跑线放在它开始后 45m
    let bestStart = 0, bestLen = 0, run = 0, runStart = 0;
    for (let i = 0; i < N * 2; i++) {
      const ii = i % N;
      if (Math.abs(K[ii]) < 0.0015) {
        if (run === 0) runStart = i;
        run++;
        if (run > bestLen) { bestLen = run; bestStart = runStart; }
      } else run = 0;
    }
    const rot = (bestStart + 45) % N;
    const shift = a => { const b = new Float64Array(N); for (let i = 0; i < N; i++) b[i] = a[(i + rot) % N]; a.set(b); };
    [X, Y, Z, H, TX, TZ, TY, NX, NZ, K, BANK, OFF].forEach(shift);

    return {
      N, len: L, step, half: HALF_W, curb: CURB_W, wall: WALL_OFF,
      X, Y, Z, TX, TY, TZ, NX, NZ, K, BANK, OFF, S,
      elevAt: u => elev(u) - y0
    };
  }

  /* ---------- 4. 查询 ---------- */
  const T = build();

  function idxWrap(i) { const n = T.N; return ((i % n) + n) % n; }

  // 在 (x,z) 附近找最近中心线点；hint 为上一帧索引，局部搜索 ±26m，明显偏离则全局搜索
  function project(x, z, hint, out) {
    out = out || {};
    let best = -1, bestD = Infinity;
    if (hint >= 0 && hint < T.N) {
      for (let k = -26; k <= 26; k++) {
        const i = idxWrap(hint + k);
        const dx = x - T.X[i], dz = z - T.Z[i];
        const d = dx * dx + dz * dz;
        if (d < bestD) { bestD = d; best = i; }
      }
      if (bestD > 26 * 26) bestD = Infinity;
    }
    if (best < 0 || !isFinite(bestD)) {
      for (let i = 0; i < T.N; i++) {
        const dx = x - T.X[i], dz = z - T.Z[i];
        const d = dx * dx + dz * dz;
        if (d < bestD) { bestD = d; best = i; }
      }
    }
    const i = best;
    const dx = x - T.X[i], dz = z - T.Z[i];
    const lat = dx * T.NX[i] + dz * T.NZ[i];
    const along = dx * T.TX[i] + dz * T.TZ[i];
    out.i = i;
    out.lat = lat;
    out.along = along;
    out.s = T.S[i] + along;
    out.d = Math.sqrt(bestD);
    out.y = T.Y[i] + lat * Math.tan(T.BANK[i]) + T.TY[i] * along;
    out.bank = T.BANK[i];
    return out;
  }

  // 按弧长取样（含插值）
  function at(s, out) {
    out = out || {};
    const L = T.len;
    s = ((s % L) + L) % L;
    const f = s / T.step;
    const i = Math.floor(f) % T.N, j = (i + 1) % T.N, t = f - Math.floor(f);
    out.x = T.X[i] + (T.X[j] - T.X[i]) * t;
    out.y = T.Y[i] + (T.Y[j] - T.Y[i]) * t;
    out.z = T.Z[i] + (T.Z[j] - T.Z[i]) * t;
    out.tx = T.TX[i]; out.ty = T.TY[i]; out.tz = T.TZ[i];
    out.nx = T.NX[i]; out.nz = T.NZ[i];
    out.k = T.K[i];
    out.bank = T.BANK[i];
    out.off = T.OFF[i];
    out.i = i;
    return out;
  }

  // 赛车线上的点（AI 目标）
  function racingPoint(s, extra, out) {
    const p = at(s, out);
    const o = p.off + (extra || 0);
    p.x += p.nx * o; p.z += p.nz * o;
    p.y += Math.tan(p.bank) * o;
    p.lat = o;
    return p;
  }

  return { T, project, at, racingPoint, HALF_W, CURB_W, WALL_OFF, idxWrap };
})();
