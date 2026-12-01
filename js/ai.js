'use strict';
/* AI 车手：纯追踪转向 + 曲率限速 + 简单避让 */
window.Ai = (function () {
  const p = { x: 0, z: 0, y: 0, tx: 0, tz: 0, bank: 0 };

  function dmaxFor(u) {
    return U.lerp(0.56, 0.115, U.smooth(0, 62, Math.abs(u)));
  }

  function Driver(o) {
    o = o || {};
    this.skill = o.skill == null ? 1 : o.skill;      // 速度信心
    this.mul = 1;                                    // 橡皮筋系数（主循环动态设置）
    this.line = o.line == null ? 0 : o.line;          // 个人行车线偏移
    this.aggr = o.aggr == null ? 1 : o.aggr;
    this.seed = o.seed || 7;
    this.rng = U.mulberry32(this.seed);
    this.t = 0;
    this.wob = this.rng() * 6.283;
    this.ctrl = { throttle: 0, brake: 0, steer: 0, hand: 0, nitro: 0 };
    this.holdHand = 0;
    this.handOn = 0;
    this.handCd = 0;
    this.lastR = 999;
  }

  Driver.prototype.drive = function (car, others, dt) {
    const c = this.ctrl;
    const u = car.u;
    const spd = Math.abs(u);
    const HW = Track.HALF_W;

    /* 视线距离：速度越快看得越远 */
    const look = 11 + Math.max(0, u) * 0.62 + car.drift * 3;
    let lat = this.line + Math.sin(this.t * 0.7 + this.wob) * 0.35;

    /* --- 避让前车 --- */
    let dodge = 0;
    if (others) {
      const fx = Math.cos(car.heading), fz = Math.sin(car.heading);
      const rx = -fz, rz = fx;
      for (let i = 0; i < others.length; i++) {
        const o = others[i];
        if (o === car) continue;
        const dx = o.x - car.x, dz = o.z - car.z;
        const fwd = dx * fx + dz * fz;
        const side = dx * rx + dz * rz;
        if (fwd > 0.5 && fwd < 16 + spd * 0.25 && Math.abs(side) < 3.4) {
          const urgency = 1 - fwd / (16 + spd * 0.25);
          dodge += (side >= 0 ? -1 : 1) * urgency * 3.4;
        }
      }
    }
    dodge = U.clamp(dodge, -4, 4);
    lat = U.clamp(lat + dodge, -(HW - 2.2), (HW - 2.2));

    /* --- 纯追踪：目标点在行车线上 --- */
    Track.racingPoint(car.s + look, lat, p);
    const alpha = U.wrapAngle(Math.atan2(p.z - car.z, p.x - car.x) - car.heading);
    const Ld = Math.max(6, Math.hypot(p.x - car.x, p.z - car.z));
    const delta = Math.atan2(2 * 2.8 * Math.sin(alpha), Ld);
    const dm = dmaxFor(u);
    let steer = U.clamp(delta / dm, -1, 1);
    // 阻尼：抑制来回摆动
    steer = U.clamp(steer - car.r * 0.055 * Math.sign(u || 1), -1, 1);
    c.steer = U.damp(c.steer, steer, 12, dt);

    /* --- 前方曲率 → 目标速度 --- */
    const scanEnd = Math.min(150, 18 + spd * 1.15);
    let vT = 99;
    let tightest = 999;
    for (let d = 4; d < scanEnd; d += 6) {
      const i = Track.idxWrap(Math.round((car.s + d) / Track.T.step));
      const k = Math.abs(Track.T.K[i]);
      const R = 1 / Math.max(1e-4, k);
      if (R < tightest) tightest = R;
      // 弯中允许的速度；越远的弯影响越小
      const w = 1 - d / (scanEnd + 10);
      const vC = Math.sqrt(13.6 * R) * (0.82 + 0.18 * w) * this.aggr;
      if (vC < vT) vT = vC;
    }
    vT *= this.skill * this.mul;
    vT = Math.min(vT, 74);

    /* --- 油门 / 刹车 --- */
    const err = u - vT;
    if (err < -1.2) {
      c.throttle = 1;
      c.brake = 0;
    } else if (err > 1.5) {
      c.throttle = 0;
      c.brake = U.clamp(err / 7, 0.15, 1);
    } else {
      c.throttle = U.clamp(0.55 - err * 0.2, 0, 1);
      c.brake = 0;
    }
    if (u < 0.5 && c.throttle < 0.3) c.throttle = 1;

    /* --- 手刹漂移（只在很紧的弯且速度过剩时） --- */
    if (this.handCd > 0) this.handCd -= dt;
    if (this.handOn > 0) this.handOn -= dt;
    const wantHand = tightest < 34 && err > 3 && spd > 17 && car.driftCharge < 0.2;
    if (wantHand && this.handCd <= 0 && this.handOn <= 0) {
      this.handOn = 0.34; this.handCd = 1.2;
    }
    if (this.handOn > 0) { c.hand = 1; c.brake = Math.min(c.brake, 0.35); }
    else c.hand = 0;

    /* --- 氮气：长直道且油门到底 --- */
    c.nitro = (car.nitro > 0.3 && tightest > 150 && c.throttle > 0.9 && spd > 22) ? 1 : 0;

    this.t += dt;
    return c;
  };

  /* 生成一组实力接近但有差异的 AI */
  function roster(n, seedBase) {
    const out = [];
    for (let i = 0; i < n; i++) {
      const r = U.mulberry32((seedBase || 1234) + i * 977);
      out.push(new Driver({
        skill: 0.955 + r() * 0.075,
        line: (r() - 0.5) * 2.4,
        aggr: 0.92 + r() * 0.14,
        seed: Math.floor(r() * 1e6)
      }));
    }
    return out;
  }

  return { Driver: Driver, roster: roster, dmaxFor: dmaxFor };
})();
