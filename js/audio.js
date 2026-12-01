/* 全部音效由 WebAudio 实时合成，无外部音频文件 */
(function () {
  const A = {
    ctx: null, ready: false, muted: false,
    master: null, engineGain: null, osc1: null, osc2: null, osc3: null,
    engFilter: null, tireGain: null, windGain: null, skidSrc: null,
    noiseBuf: null, lastSkid: 0, rpm: 0, gear: 1
  };

  function noiseBuffer(ctx, sec) {
    const n = Math.floor(ctx.sampleRate * sec);
    const b = ctx.createBuffer(1, n, ctx.sampleRate);
    const d = b.getChannelData(0);
    let last = 0;
    for (let i = 0; i < n; i++) {
      const w = Math.random() * 2 - 1;
      last = (last + 0.02 * w) / 1.02;
      d[i] = last * 3.2;
    }
    return b;
  }

  function loopNoise(ctx, buf) {
    const s = ctx.createBufferSource();
    s.buffer = buf; s.loop = true; s.start(0);
    return s;
  }

  A.init = function () {
    if (A.ready) return true;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    try { A.ctx = new AC(); } catch (e) { return false; }
    const ctx = A.ctx;
    A.master = ctx.createGain(); A.master.gain.value = 0.75;
    A.master.connect(ctx.destination);
    A.noiseBuf = noiseBuffer(ctx, 2.0);

    /* ---------- 引擎 ---------- */
    A.engFilter = ctx.createBiquadFilter();
    A.engFilter.type = 'lowpass'; A.engFilter.frequency.value = 900; A.engFilter.Q.value = 3.5;
    A.engineGain = ctx.createGain(); A.engineGain.gain.value = 0;
    A.engFilter.connect(A.engineGain); A.engineGain.connect(A.master);

    function osc(type, det, gain) {
      const o = ctx.createOscillator(); o.type = type; o.detune.value = det;
      const g = ctx.createGain(); g.gain.value = gain;
      o.connect(g); g.connect(A.engFilter); o.start(0);
      return o;
    }
    A.osc1 = osc('sawtooth', 0, 0.32);
    A.osc2 = osc('square', -1200, 0.16);
    A.osc3 = osc('sawtooth', 1210, 0.13);

    /* ---------- 轮胎尖叫 ---------- */
    const squeal = loopNoise(ctx, A.noiseBuf);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass'; bp.frequency.value = 2400; bp.Q.value = 5.5;
    A.tireGain = ctx.createGain(); A.tireGain.gain.value = 0;
    squeal.connect(bp); bp.connect(A.tireGain); A.tireGain.connect(A.master);
    A.tireFilter = bp;

    /* ---------- 风噪 ---------- */
    const wind = loopNoise(ctx, A.noiseBuf);
    const lpW = ctx.createBiquadFilter();
    lpW.type = 'lowpass'; lpW.frequency.value = 520; lpW.Q.value = 0.7;
    A.windGain = ctx.createGain(); A.windGain.gain.value = 0;
    wind.connect(lpW); lpW.connect(A.windGain); A.windGain.connect(A.master);

    A.ready = true;
    return true;
  };

  A.resume = function () {
    if (A.ctx && A.ctx.state === 'suspended') A.ctx.resume();
  };

  const GEARS = [0, 11, 21, 31, 41, 51, 62, 120];

  /* 每帧：speed m/s, throttle 0..1, drift 0..1, nitro bool, onGrass bool */
  A.update = function (speed, throttle, drift, nitro, onGrass) {
    if (!A.ready) return;
    const t = A.ctx.currentTime;
    /* 伪变速箱：按速度换挡，转速在挡内抬升 */
    let g = 1;
    for (let i = 1; i < GEARS.length - 1; i++) if (speed >= GEARS[i]) g = i + 1;
    const lo = GEARS[g - 1], hi = GEARS[g];
    const inGear = U.clamp((speed - lo) / Math.max(4, hi - lo), 0, 1);
    const gearTop = 0.62 + inGear * 0.38;
    A.gear = speed < 0.4 ? 0 : g;
    const idle = 0.15;
    const rpmN = speed < 0.4 ? idle + throttle * 0.25 : gearTop;
    A.rpm = U.damp(A.rpm, rpmN, 9, 1 / 60);
    const f = 46 + A.rpm * 240;
    A.osc1.frequency.setTargetAtTime(f, t, 0.03);
    A.osc2.frequency.setTargetAtTime(f * 0.5, t, 0.03);
    A.osc3.frequency.setTargetAtTime(f * 1.503, t, 0.03);
    A.engFilter.frequency.setTargetAtTime(420 + A.rpm * 2600 + throttle * 300, t, 0.05);
    const vol = (0.10 + throttle * 0.20 + Math.min(1, speed / 70) * 0.10) * (onGrass ? 0.8 : 1);
    A.engineGain.gain.setTargetAtTime(vol, t, 0.06);

    A.tireGain.gain.setTargetAtTime(Math.min(0.30, drift * 0.30), t, 0.05);
    A.tireFilter.frequency.setTargetAtTime(1900 + drift * 1400 + speed * 8, t, 0.08);
    A.windGain.gain.setTargetAtTime(Math.min(0.14, speed / 90 * 0.14), t, 0.1);
  };

  A.stopEngine = function () {
    if (!A.ready) return;
    const t = A.ctx.currentTime;
    A.engineGain.gain.setTargetAtTime(0, t, 0.1);
    A.tireGain.gain.setTargetAtTime(0, t, 0.1);
    A.windGain.gain.setTargetAtTime(0, t, 0.1);
  };

  A.skid = function () {
    if (!A.ready) return;
    const t = A.ctx.currentTime;
    if (t - A.lastSkid < 0.12) return;
    A.lastSkid = t;
    const ctx = A.ctx;
    const s = ctx.createBufferSource(); s.buffer = A.noiseBuf;
    s.playbackRate.value = 0.7 + Math.random() * 0.6;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass';
    bp.frequency.value = 1500 + Math.random() * 900; bp.Q.value = 3;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.22, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
    s.connect(bp); bp.connect(g); g.connect(A.master);
    s.start(t, Math.random() * 1.2, 0.3);
  };

  A.crash = function (strength) {
    if (!A.ready) return;
    const ctx = A.ctx, t = ctx.currentTime;
    const s = ctx.createBufferSource(); s.buffer = A.noiseBuf;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1400, t);
    lp.frequency.exponentialRampToValueAtTime(160, t + 0.28);
    const g = ctx.createGain();
    const v = U.clamp(strength, 0, 1);
    g.gain.setValueAtTime(0.10 + v * 0.42, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
    s.connect(lp); lp.connect(g); g.connect(A.master);
    s.start(t, 0, 0.32);
    const o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(120, t);
    o.frequency.exponentialRampToValueAtTime(45, t + 0.22);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.25 * (0.3 + v), t);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.26);
    o.connect(og); og.connect(A.master); o.start(t); o.stop(t + 0.3);
  };

  A.nitro = function () {
    if (!A.ready) return;
    const ctx = A.ctx, t = ctx.currentTime;
    const s = ctx.createBufferSource(); s.buffer = A.noiseBuf;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 1.2;
    bp.frequency.setValueAtTime(400, t);
    bp.frequency.exponentialRampToValueAtTime(3600, t + 0.5);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.26, t + 0.08);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.9);
    s.connect(bp); bp.connect(g); g.connect(A.master);
    s.start(t, 0, 1.0);
  };

  A.beep = function (hz, dur, vol) {
    if (!A.ready) return;
    const ctx = A.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(); o.type = 'square';
    o.frequency.value = hz;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol == null ? 0.16 : vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + (dur || 0.18));
    o.connect(g); g.connect(A.master); o.start(t); o.stop(t + (dur || 0.2) + 0.02);
  };

  A.chime = function (up) {
    if (!A.ready) return;
    const ctx = A.ctx;
    const base = up ? [660, 880, 1320] : [520, 392];
    base.forEach(function (f, i) {
      const t = ctx.currentTime + i * 0.09;
      const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = f;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.13, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.42);
      o.connect(g); g.connect(A.master); o.start(t); o.stop(t + 0.45);
    });
  };

  window.Audio2 = A;
})();
