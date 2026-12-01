'use strict';
/* 存档：最快圈 / 圈速榜 / 幽灵车回放 */
window.Ghost = (function () {
  const KEY = 'apex_circuit_v1';
  const mem = {};
  let lsOK = true;

  function lsGet(k) {
    try { return window.localStorage.getItem(k); } catch (e) { lsOK = false; return mem[k] || null; }
  }
  function lsSet(k, v) {
    mem[k] = v;
    try { window.localStorage.setItem(k, v); } catch (e) { lsOK = false; }
  }

  function load() {
    let d = null;
    try { d = JSON.parse(lsGet(KEY) || 'null'); } catch (e) { d = null; }
    if (!d || typeof d !== 'object') d = {};
    if (typeof d.best !== 'number') d.best = 0;
    if (!Array.isArray(d.laps)) d.laps = [];
    if (!d.ghost || !Array.isArray(d.ghost.d) || d.ghost.d.length < 16) d.ghost = null;
    return d;
  }

  function save(d) {
    try { lsSet(KEY, JSON.stringify(d)); } catch (e) { }
  }

  const G = {
    data: null,
    rec: null,
    playing: false,
    isLocal: lsOK,

    init: function () { G.data = load(); return G.data; },

    best: function () { return G.data ? G.data.best : 0; },
    laps: function () { return G.data ? G.data.laps : []; },
    hasGhost: function () { return !!(G.data && G.data.ghost); },
    ghostLap: function () { return G.data && G.data.ghost ? G.data.ghost.lap : 0; },

    /* 提交一圈：返回 {best:bool, ghost:bool, rank:int} */
    submitLap: function (t, samples) {
      const d = G.data || (G.data = load());
      let isBest = d.best === 0 || t < d.best;
      let newGhost = false;
      d.laps.push(+t.toFixed(3));
      d.laps.sort(function (a, b) { return a - b; });
      d.laps = d.laps.slice(0, 10);
      if (isBest) {
        d.best = +t.toFixed(3);
        if (samples && samples.length > 16) {
          d.ghost = { lap: d.best, d: samples };
          newGhost = true;
        }
      }
      save(d);
      return { best: isBest, ghost: newGhost, rank: d.laps.indexOf(+t.toFixed(3)) + 1 };
    },

    clear: function () {
      G.data = { best: 0, laps: [], ghost: null };
      save(G.data);
    },

    /* ---- 回放 ---- */
    sample: function (t, out) {
      const d = G.data;
      if (!d || !d.ghost) return null;
      const arr = d.ghost.d;
      const n = arr.length / 4;
      if (n < 2) return null;
      // 按时间二分
      let lo = 0, hi = n - 1;
      const tt = t * 1000; // 毫秒存储
      while (lo < hi - 1) {
        const mid = (lo + hi) >> 1;
        if (arr[mid * 4] <= tt) lo = mid; else hi = mid;
      }
      const t0 = arr[lo * 4], t1 = arr[hi * 4];
      const f = t1 > t0 ? U.clamp((tt - t0) / (t1 - t0), 0, 1) : 0;
      out = out || {};
      out.x = U.lerp(arr[lo * 4 + 1], arr[hi * 4 + 1], f);
      out.z = U.lerp(arr[lo * 4 + 2], arr[hi * 4 + 2], f);
      out.h = arr[lo * 4 + 3] + U.wrapAngle(arr[hi * 4 + 3] - arr[lo * 4 + 3]) * f;
      return out;
    },

    /* 记录器：每 40ms 采样一次（毫秒, x, z, heading） */
    Rec: function () {
      this.last = -1;
      this.d = [];
      this.t = 0;
    },

    fmt: function (s) {
      if (!s || s <= 0) return '--:--.---';
      const m = Math.floor(s / 60);
      const r = s - m * 60;
      return m + ':' + (r < 10 ? '0' : '') + r.toFixed(3);
    },
    fmtShort: function (s) {
      if (!s || s <= 0) return '--.---';
      return s.toFixed(3);
    }
  };

  G.Rec.prototype.tick = function (t, x, z, h) {
    const ms = t * 1000;
    if (ms - this.last < 40) return;
    this.last = ms;
    this.d.push(Math.round(ms), +x.toFixed(2), +z.toFixed(2), +h.toFixed(3));
  };

  return G;
})();
