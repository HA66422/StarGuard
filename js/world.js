'use strict';
/* 场景构建：天空、路面、路肩、护栏、看台、龙门架、树木、远山。全部程序化生成。 */
window.World = (function () {
  const T = Track.T, N = T.N, L = T.len, HW = T.half;
  const TAN = i => Math.tan(T.BANK[i]);

  // 中心线 + 横向偏移 → 世界坐标
  function P(i, lat, dy) {
    i = Track.idxWrap(i);
    const y = T.Y[i] + lat * TAN(i) + (dy || 0);
    return [T.X[i] + T.NX[i] * lat, y, T.Z[i] + T.NZ[i] * lat];
  }
  function yawAt(i) { i = Track.idxWrap(i); return Math.atan2(-T.TZ[i], T.TX[i]); }

  /* ---------------- 贴图 ---------------- */
  function cv(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }

  function texAsphalt() {
    const c = cv(256, 256), x = c.getContext('2d');
    x.fillStyle = '#4a4e57'; x.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 4200; i++) {
      const g = 62 + Math.random() * 34;
      x.fillStyle = 'rgba(' + g + ',' + (g + 2) + ',' + (g + 6) + ',0.45)';
      x.fillRect(Math.random() * 256, Math.random() * 256, 1 + Math.random() * 2, 1 + Math.random() * 2);
    }
    // 沥青接缝（很淡）
    x.strokeStyle = 'rgba(30,32,38,0.16)'; x.lineWidth = 1;
    for (let i = 0; i < 4; i++) { x.beginPath(); x.moveTo(0, 64 * i); x.lineTo(256, 64 * i); x.stroke(); }
    // 白色边线（贴图 v 方向对应路宽）
    x.fillStyle = 'rgba(238,240,244,0.92)';
    x.fillRect(0, 4, 256, 5); x.fillRect(0, 247, 256, 5);
    // 中央虚线：一块贴图 = 沿路 36m，4 段 3m 虚线 + 6m 间隔
    const dashW = 256 * (3 / 36);
    for (let k = 0; k < 4; k++) x.fillRect(k * (256 / 4), 126, dashW, 4);
    return c;
  }

  function texGrass() {
    const c = cv(256, 256), x = c.getContext('2d');
    x.fillStyle = '#4e7a3c'; x.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 2600; i++) {
      const g = Math.random();
      x.fillStyle = 'rgba(' + (60 + g * 40) + ',' + (105 + g * 55) + ',' + (50 + g * 30) + ',0.55)';
      const s = 2 + Math.random() * 7;
      x.fillRect(Math.random() * 256, Math.random() * 256, s, s * 0.6);
    }
    return c;
  }

  function texCheck() {
    const c = cv(128, 128), x = c.getContext('2d');
    const n = 8, s = 128 / n;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      x.fillStyle = ((i + j) & 1) ? '#f2f4f8' : '#181a1f';
      x.fillRect(i * s, j * s, s, s);
    }
    return c;
  }

  function texBanner() {
    const c = cv(1024, 128), x = c.getContext('2d');
    const g = x.createLinearGradient(0, 0, 0, 128);
    g.addColorStop(0, '#12233a'); g.addColorStop(1, '#0a1524');
    x.fillStyle = g; x.fillRect(0, 0, 1024, 128);
    // 斜条纹装饰
    x.fillStyle = 'rgba(255,170,40,0.85)';
    for (let i = -128; i < 1024; i += 96) { x.beginPath(); x.moveTo(i, 128); x.lineTo(i + 48, 0); x.lineTo(i + 68, 0); x.lineTo(i + 20, 128); x.fill(); }
    x.fillStyle = 'rgba(8,16,28,0.92)'; x.fillRect(210, 8, 604, 112);
    x.font = 'bold 62px "Microsoft YaHei", "PingFang SC", sans-serif';
    x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillStyle = '#ffd76a'; x.fillText('极 速 环 道', 512, 56);
    x.font = 'bold 22px "Arial", sans-serif';
    x.fillStyle = '#9fd4ff'; x.fillText('A P E X   C I R C U I T', 512, 100);
    return c;
  }

  function texBlob() {
    const c = cv(64, 64), x = c.getContext('2d');
    const g = x.createRadialGradient(32, 32, 2, 32, 32, 31);
    g.addColorStop(0, 'rgba(0,0,0,0.75)');
    g.addColorStop(0.55, 'rgba(0,0,0,0.45)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = g; x.fillRect(0, 0, 64, 64);
    return c;
  }

  /* ---------------- 构建 ---------------- */
  function build() {
    const bLit = MB.create();       // 无贴图的不透明几何
    const bRoad = MB.create();      // 沥青（贴图，沿 s 铺 UV）
    const bSky = MB.create();
    const bCheck = MB.create();     // 起跑线方格
    const bBanner = MB.create();
    const bBlob = MB.create();
    const bFar = MB.create();       // 远山（雾更远）
    const bCloud = MB.create();     // 云（无光照）
    const bLights = [];             // 起跑灯（5 个）

    const rnd = U.mulberry32(20241128);
    const CENTER = (() => { let x = 0, z = 0; for (let i = 0; i < N; i++) { x += T.X[i]; z += T.Z[i]; } return [x / N, z / N]; })();

    /* --- 天空穹顶 --- */
    (function sky() {
      const R = 2300, rings = 9, segs = 24;
      const top = [0.30, 0.53, 0.85], hor = [0.72, 0.83, 0.93];
      for (let r = 0; r < rings; r++) {
        const t0 = r / rings, t1 = (r + 1) / rings;
        const a0 = -0.35 + t0 * (Math.PI / 2 + 0.35), a1 = -0.35 + t1 * (Math.PI / 2 + 0.35);
        for (let s = 0; s < segs; s++) {
          const p0 = s / segs * U.TAU, p1 = (s + 1) / segs * U.TAU;
          const pt = (a, p) => [Math.cos(a) * Math.cos(p) * R, Math.sin(a) * R, Math.cos(a) * Math.sin(p) * R];
          const c0 = U.mix(hor, top, Math.min(1, Math.max(0, (Math.sin(a0) + 0.1) * 1.5)));
          MB.quad(bSky, pt(a0, p0), pt(a0, p1), pt(a1, p1), pt(a1, p0), c0);
        }
      }
      // 太阳
      const d = [0.42, 0.86, 0.28], dl = Math.hypot(d[0], d[1], d[2]);
      const sx = d[0] / dl * 1900, sy = d[1] / dl * 1900, sz = d[2] / dl * 1900;
      const u = [0.8, 0, -0.6], v = [0, 1, 0];
      for (const [rad, col] of [[150, [1, 0.97, 0.86]], [420, [1, 0.95, 0.8]]]) {
        const k = rad === 150 ? 1 : 0.28;
        const c = [col[0] * k + 0.6 * (1 - k), col[1] * k + 0.75 * (1 - k), col[2] * k + 0.88 * (1 - k)];
        MB.quad(bSky,
          [sx + u[0] * rad, sy + v[1] * rad, sz + u[2] * rad],
          [sx - u[0] * rad, sy + v[1] * rad, sz - u[2] * rad],
          [sx - u[0] * rad, sy - v[1] * rad, sz - u[2] * rad],
          [sx + u[0] * rad, sy - v[1] * rad, sz + u[2] * rad], c);
      }
    })();

    /* --- 大地平面 + 田野色块 --- */
    (function ground() {
      const GY = -11.2, S = 7000;
      MB.quad(bLit, [CENTER[0] - S, GY, CENTER[1] - S], [CENTER[0] + S, GY, CENTER[1] - S],
        [CENTER[0] + S, GY, CENTER[1] + S], [CENTER[0] - S, GY, CENTER[1] + S], '#3f6b33');
      // 远处田野：不同深浅的绿色/黄绿色块，打破单调
      for (let k = 0; k < 54; k++) {
        const a = rnd() * U.TAU, d = 480 + rnd() * 1600;
        const x = CENTER[0] + Math.cos(a) * d, z = CENTER[1] + Math.sin(a) * d;
        const w = 70 + rnd() * 180, h = 70 + rnd() * 180;
        const t = rnd();
        const col = t < 0.45 ? U.mix([0.20, 0.36, 0.16], [0.26, 0.44, 0.19], rnd())
          : t < 0.8 ? U.mix([0.34, 0.42, 0.18], [0.46, 0.50, 0.22], rnd())
            : U.mix([0.30, 0.40, 0.30], [0.40, 0.46, 0.34], rnd());
        MB.quad(bLit, [x - w, GY + 0.05, z - h], [x + w, GY + 0.05, z - h],
          [x + w, GY + 0.05, z + h], [x - w, GY + 0.05, z + h], col);
      }
    })();

    /* --- 路面 --- */
    const TILE = 36;  // 贴图沿路长度
    (function road() {
      for (let i = 0; i < N; i += 2) {
        const j = Track.idxWrap(i + 2);
        const u0 = T.S[i] / TILE, u1 = (T.S[i] + 2 * T.step) / TILE;
        const l0 = P(i, HW), r0 = P(i, -HW), l1 = P(j, HW), r1 = P(j, -HW);
        MB.quad(bRoad, l0, l1, r1, r0, '#ffffff', [[u0, 0], [u1, 0], [u1, 1], [u0, 1]]);
      }
    })();

    /* --- 路肩（弯道红白条）与缓冲区 --- */
    (function kerbs() {
      const kw = 1.5;
      for (let i = 0; i < N; i += 2) {
        const k = Math.abs(T.K[i]);
        const R = 1 / Math.max(1e-6, k);
        if (R > 120) continue;
        const j = Track.idxWrap(i + 2);
        const stripe = (Math.floor(T.S[i] / 2.2) & 1) ? '#e8e9ec' : '#cf3b32';
        const side = T.K[i] > 0 ? -1 : 1;   // 弯道外侧
        for (const sgn of [-1, 1]) {
          if (sgn !== side && R > 45) continue;   // 缓弯只做外侧
          const a0 = P(i, sgn * HW, 0.06), a1 = P(i, sgn * (HW + kw), 0.06);
          const b0 = P(j, sgn * HW, 0.06), b1 = P(j, sgn * (HW + kw), 0.06);
          MB.quad(bLit, a0, b0, b1, a1, stripe);
          // 路肩斜坡
          const c0 = P(i, sgn * (HW + kw), 0.06), c1 = P(i, sgn * (HW + kw + 0.9), -0.12);
          const d0 = P(j, sgn * (HW + kw), 0.06), d1 = P(j, sgn * (HW + kw + 0.9), -0.12);
          MB.quad(bLit, c0, d0, d1, c1, '#6b7078');
        }
      }
      // 沙砾缓冲区（高速弯外侧）
      for (let i = 0; i < N; i += 4) {
        const R = 1 / Math.max(1e-6, Math.abs(T.K[i]));
        if (R > 60) continue;
        const j = Track.idxWrap(i + 4);
        const sgn = T.K[i] > 0 ? -1 : 1;
        const a0 = P(i, sgn * (HW + 2.4), -0.05), a1 = P(i, sgn * (HW + 5.4), -0.2);
        const b0 = P(j, sgn * (HW + 2.4), -0.05), b1 = P(j, sgn * (HW + 5.4), -0.2);
        MB.quad(bLit, a0, b0, b1, a1, '#b39a6e');
      }
    })();

    /* --- 草坡（从路肩外缘平滑降到大地平面） --- */
    (function verge() {
      const lats = [7.0, 9.6, 13, 18, 25, 34, 46, 62, 84, 110];
      const GY = -11.2;
      for (let i = 0; i < N; i += 4) {
        const j = Track.idxWrap(i + 4);
        const yAt = (idx, lat) => {
          const f = U.smooth(7.0, 110, Math.abs(lat));
          return U.lerp(T.Y[idx] - 0.05, GY, f);
        };
        for (const sgn of [-1, 1]) {
          for (let q = 0; q < lats.length - 1; q++) {
            const la = lats[q], lb = lats[q + 1];
            const a0 = [T.X[i] + T.NX[i] * sgn * la, yAt(i, la), T.Z[i] + T.NZ[i] * sgn * la];
            const a1 = [T.X[i] + T.NX[i] * sgn * lb, yAt(i, lb), T.Z[i] + T.NZ[i] * sgn * lb];
            const b0 = [T.X[j] + T.NX[j] * sgn * la, yAt(j, la), T.Z[j] + T.NZ[j] * sgn * la];
            const b1 = [T.X[j] + T.NX[j] * sgn * lb, yAt(j, lb), T.Z[j] + T.NZ[j] * sgn * lb];
            const tint = 0.86 + ((i * 7 + q * 13) % 11) / 40;
            MB.quad(bLit, a0, b0, b1, a1, U.shade([0.30, 0.48, 0.22], tint));
          }
        }
      }
    })();

    /* --- 护栏：白色挡墙 + 红条 --- */
    (function barriers() {
      const lat = 12.6, h = 0.85;
      for (let i = 0; i < N; i += 4) {
        const j = Track.idxWrap(i + 4);
        const cIdx = i;
        const col = (Math.floor(T.S[i] / 6) & 1) ? '#eceff4' : '#d8443c';
        for (const sgn of [-1, 1]) {
          const a = P(cIdx, sgn * lat), bb = P(j, sgn * lat);
          const yaw = Math.atan2(-(bb[2] - a[2]), bb[0] - a[0]);
          const mx = (a[0] + bb[0]) / 2, mz = (a[2] + bb[2]) / 2, my = (a[1] + bb[1]) / 2;
          const len = Math.hypot(bb[0] - a[0], bb[2] - a[2]) + 0.1;
          MB.box(bLit, mx, my + h / 2, mz, len, h, 0.35, col, { yaw });
        }
      }
    })();

    /* --- 起点方格线 --- */
    (function startLine() {
      const i0 = Track.idxWrap(-1), i1 = Track.idxWrap(1);
      const a = P(i0, HW, 0.02), b = P(i1, HW, 0.02), c = P(i1, -HW, 0.02), d = P(i0, -HW, 0.02);
      MB.quad(bCheck, a, b, c, d, '#ffffff', [[0, 0], [0, 1], [0.11, 1], [0.11, 0]]);
      // 发车格标记
      for (let g = 0; g < 6; g++) {
        const s = -8 - g * 9;
        const ii = Track.idxWrap(Math.round(s / T.step));
        for (const lat of [2.6, -2.6]) {
          const q = P(ii, lat + (g % 2 ? 1.6 : -1.6), 0.03);
          const q2 = P(Track.idxWrap(ii + 2), lat + (g % 2 ? 1.6 : -1.6), 0.03);
          MB.quad(bCheck, q, q2, P(Track.idxWrap(ii + 2), lat + (g % 2 ? 1.6 : -1.6) + 0.25, 0.03), P(ii, lat + (g % 2 ? 1.6 : -1.6) + 0.25, 0.03), '#ffffff',
            [[0.13, 0.02], [0.13, 0.11], [0.24, 0.11], [0.24, 0.02]]);
        }
      }
    })();

    /* --- 龙门架 + 起跑灯 --- */
    (function gantry() {
      const i = 0, latP = 10.2;
      const yaw = yawAt(i);
      for (const sgn of [-1, 1]) {
        const p = P(i, sgn * latP);
        MB.box(bLit, p[0], p[1] + 4.2, p[2], 0.6, 8.4, 0.6, '#c9ced8', { yaw });
        MB.box(bLit, p[0], p[1] + 0.2, p[2], 1.6, 0.4, 1.6, '#3b4048', { yaw });
      }
      // 横梁
      const pl = P(i, latP), pr = P(i, -latP);
      const mx = (pl[0] + pr[0]) / 2, mz = (pl[2] + pr[2]) / 2, my = (pl[1] + pr[1]) / 2 + 7.4;
      MB.box(bLit, mx, my, mz, 0.5, 1.5, latP * 2 + 0.8, '#20242c', { yaw });
      // 横幅（贴图）
      const t = 1.02;
      const lp = P(i, latP - t), rp = P(i, -latP + t);
      const top = 7.0, bot = 5.4;
      MB.quad(bBanner,
        [lp[0], lp[1] + top, lp[2]], [rp[0], rp[1] + top, rp[2]],
        [rp[0], rp[1] + bot, rp[2]], [lp[0], lp[1] + bot, lp[2]],
        '#ffffff', [[1, 1], [0, 1], [0, 0], [1, 0]]);
      // 起跑灯
      for (let k = 0; k < 5; k++) {
        const lat = (k - 2) * 1.5;
        const p = P(i, lat);
        const m = MB.create();
        MB.box(m, 0, 0, 0, 0.7, 0.7, 0.28, '#331015', {});
        const pos = [p[0], p[1] + 6.05, p[2]];
        bLights.push({ mesh: m, pos, yaw });
      }
    })();

    /* --- 看台 --- */
    (function stand() {
      const i0 = Math.round(30 / T.step), i1 = Math.round(150 / T.step);
      const lat0 = 17.5;
      for (let tier = 0; tier < 5; tier++) {
        const lat = lat0 + tier * 2.4;
        const h = 0.9 + tier * 0.95;
        for (let i = i0; i < i1; i += 6) {
          const j = Math.min(i + 6, i1);
          const a = P(i, lat), b = P(j, lat);
          const yaw = Math.atan2(-(b[2] - a[2]), b[0] - a[0]);
          const mx = (a[0] + b[0]) / 2, mz = (a[2] + b[2]) / 2, my = (a[1] + b[1]) / 2;
          const len = Math.hypot(b[0] - a[0], b[2] - a[2]) + 0.2;
          MB.box(bLit, mx, my + h / 2, mz, len, h, 2.4, '#5b6068', { yaw });
          // 座椅排 + 观众
          if (tier > 0) {
            for (let k = 0; k < 5; k++) {
              if (rnd() < 0.45) continue;
              const f = (k + 0.5) / 5;
              const cx = U.lerp(a[0], b[0], f), cz = U.lerp(a[2], b[2], f);
              const hue = [0.85, 0.2, 0.2, 0.95, 0.85, 0.25, 0.2, 0.45, 0.9][Math.floor(rnd() * 9)];
              const col = [hue, 0.25 + rnd() * 0.5, 0.3 + rnd() * 0.4];
              MB.box(bLit, cx, my + h + 0.5, cz, 0.42, 0.8, 0.42, col, { yaw });
            }
          }
        }
      }
      // 看台顶棚
      for (let i = i0; i < i1; i += 12) {
        const j = Math.min(i + 12, i1);
        const a = P(i, lat0 + 12), b = P(j, lat0 + 12);
        const yaw = Math.atan2(-(b[2] - a[2]), b[0] - a[0]);
        const mx = (a[0] + b[0]) / 2, mz = (a[2] + b[2]) / 2, my = (a[1] + b[1]) / 2;
        MB.box(bLit, mx, my + 6.4, mz, 12.2, 0.35, 6, '#2c3a4d', { yaw });
        MB.box(bLit, mx, my + 5.2, mz + 0, 12.2, 0.2, 0.2, '#8f98a8', { yaw });
      }
    })();

    /* --- 维修区建筑 --- */
    (function pits() {
      const i0 = Math.round(40 / T.step), i1 = Math.round(190 / T.step);
      for (let i = i0; i < i1; i += 14) {
        const j = Math.min(i + 14, i1);
        const a = P(i, -(HW + 16)), b = P(j, -(HW + 16));
        const yaw = Math.atan2(-(b[2] - a[2]), b[0] - a[0]);
        const mx = (a[0] + b[0]) / 2, mz = (a[2] + b[2]) / 2, my = (a[1] + b[1]) / 2;
        MB.box(bLit, mx, my + 3, mz, 14.2, 6, 9, '#d8dde6', { yaw });
        MB.box(bLit, mx, my + 6.1, mz, 14.4, 0.35, 9.4, '#39424f', { yaw });
        MB.box(bLit, mx, my + 1.6, mz + 0, 13, 2.6, 9.2, '#20262e', { yaw });
      }
    })();

    /* --- 树 --- */
    (function trees() {
      let placed = 0;
      for (let t = 0; t < 900 && placed < 190; t++) {
        const s = rnd() * L;
        const i = Math.round(s / T.step) % N;
        const sgn = rnd() < 0.5 ? -1 : 1;
        const lat = sgn * (16 + rnd() * 90);
        const x = T.X[i] + T.NX[i] * lat, z = T.Z[i] + T.NZ[i] * lat;
        // 别挡住看台和维修区
        if (lat > 15 && lat < 34 && s > 20 && s < 200) continue;
        if (lat < -15 && lat > -32 && s > 20 && s < 210) continue;
        const f = U.smooth(9.6, 110, Math.abs(lat));
        const y = U.lerp(T.Y[i] - 0.3, -11.2, f);
        const h = 5 + rnd() * 7;
        const g = 0.55 + rnd() * 0.35;
        MB.cyl(bLit, x, y + h * 0.22, z, 0.28 + h * 0.02, h * 0.45, '#6b5540', { segs: 5, axis: 'y' });
        MB.cyl(bLit, x, y + h * 0.62, z, h * 0.34, h * 0.55, [0.20 * g + 0.11, 0.42 * g + 0.17, 0.15 * g + 0.08], { segs: 6, axis: 'y', r2: 0 });
        MB.cyl(bLit, x, y + h * 0.9, z, h * 0.22, h * 0.4, [0.24 * g + 0.13, 0.48 * g + 0.19, 0.17 * g + 0.09], { segs: 6, axis: 'y', r2: 0 });
        placed++;
      }
      // 灌木
      for (let t = 0; t < 260; t++) {
        const s = rnd() * L, i = Math.round(s / T.step) % N;
        const lat = (rnd() < 0.5 ? -1 : 1) * (13 + rnd() * 24);
        const x = T.X[i] + T.NX[i] * lat, z = T.Z[i] + T.NZ[i] * lat;
        const f = U.smooth(9.6, 110, Math.abs(lat));
        const y = U.lerp(T.Y[i] - 0.3, -11.2, f);
        const r = 0.9 + rnd() * 1.8;
        MB.cyl(bLit, x, y + r * 0.5, z, r, r * 1.1, [0.18 + rnd() * 0.1, 0.32 + rnd() * 0.12, 0.12], { segs: 5, axis: 'y', r2: r * 0.5 });
      }
    })();

    /* --- 远山 --- */
    (function mountains() {
      const R = 1150;
      for (let k = 0; k < 18; k++) {
        const a = k / 18 * U.TAU + rnd() * 0.25;
        const dist = R + rnd() * 800;
        const x = CENTER[0] + Math.cos(a) * dist, z = CENTER[1] + Math.sin(a) * dist;
        const h = 110 + rnd() * 210, rad = 200 + rnd() * 260;
        const col = U.mix([0.52, 0.60, 0.70], [0.62, 0.69, 0.78], rnd());
        MB.cyl(bFar, x, -11.2 + h / 2, z, rad, h, col, { segs: 5 + Math.floor(rnd() * 3), axis: 'y', r2: rad * 0.06 });
        // 山脊第二层，增加层次
        if (rnd() < 0.6) {
          MB.cyl(bFar, x + (rnd() - 0.5) * 300, -11.2 + h * 0.32, z + (rnd() - 0.5) * 300,
            rad * 0.62, h * 0.65, U.mix(col, [0.66, 0.73, 0.82], 0.5), { segs: 5, axis: 'y', r2: rad * 0.04 });
        }
      }
    })();

    /* --- 云（高空扁片，无光照纯白） --- */
    (function clouds() {
      for (let k = 0; k < 30; k++) {
        const a = rnd() * U.TAU, d = 500 + rnd() * 1500;
        const x = CENTER[0] + Math.cos(a) * d, z = CENTER[1] + Math.sin(a) * d;
        const y = 190 + rnd() * 220, r = 55 + rnd() * 110;
        for (let q = 0; q < 4; q++) {
          const rr = r * (0.45 + rnd() * 0.65);
          MB.cyl(bCloud, x + (rnd() - 0.5) * r * 1.9, y + (rnd() - 0.5) * 10, z + (rnd() - 0.5) * r * 1.9,
            rr, rr * 0.3, [1, 1, 1], { segs: 8, axis: 'y', r2: rr * 0.7 });
        }
      }
    })();

    /* --- 影子贴片 --- */
    MB.quad(bBlob, [-2.4, 0, -1.4], [2.4, 0, -1.4], [2.4, 0, 1.4], [-2.4, 0, 1.4], '#ffffff');

    return { bLit, bRoad, bSky, bCheck, bBanner, bBlob, bFar, bCloud, bLights, center: CENTER };
  }

  return { build, texAsphalt, texGrass, texCheck, texBanner, texBlob, P };
})();
