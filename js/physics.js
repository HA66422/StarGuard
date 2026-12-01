'use strict';
/* 街机化车辆动力学：自行车模型 + 轮胎饱和 + 手刹漂移 + 氮气 */
window.CarPhys = (function () {
  const G = 9.81;

  const P = {
    m: 1150, Iz: 1900,
    a: 1.35, b: 1.45,          // 前/后轴到质心
    h: 0.42,                   // 质心高度（载荷转移）
    mu: 1.52,                  // 路面摩擦系数
    cf: 14, cr: 15,            // 侧偏刚度系数（× 法向力）
    power: 9800,               // 最大驱动力
    vmax: 86,                  // 力衰减参考速度
    brake: 16500,
    revPower: 5600,            // 倒车推力
    vrev: 9.5,                 // 倒车极速 m/s（约 34 km/h）
    drag: 0.40,
    roll: 240,                 // 滚阻
    nitroF: 5200,
    downforce: 3.2             // N per (m/s)^2
  };

  /* 车型整体系数（只对玩家生效）：质量 / 动力 / 极速 / 摩擦 */
  const TUNE1 = { mass: 1, power: 1, vmax: 1, mu: 1 };

  function Car(o) {
    o = o || {};
    this.tune = o.tune || null;
    this.x = o.x || 0; this.z = o.z || 0; this.heading = o.heading || 0;
    this.u = 0; this.v = 0; this.r = 0;
    this.steer = 0; this.steerVis = 0;
    this.wheelSpin = 0;
    this.input = { throttle: 0, brake: 0, steer: 0, hand: 0, nitro: 0 };
    this.nitro = 1; this.nitroOn = false; this.nitroUse = 0;
    this.idx = -1; this.s = 0; this.lat = 0; this.y = 0; this.bank = 0;
    this.slip = 0; this.drift = 0; this.driftCharge = 0;
    this.speed = 0; this.wheelSlipFactor = 0;
    this.crash = 0; this.hitWall = 0;
    this.pitch = 0; this.roll = 0;
    this.surface = 'road';
    this.accelLong = 0; this.accelLat = 0;
    this.proj = {};
  }

  Car.prototype.reset = function (x, z, heading) {
    this.x = x; this.z = z; this.heading = heading;
    this.u = 0; this.v = 0; this.r = 0; this.steer = 0; this.steerVis = 0;
    this.nitro = 1; this.idx = -1; this.slip = 0; this.drift = 0;
    this.wheelSpin = 0; this.crash = 0;
  };

  /* 一步积分 */
  Car.prototype.step = function (dt) {
    const inp = this.input;
    if (dt > 0.05) dt = 0.05;
    const sub = dt > 0.022 ? 2 : 1;
    const h = dt / sub;
    for (let k = 0; k < sub; k++) this._sub(h);

    this.speed = Math.hypot(this.u, this.v);
    this.wheelSpin += this.u * dt / 0.36;
    this.steerVis = this.steer;
  };

  Car.prototype._sub = function (dt) {
    const T = this.tune || TUNE1;
    const m = P.m * T.mass, a = P.a, b = P.b, Lw = a + b;
    const spd = Math.abs(this.u);
    const inp = this.input;

    // --- 转向：速度越快舵角越小 ---
    const dmax = U.lerp(0.56, 0.115, U.smooth(0, 62, spd));
    const target = inp.steer * dmax;
    this.steer += (target - this.steer) * Math.min(1, dt * 12);

    // --- 路面 ---
    let grip = 1;
    const surf = Track.project(this.x, this.z, this.idx, this.proj);
    this.idx = surf.i; this.lat = surf.lat; this.s = surf.s;
    const alat = Math.abs(surf.lat);
    if (alat > Track.HALF_W + 1.5) {
      grip = alat > Track.HALF_W + 3 ? 0.62 : 0.82;
      this.surface = 'grass';
    } else this.surface = 'road';

    // --- 氮气 ---
    const wantNitro = inp.nitro > 0 && this.nitro > 0.01 && this.u > 3;
    this.nitroOn = wantNitro;
    if (wantNitro) this.nitro = Math.max(0, this.nitro - dt * 0.30);
    else this.nitro = Math.min(1, this.nitro + dt * 0.03);

    // --- 纵向力 ---
    const vrel = Math.max(0, 1 - Math.pow(Math.max(0, this.u) / (P.vmax * T.vmax), 1.6));
    let Fx = inp.throttle * P.power * T.power * vrel;
    if (wantNitro) Fx += inp.throttle * P.nitroF;
    if (this.surface === 'grass') Fx *= 0.55;

    // 手刹：锁后轮 + 纵向制动
    const handbrake = inp.hand > 0.5;
    let Fbr = 0;
    if (inp.brake > 0) {
      if (this.u > 0.6) {
        // 还在往前：正常刹车
        Fbr = inp.brake * P.brake;
      } else {
        // 已停住或正在倒车：给倒车推力（接近倒车极速时衰减到 0）
        Fbr = inp.brake * P.revPower * Math.max(0, 1 - Math.max(0, -this.u) / P.vrev);
      }
    }
    if (handbrake) Fbr += 4200 * Math.sign(this.u || 1);
    Fx -= Fbr;
    // 阻力
    Fx -= P.drag * this.u * Math.abs(this.u) + P.roll * Math.sign(this.u) * (spd > 0.4 ? 1 : spd / 0.4);

    // --- 法向载荷（含纵向载荷转移 + 下压力）---
    const down = P.downforce * this.u * this.u;
    let FzF = m * G * b / Lw - m * this.accelLong * P.h / Lw + down * 0.45;
    let FzR = m * G * a / Lw + m * this.accelLong * P.h / Lw + down * 0.55;
    FzF = Math.max(600, FzF); FzR = Math.max(600, FzR);

    const muF = P.mu * T.mu * grip, muR = P.mu * T.mu * (handbrake ? 0.52 : 1) * grip;

    // --- 侧偏角 ---
    const usafe = Math.max(2.2, spd);
    const vf = this.v + this.r * a;
    const vr = this.v - this.r * b;
    const af = Math.atan2(vf, usafe) - this.steer * (this.u >= 0 ? 1 : -1);
    const ar = Math.atan2(vr, usafe);

    // 侧偏力：Fy = -C_α * α，饱和到 μ·Fz（侧偏刚度 cf*Fz N/rad）
    const Fyf0 = U.clamp(-P.cf * FzF * af, -muF * FzF, muF * FzF);
    const Fyr0 = U.clamp(-P.cr * FzR * ar, -muR * FzR, muR * FzR);

    // 摩擦圆：纵向力占用一部分抓地
    const totalGrip = muF * FzF + muR * FzR;
    const fxUse = Math.min(0.98, Math.abs(Fx) / (totalGrip + 1));
    const latScale = Math.sqrt(Math.max(0.05, 1 - fxUse * fxUse));
    const Fyf = Fyf0 * latScale, Fyr = Fyr0 * latScale;

    // --- 积分（车体坐标系）---
    const Fy = Fyf * Math.cos(this.steer) + Fyr;
    const Mz = a * Fyf * Math.cos(this.steer) - b * Fyr;

    const uPrev = this.u;
    this.accelLong = Fx / m;
    this.accelLat = Fy / m;

    this.u += (Fx / m + this.r * this.v) * dt;
    this.v += (Fy / m - this.r * this.u) * dt;
    this.r += (Mz / (P.Iz * T.mass)) * dt;

    // 低速稳定性：自动回正侧速
    if (spd < 6) {
      this.v *= 1 - Math.min(1, dt * 6);
      this.r *= 1 - Math.min(1, dt * 6);
    }
    // 偏航阻尼（接近真车转向回正）
    if (!handbrake) this.r *= 1 - Math.min(0.5, dt * (0.6 + spd * 0.02));
    // 侧滑衰减：轮胎侧向力之外的一点\"抓地缓冲\"，避免甩尾过猛
    if (!handbrake) this.v *= 1 - Math.min(0.6, dt * (1.4 + 0.06 * spd));

    // 限幅防止数值爆炸
    this.r = U.clamp(this.r, -3.5, 3.5);
    this.v = U.clamp(this.v, -30, 30);

    // --- 位置积分 ---
    const fx = Math.cos(this.heading), fz = Math.sin(this.heading);
    const rx = -Math.sin(this.heading), rz = Math.cos(this.heading);
    this.x += (this.u * fx + this.v * rx) * dt;
    this.z += (this.u * fz + this.v * rz) * dt;
    this.heading += this.r * dt;
    while (this.heading > Math.PI) this.heading -= U.TAU;
    while (this.heading < -Math.PI) this.heading += U.TAU;

    // --- 撞墙 ---
    const pr = Track.project(this.x, this.z, this.idx, this.proj);
    this.idx = pr.i; this.s = pr.s; this.lat = pr.lat;
    const lim = Track.HALF_W + Track.WALL_OFF - 0.6;
    if (Math.abs(pr.lat) > lim) {
      const sg = Math.sign(pr.lat);
      const over = Math.abs(pr.lat) - lim;
      const nx = Track.T.NX[pr.i] * sg, nz = Track.T.NZ[pr.i] * sg;
      this.x -= nx * over; this.z -= nz * over;
      // 世界速度分解成 法向/切向
      let wvx = this.u * fx + this.v * rx, wvz = this.u * fz + this.v * rz;
      let vn = wvx * nx + wvz * nz;
      let vtx = wvx - nx * vn, vtz = wvz - nz * vn;
      let vt = Math.hypot(vtx, vtz);
      if (vn > 0) {
        const vn0 = vn;
        // 撞击时按法向冲击削掉一部分切向速度（撞得越正，掉速越多）
        if (vt > 1e-4) {
          const drop = Math.min(vt, 0.5 * vn0);
          const k = (vt - drop) / vt;
          vtx *= k; vtz *= k; vt -= drop;
        }
        vn = -vn0 * 0.45;                        // 反弹（吸收 55%）
        this.hitWall = Math.min(1, Math.abs(vn0) / 8 + 0.3);
        this.crash = Math.max(this.crash, this.hitWall);
      }
      // 贴墙持续刮擦：按时间扣速，不按帧砍半 —— 这样贴墙还能倒车/滑行脱困
      if (vt > 1e-4) {
        const drop2 = Math.min(vt, 2.6 * dt);
        const k2 = (vt - drop2) / vt;
        vtx *= k2; vtz *= k2;
      }
      wvx = nx * vn + vtx; wvz = nz * vn + vtz;
      this.u = wvx * fx + wvz * fz;
      this.v = wvx * rx + wvz * rz;
      this.r *= 0.8;
      this.lat = sg * lim;
    }

    // --- 漂移量 ---
    const slipA = Math.atan2(this.v, Math.max(2.0, Math.abs(this.u)));
    this.slip = slipA;
    const drifting = Math.abs(slipA) > 0.10 && Math.abs(this.u) > 9;
    this.drift = U.damp(this.drift, drifting ? Math.min(1, Math.abs(slipA) * 2.4) : 0, 8, dt);
    if (drifting) {
      this.nitro = Math.min(1, this.nitro + dt * 0.16 * Math.min(1, Math.abs(slipA) * 2));
      this.driftCharge = Math.min(1, this.driftCharge + dt * 0.5);
    } else this.driftCharge = Math.max(0, this.driftCharge - dt * 0.6);

    if (this.hitWall > 0) this.hitWall = Math.max(0, this.hitWall - dt * 2.5);
    if (this.crash > 0) this.crash = Math.max(0, this.crash - dt * 1.2);
  };

  /* 视觉姿态：贴合路面 + 加减速俯仰 + 侧倾 */
  Car.prototype.pose = function (dt) {
    const T = Track.T, i = Track.idxWrap(this.idx);
    const tanBank = Math.tan(T.BANK[i]);
    const targetY = T.Y[i] + this.lat * tanBank + T.TY[i] * (this.s - T.S[i]);
    this.y = this.y === 0 ? targetY : U.damp(this.y, targetY, 18, dt);
    const pitchT = -Math.atan(T.TY[i]) * 0 + U.clamp(this.accelLong * 0.010, -0.06, 0.06);
    const rollT = U.clamp(this.accelLat * 0.014, -0.07, 0.07) - tanBank * 0.85;
    this.pitch = U.damp(this.pitch, pitchT, 8, dt);
    this.roll = U.damp(this.roll, rollT, 8, dt);
    // 车头方向的纵向坡度
    this.grade = T.TY[i];
  };

  return Car;
})();
