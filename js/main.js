'use strict';
/* 极速环道：主循环 / 比赛逻辑 / 相机 / HUD */
(function () {
  const $ = function (id) { return document.getElementById(id); };
  const VER = 'v1.17';          // 版号（改一次升一次，README 的更新记录与之对应）
  const LAP = 3;
  const L = Track.T.len;
  const HALF_PI = Math.PI * 0.5;

  /* ------------------------------------------------------------------ */
  /* 全局状态                                                           */
  /* ------------------------------------------------------------------ */
  const S = {
    state: 'load',           // load | menu | count | race | done | paused
    t: 0,                    // 比赛时钟（GO 之后计时）
    countT: 0,
    prev: 'menu',
    camMode: 0,
    fps: 60, frame: 0,
    cars: [],
    player: null,
    ghost: null,
    ghostRec: null,
    startYaw: 0,
    shake: 0,
    result: null
  };

  const view = U.m4(), projM = U.m4(), vp = U.m4(), model = U.m4(), tmpA = U.m4(), tmpB = U.m4();
  const camPos = [0, 0, 0], camTgt = [0, 0, 0], camUp = [0, 1, 0];
  const camSmooth = { x: 0, y: 0, z: 0, tx: 0, ty: 0, tz: 0, init: false };
  let W = null, texA = null, texG = null, texC = null, texB = null, texBlob = null;
  let mapCache = null;

  /* ------------------------------------------------------------------ */
  /* 工具                                                               */
  /* ------------------------------------------------------------------ */
  const clamp = U.clamp;

  function fmt(t) { return Ghost.fmt(t); }

  function el(id) { return $(id); }

  function toast(msg, ms) {
    const e = el('toast');
    e.textContent = msg;
    e.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { e.classList.remove('show'); }, ms || 2200);
  }

  function bigMsg(txt, ms) {
    const e = el('msg');
    e.textContent = txt;
    e.classList.add('show');
    clearTimeout(bigMsg._t);
    bigMsg._t = setTimeout(function () { e.classList.remove('show'); }, ms || 900);
  }

  /* ------------------------------------------------------------------ */
  /* 初始化                                                             */
  /* ------------------------------------------------------------------ */
  function boot() {
    try {
      GL.init();
      GL.initProgram();
    } catch (e) {
      el('loadErr').textContent = '无法初始化 WebGL：' + e.message;
      return;
    }
    el('loadTxt').textContent = '正在生成赛道与场景…';
    el('loadBar').style.width = '25%';
    setTimeout(function () {
      try { buildWorld(); } catch (e) {
        el('loadErr').textContent = '场景生成失败：' + e.message + '\n' + (e.stack || '');
        console.error(e); return;
      }
      el('loadBar').style.width = '100%';
      el('loadTxt').textContent = '准备就绪';
      setTimeout(afterLoad, 120);
    }, 40);
  }

  function buildWorld() {
    const t0 = performance.now();
    const raw = World.build();
    const g = function (b) { return GL.mesh(b); };
    W = {
      bLit: g(raw.bLit), bRoad: g(raw.bRoad), bSky: g(raw.bSky),
      bCheck: g(raw.bCheck), bBanner: g(raw.bBanner), bBlob: g(raw.bBlob),
      bFar: g(raw.bFar), bCloud: g(raw.bCloud),
      bLights: raw.bLights.map(function (l) { return { mesh: g(l.mesh), pos: l.pos, yaw: l.yaw }; }),
      center: raw.center
    };
    texA = GL.textureFromCanvas(World.texAsphalt(), true);
    texG = GL.textureFromCanvas(World.texGrass(), true);
    texC = GL.textureFromCanvas(World.texCheck(), false);
    texB = GL.textureFromCanvas(World.texBanner(), false);
    texBlob = GL.textureFromCanvas(World.texBlob(), false);
    buildMap();
    console.log('世界生成耗时 ' + Math.round(performance.now() - t0) + 'ms  tris≈' +
      Math.round((raw.bLit.pos.length + raw.bRoad.pos.length + raw.bSky.pos.length) / 9));
  }

  function afterLoad() {
    el('loading').style.display = 'none';
    Ghost.init();
    setupRace();
    buildPickList();
    refreshMenuRecords();
    setState('menu');
    /* 版号：单一来源，菜单底部 / 页面标题都从这里取 */
    const vl = el('verLine');
    if (vl) vl.textContent = 'APEX CIRCUIT · ' + VER;
    document.title = '极速环道 ' + VER;
    /* ?car=hatch 之类可以直接指定开局车型 */
    try {
      const qc = new URLSearchParams(location.search).get('car');
      if (qc) for (let i = 0; i < CARS.length; i++) if (CARS[i].id === qc) selectCar(i);
    } catch (e) { }
    requestAnimationFrame(frame);
  }

  /* ------------------------------------------------------------------ */
  /* 参赛者                                                             */
  /* ------------------------------------------------------------------ */
  const DRIVERS = [
    { name: '蓝闪电', color: '#2f7be2', accent: '#eef3ff', model: 'wedge', skill: 0.975, aggr: 1.02, line: -0.8 },
    { name: '青蜂', color: '#1fae8c', accent: '#f0fffb', model: 'hatch', skill: 0.955, aggr: 0.98, line: 0.7 },
    { name: '暗夜', color: '#3b3f4a', accent: '#ffb83d', model: 'muscle', skill: 0.935, aggr: 1.05, line: 0.1 },
    { name: '玩家', color: '#e2452f', accent: '#f2f4f8', model: 'gt', player: true }
  ];

  /* ------------------------------------------------------------------ */
  /* 车型表                                                             */
  /* ------------------------------------------------------------------ */
  /* tune 会乘到 physics 的整体系数（质量/动力/极速/摩擦），只作用于玩家   */
  const CARS = [
    {
      id: 'gt', name: 'GT 中置跑车', tag: '均衡',
      desc: '中置后驱设定，动力与抓地最平衡，容错最高。',
      stats: { spd: 0.72, acc: 0.70, grip: 0.80 },
      tune: { mass: 1.00, power: 1.00, vmax: 1.00, mu: 1.00 }
    },
    {
      id: 'wedge', name: '楔形超跑', tag: '极速',
      desc: '车身最低最长，尾速最高；低速转向略钝。',
      stats: { spd: 0.96, acc: 0.80, grip: 0.66 },
      tune: { mass: 0.98, power: 1.03, vmax: 1.10, mu: 0.96 }
    },
    {
      id: 'hatch', name: '掀背钢炮', tag: '灵巧',
      desc: '车短体轻，起步最猛、弯心最灵活，尾速吃亏。',
      stats: { spd: 0.48, acc: 0.95, grip: 0.94 },
      tune: { mass: 0.90, power: 1.13, vmax: 0.90, mu: 1.06 }
    },
    {
      id: 'muscle', name: '老式肌肉车', tag: '扭矩',
      desc: '大排量后驱，出弯推力最凶；车重、转向沉。',
      stats: { spd: 0.84, acc: 0.90, grip: 0.56 },
      tune: { mass: 1.14, power: 1.17, vmax: 1.05, mu: 0.94 }
    }
  ];
  const MODELS = ['wedge', 'hatch', 'muscle', 'gt'];   // AI 原始顺序，玩家默认 gt
  const CAR_KEY = 'apex_car_v1';
  let carIdx = 0;
  try {
    const saved = localStorage.getItem(CAR_KEY);
    if (saved) for (let i = 0; i < CARS.length; i++) if (CARS[i].id === saved) carIdx = i;
  } catch (e) { }

  function playerCarId() { return CARS[carIdx].id; }

  function saveCar() { try { localStorage.setItem(CAR_KEY, playerCarId()); } catch (e) { } }

  /* 玩家选哪台，剩下的三台按原顺序分给 AI —— 赛道上永远是四台不同的车 */
  function assignDriverModels() {
    const pid = playerCarId();
    const others = [];
    for (let i = 0; i < MODELS.length; i++) if (MODELS[i] !== pid) others.push(MODELS[i]);
    let k = 0;
    for (let i = 0; i < DRIVERS.length; i++) {
      DRIVERS[i].model = DRIVERS[i].player ? pid : others[k++];
    }
  }

  function playerTune() {
    const t = CARS[carIdx].tune;
    return { mass: t.mass, power: t.power, vmax: t.vmax, mu: t.mu };
  }

  function barHtml(label, v) {
    return '<div class="cc-b"><span>' + label + '</span><i><b style="width:' +
      Math.round(v * 100) + '%"></b></i></div>';
  }

  function buildPickList() {
    const wrap = el('pickList');
    if (!wrap) return;
    let h = '';
    for (let i = 0; i < CARS.length; i++) {
      const c = CARS[i];
      h += '<div class="carcard' + (i === carIdx ? ' on' : '') + '" data-i="' + i + '">' +
        '<div class="cc-top"><span class="cc-idx">' + (i + 1) + '</span>' +
        '<span class="cc-name">' + c.name + '</span>' +
        '<span class="cc-tag">' + c.tag + '</span></div>' +
        '<div class="cc-desc">' + c.desc + '</div>' +
        '<div class="cc-bars">' + barHtml('极速', c.stats.spd) +
        barHtml('加速', c.stats.acc) + barHtml('抓地', c.stats.grip) + '</div></div>';
    }
    wrap.innerHTML = h;
    const cards = wrap.children;
    for (let i = 0; i < cards.length; i++) {
      cards[i].addEventListener('click', function () { selectCar(parseInt(this.getAttribute('data-i'), 10)); });
    }
  }

  function selectCar(i) {
    i = ((i % CARS.length) + CARS.length) % CARS.length;
    if (i !== carIdx) {
      carIdx = i;
      assignDriverModels();
      const cards = el('pickList').children;
      for (let k = 0; k < cards.length; k++) cards[k].classList.toggle('on', k === carIdx);
      refreshModels();
      saveCar();
      if (window.Audio2) { Audio2.init(); Audio2.resume(); Audio2.beep(480 + i * 95, 0.05, 0.07); }
    }
  }

  /* 菜单里换车：重建四台车的网格（GLB 已缓存，不重传顶点） */
  function refreshModels() {
    for (let i = 0; i < S.cars.length; i++) {
      const c = S.cars[i];
      c.model = makeModel(DRIVERS[i]);
      if (c.isPlayer) c.phys.tune = playerTune();
    }
  }

  function meshCar(raw) {
    return { body: GL.mesh(raw.body), wheel: GL.mesh(raw.wheel), lights: GL.mesh(raw.lights), tail: GL.mesh(raw.tail) };
  }

  /* ---------------- Blender 精模（GLB base64 内联，四款车）---------------- */
  const GLB_CACHE = {};
  function glbParts(id) {
    id = id || 'gt';
    if (GLB_CACHE[id] !== undefined) return GLB_CACHE[id];
    const b64 = window.CAR_MODELS_GLB && window.CAR_MODELS_GLB[id];
    if (!b64 || !window.GLBModel) { GLB_CACHE[id] = null; return null; }
    const raw = GLBModel.parse(b64);
    const map = {};
    for (let i = 0; i < raw.length; i++) {
      const p = raw[i];
      if (p.name === 'accent') {           // 高亮件用纯白顶点色，便于整件染色
        for (let k = 0; k < p.col.length; k++) p.col[k] = 1;
      }
      map[p.name] = GL.mesh(p);
    }
    GLB_CACHE[id] = map;
    return map;
  }

  /* 每个部件怎么画：tint = 1 用车身色、2 用高亮色、3 车灯、4 尾灯 */
  const GLB_PART_LIST = [
    ['body', 1], ['roof', 1], ['bumper', 1], ['accent', 2],
    ['glass', 0], ['trim', 0], ['vent', 0], ['metal', 0],
    ['lamp', 3], ['tail', 4]
  ];

  const DEFAULT_META = {
    wheelX: [1.33, -1.31], wheelY: [0.793, 0.809], wheelZ: 0.352, wheelR: 0.352
  };

  const MODEL_CACHE = {};
  function makeModel(d) {
    const id = d.model || 'gt';
    const ck = id + '|' + d.color + '|' + d.accent;
    if (MODEL_CACHE[ck]) return MODEL_CACHE[ck];
    const parts = glbParts(id);
    if (!parts) return (MODEL_CACHE[ck] = { legacy: meshCar(CarModel.build(d.color, d.accent)) });
    const hex = U.hex(d.color), acc = U.hex(d.accent);
    const meta = (window.CAR_META && window.CAR_META[id]) || DEFAULT_META;
    return (MODEL_CACHE[ck] = {
      id: id, parts: parts, wheel: parts.wheel, meta: meta,
      tintBody: [hex[0] / 0.885, hex[1] / 0.885, hex[2] / 0.885],
      tintAcc: [acc[0], acc[1], acc[2]]
    });
  }

  function makeCars() {
    assignDriverModels();
    S.cars = [];
    S.ghost = null;
    for (let i = 0; i < DRIVERS.length; i++) {
      const d = DRIVERS[i];
      const m = makeModel(d);
      const car = {
        i: i, name: d.name, isPlayer: !!d.player,
        model: m, phys: new CarPhys(),
        ai: d.player ? null : new Ai.Driver({
          skill: d.skill, aggr: d.aggr, line: d.line,
          seed: 17 + i * 31
        }),
        prog: 0, band: -2, prevS: 0, lapT: 0, lapTimes: [], best: 0,
        finished: false, finishT: 0, pos: i + 1,
        wheelSpin: 0, wob: i * 1.7
      };
      if (d.player) car.phys.tune = playerTune();
      S.cars.push(car);
      if (car.isPlayer) S.player = car;
    }
    // 幽灵车
    const gm = makeModel({ color: '#8fd3ff', accent: '#dff4ff' });
    S.ghostMesh = gm;
  }

  function placeGrid() {
    for (let i = 0; i < S.cars.length; i++) {
      const c = S.cars[i];
      const s = -4 - i * 8;
      const lat = (i % 2 ? 3.0 : -3.0);
      const p = Track.at(s);
      const nx = Track.T.NX[p.i], nz = Track.T.NZ[p.i];
      const x = p.x + nx * lat, z = p.z + nz * lat;
      const yaw = Math.atan2(p.tz, p.tx);
      c.phys.reset(x, z, yaw);
      c.phys.idx = -1;
      Track.project(x, z, -1, c.phys.proj);
      c.phys.idx = c.phys.proj.i;
      c.phys.y = c.phys.proj.y;
      c.phys.lat = lat; c.phys.s = c.phys.proj.s;
      c.prevS = c.phys.s;
      c.prog = s - L;
      c.band = Math.floor(c.prog / L);
      c.lapT = 0; c.lapTimes = []; c.best = 0;
      c.finished = false; c.finishT = 0;
      c.wheelSpin = 0;
      c.input = { throttle: 0, brake: 0, steer: 0, hand: 0, nitro: 0 };
    }
  }

  function setupRace() {
    if (!S.cars.length) makeCars();
    placeGrid();
    S.t = 0; S.countT = 0; S.result = null; S.shake = 0;
    S.ghostRec = new Ghost.Rec();
    camSmooth.init = false;
    el('lapTime').textContent = '0:00.000';
    el('bestTime').textContent = '最快圈 ' + (Ghost.best() ? fmt(Ghost.best()) : '--:--.---');
    el('delta').textContent = '';
    el('msg').classList.remove('show');
    el('hud').classList.remove('on');
  }

  function setState(s) {
    S.state = s;
    el('menu').classList.toggle('on', s === 'menu');
    el('pause').classList.toggle('on', s === 'paused');
    el('hud').classList.toggle('on', s === 'race' || s === 'count' || s === 'done');
    if (s === 'race' || s === 'count') el('result').classList.remove('on');
  }

  /* ------------------------------------------------------------------ */
  /* 输入                                                               */
  /* ------------------------------------------------------------------ */
  const keys = {};
  window.addEventListener('keydown', function (e) {
    const k = e.key.toLowerCase();
    if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' ', 'shift'].indexOf(k) >= 0) e.preventDefault();
    if (keys[k]) return;
    keys[k] = 1;
    Audio2.init(); Audio2.resume();

    if (S.state === 'menu') {
      if (k === 'arrowleft' || k === 'a') { selectCar(carIdx - 1); return; }
      if (k === 'arrowright' || k === 'd') { selectCar(carIdx + 1); return; }
      if (k.length === 1 && k >= '1' && k <= String(CARS.length)) { selectCar(parseInt(k, 10) - 1); return; }
    }

    if (k === 'enter') {
      if (S.state === 'menu' || S.state === 'done') startRace();
      else if (S.state === 'paused') togglePause();
    } else if (k === 'escape') {
      if (S.state === 'race' || S.state === 'count') togglePause();
      else if (S.state === 'paused') togglePause();
    } else if (k === 'r') {
      if (S.state !== 'menu') startRace();
    } else if (k === 'c') {
      S.camMode = (S.camMode + 1) % 3;
      toast(['追尾视角', '远景视角', '车头视角'][S.camMode], 1200);
    }
  });
  window.addEventListener('keyup', function (e) { keys[e.key.toLowerCase()] = 0; });
  window.addEventListener('blur', function () { for (const k in keys) keys[k] = 0; });

  function togglePause() {
    if (S.state === 'paused') { setState(S.prev); Audio2.resume(); }
    else { S.prev = S.state; setState('paused'); Audio2.stopEngine(); }
  }

  const PAD = { x: 0, y: 0, a: 0, b: 0, lb: 0, rt: 0, active: false };
  function pollPad() {
    const gps = navigator.getGamepads ? navigator.getGamepads() : [];
    for (let i = 0; i < gps.length; i++) {
      const g = gps[i];
      if (!g) continue;
      PAD.active = true;
      PAD.x = Math.abs(g.axes[0]) > 0.14 ? g.axes[0] : 0;
      PAD.y = Math.abs(g.axes[1]) > 0.1 ? g.axes[1] : 0;
      PAD.rt = g.buttons[7] ? g.buttons[7].value : 0;
      PAD.lb = g.buttons[4] ? g.buttons[4].value : 0;
      PAD.a = g.buttons[0] ? g.buttons[0].value : 0;
      return;
    }
    PAD.active = false;
  }

  function playerInput() {
    const p = S.player.phys;
    const inp = p.input;
    const up = keys['w'] || keys['arrowup'];
    const dn = keys['s'] || keys['arrowdown'];
    const lf = keys['a'] || keys['arrowleft'];
    const rt = keys['d'] || keys['arrowright'];
    let steer = (rt ? 1 : 0) - (lf ? 1 : 0);
    let thr = up ? 1 : 0, brk = dn ? 1 : 0;
    let hand = keys[' '] ? 1 : 0;
    let nitro = keys['shift'] ? 1 : 0;
    if (PAD.active) {
      if (PAD.x !== 0) steer = PAD.x;
      if (PAD.rt > 0.05) thr = Math.max(thr, PAD.rt);
      if (PAD.y > 0.1) brk = Math.max(brk, PAD.y);
      if (PAD.y < -0.1) thr = Math.max(thr, -PAD.y);
      if (PAD.lb > 0.5) hand = 1;
      if (PAD.a > 0.5) nitro = 1;
    }
    inp.steer = steer; inp.throttle = thr; inp.brake = brk;
    inp.hand = hand; inp.nitro = nitro;
    return inp;
  }

  /* ------------------------------------------------------------------ */
  /* 比赛流程                                                           */
  /* ------------------------------------------------------------------ */
  function startRace() {
    Audio2.init(); Audio2.resume();
    setupRace();
    S.cars.forEach(function (c) { c.input = { throttle: 0, brake: 0, steer: 0, hand: 0, nitro: 0 }; });
    setState('count');
    S.countT = 0;
    S.lastCount = -1;
    S.ghostActive = false;
    S.ghostRec = new Ghost.Rec();
  }

  function onLapCross(c, band) {
    // band === -1：越过起点线，开始计时
    if (band === -1) {
      c.lapT = 0;
      return;
    }
    if (band >= 0) {
      const lt = c.lapT;
      c.lapT = 0;
      c.lapTimes.push(lt);
      if (!c.best || lt < c.best) c.best = lt;
      if (band + 1 >= LAP) { c.finished = true; c.finishT = S.t; if (!c.isPlayer) S.resultDirty = true; }

      if (c.isPlayer) {
        // 幽灵车：本圈跑完，若破纪录则上传
        const samples = S.ghostRec ? S.ghostRec.d : null;
        const r = Ghost.submitLap(lt, samples && samples.length > 16 ? samples : null);
        S.ghostRec = new Ghost.Rec();
        if (r.best) {
          bigMsg('新纪录 ' + fmt(lt), 1600);
          Audio2.chime(true);
          el('bestTime').textContent = '最快圈 ' + fmt(lt);
        } else {
          const best = Ghost.best();
          const d = lt - best;
          const e = el('delta');
          e.textContent = (d >= 0 ? '+' : '−') + Math.abs(d).toFixed(2);
          e.className = d >= 0 ? 'pos' : 'neg';
          setTimeout(function () { if (el('delta').textContent) el('delta').textContent = ''; }, 4000);
          toast('第 ' + (band + 2) + ' 圈 ' + fmt(lt), 1800);
        }
        refreshMenuRecords();
        if (band + 1 >= LAP) finishRace();
        else if (band + 2 <= LAP) bigMsg('第 ' + (band + 2) + ' 圈', 1000);
      }
    }
  }

  function finishRace() {
    const p = S.player;
    p.finished = true;
    if (!p.finishT) p.finishT = S.t;
    updateStandings();
    const standings = S.standings.slice();
    const pos = standings.indexOf(p) + 1;
    S.result = { pos: pos, standings: standings, total: p.finishT };
    setTimeout(function () { showResult(pos); el('result').classList.add('on'); }, 900);
    setState('done');
    Audio2.chime(true);
    bigMsg(pos === 1 ? '冠军！' : '第 ' + pos + ' 名', 1800);
  }

  function showResult(pos) {
    const standings = S.standings;
    const tb = el('resTable');
    let html = '<tr><th>名次</th><th>车手</th><th class="num">最快圈</th><th class="num">总时间</th></tr>';
    for (let i = 0; i < standings.length; i++) {
      const c = standings[i];
      const me = c.isPlayer;
      html += '<tr class="' + (me ? 'me' : '') + '"><td>' + (i + 1) + '</td><td>' + c.name + '</td>' +
        '<td class="num">' + (c.best ? fmt(c.best) : '—') + '</td>' +
        '<td class="num">' + (c.finished ? fmt(c.finishT) : '—') + '</td></tr>';
    }
    tb.innerHTML = html;
    el('resTitle').textContent = pos === 1 ? '冠军！' : '第 ' + pos + ' 名';
    const laps = Ghost.laps();
    let rec = '本机最快圈 <b>' + (Ghost.best() ? fmt(Ghost.best()) : '—') + '</b>';
    if (laps.length > 1) rec += ' · 第二 ' + fmt(laps[1]);
    el('resRecords').innerHTML = rec;
  }

  function refreshMenuRecords() {
    const b = Ghost.best(), laps = Ghost.laps();
    let html = b ? '本机最快圈 <b>' + fmt(b) + '</b>' : '还没有圈速记录 —— 跑出你的第一圈';
    if (laps.length > 1) html += '<br>历史最佳：' + laps.slice(0, 5).map(function (t, i) { return (i + 1) + '. ' + fmt(t); }).join(' · ');
    if (b) html += '<br>幽灵车：' + (Ghost.hasGhost() ? '已有（与你最快圈并跑）' : '—');
    el('menuRecords').innerHTML = html;
  }

  /* ------------------------------------------------------------------ */
  /* 单帧更新                                                           */
  /* ------------------------------------------------------------------ */
  function updateCar(c, dt) {
    const p = c.phys;
    if (S.state === 'count') {
      /* 发车格上锁死：倒计时期间不能靠“踩刹车”伪装驻车（低速刹车现在是倒车推力） */
      p.input.throttle = 0; p.input.brake = 0; p.input.steer = 0;
      p.input.nitro = 0; p.input.hand = 0;
      p.u = 0; p.v = 0; p.r = 0; p.speed = 0;
    } else if (c.isPlayer) {
      if (!c.ai) playerInput();
      else c.ai.drive(p, S.cars.map(function (x) { return x.phys; }), dt) && applyCtrl(p, c.ai.ctrl);
    } else if (c.ai) {
      const others = [];
      for (let i = 0; i < S.cars.length; i++) if (S.cars[i] !== c) others.push(S.cars[i].phys);
      c.ai.mul = rubberBand(c.prog - S.player.prog);
      c.ai.drive(p, others, dt);
      applyCtrl(p, c.ai.ctrl);
    }
    const prevCrash = p.crash;
    p.step(dt);
    p.pose(dt);
    c.wheelSpin += p.u * dt / 0.36;
    if (p.crash > prevCrash + 0.05 && (c.isPlayer || dist2(c, S.player) < 2500)) {
      const v = Math.hypot(p.u, p.v);
      Audio2.crash(clamp(v / 22, 0.1, 1));
      if (c.isPlayer) { S.shake = Math.max(S.shake, clamp(v / 18, 0.2, 1)); }
    }

    /* 进度 & 圈数 */
    let ds = p.s - c.prevS;
    if (ds > L / 2) ds -= L;
    if (ds < -L / 2) ds += L;
    c.prevS = p.s;
    c.prog += ds;
    if (Math.abs(ds) > 8 && S.trace && S.trace.length < 40) S.trace.push(['jump', c.name, +S.t.toFixed(2), +ds.toFixed(1), +p.s.toFixed(1), +p.lat.toFixed(1)]);
    const band = Math.floor(c.prog / L);
    if (band !== c.band) {
      if (S.trace && S.trace.length < 40) S.trace.push(['band', c.name, +S.t.toFixed(2), c.band, band, +c.prog.toFixed(1), +p.s.toFixed(1)]);
      if (band > c.band) {
        for (let k = c.band + 1; k <= band; k++) onLapCross(c, k);
      } else { c.band = band; }
      c.band = band;
    }
    if (c.band >= -1 && !c.finished) c.lapT += dt;
  }

  function applyCtrl(p, c) {
    p.input.throttle = c.throttle; p.input.brake = c.brake;
    p.input.steer = c.steer; p.input.hand = c.hand; p.input.nitro = c.nitro;
  }

  /* 橡皮筋：领先太多就收油，落后太多就拼一点，保持同场竞技的紧张感 */
  function rubberBand(gap) {
    if (S.player.finished) return 1;
    if (gap > 70) return 1 - Math.min(0.075, (gap - 70) / 800 * 0.075);
    if (gap < -70) return 1 + Math.min(0.045, (-gap - 70) / 800 * 0.045);
    return 1;
  }

  function dist2(a, b) {
    const dx = a.phys.x - b.phys.x, dz = a.phys.z - b.phys.z;
    return dx * dx + dz * dz;
  }

  /* 车与车的碰撞                                                        */
  function collideCars() {
    const n = S.cars.length;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const a = S.cars[i].phys, b = S.cars[j].phys;
        let dx = b.x - a.x, dz = b.z - a.z;
        let d = Math.hypot(dx, dz);
        if (d < 0.001) { dx = 1; dz = 0; d = 1; }
        const R = 2.5;
        if (d < R) {
          const ov = (R - d) * 0.5;
          const nx = dx / d, nz = dz / d;
          a.x -= nx * ov; a.z -= nz * ov;
          b.x += nx * ov; b.z += nz * ov;
          const relV = Math.abs((a.u - b.u));
          if (relV > 3) Audio2.crash(clamp(relV / 26, 0.05, 0.6));
          a.u *= 0.985; b.u *= 0.985;
          a.crash = Math.max(a.crash, clamp(relV / 20, 0, 0.6));
          b.crash = Math.max(b.crash, clamp(relV / 20, 0, 0.6));
          if ((S.cars[i].isPlayer || S.cars[j].isPlayer)) S.shake = Math.max(S.shake, clamp(relV / 30, 0, 0.5));
        }
      }
    }
  }

  function updateStandings() {
    const arr = S.cars.slice().sort(function (a, b) {
      if (a.finished !== b.finished) return a.finished ? -1 : 1;
      if (a.finished && b.finished) return a.finishT - b.finishT;
      return b.prog - a.prog;
    });
    for (let i = 0; i < arr.length; i++) arr[i].pos = i + 1;
    S.standings = arr;
  }

  /* ------------------------------------------------------------------ */
  /* 相机                                                               */
  /* ------------------------------------------------------------------ */
  function updateCamera(dt) {
    const p = S.player.phys;
    const spd = Math.abs(p.u);
    const k = 1 - Math.pow(0.0016, dt);   // 平滑系数
    let ex, ey, ez, tx, ty, tz, fov;

    const fx = Math.cos(p.heading), fz = Math.sin(p.heading);
    if (S.camMode === 2) {
      ex = p.x + fx * 0.15; ey = p.y + 1.16; ez = p.z + fz * 0.15;
      tx = p.x + fx * 30; ty = p.y + 1.3; tz = p.z + fz * 30;
      fov = 68 + spd * 0.30;
      camSmooth.init = false;
    } else {
      const far = S.camMode === 1;
      const back = (far ? 10.5 : 6.6) + spd * (far ? 0.075 : 0.045);
      const up = (far ? 4.4 : 2.55) + spd * 0.012;
      ex = p.x - fx * back; ey = p.y + up; ez = p.z - fz * back;
      tx = p.x + fx * 12; ty = p.y + 1.15; tz = p.z + fz * 12;
      fov = 62 + spd * 0.26;
    }
    fov = clamp(fov, 58, 92);
    S.fov = fov;

    if (!camSmooth.init) {
      camSmooth.x = ex; camSmooth.y = ey; camSmooth.z = ez;
      camSmooth.tx = tx; camSmooth.ty = ty; camSmooth.tz = tz;
      camSmooth.init = true;
    } else {
      camSmooth.x += (ex - camSmooth.x) * k;
      camSmooth.y += (ey - camSmooth.y) * k;
      camSmooth.z += (ez - camSmooth.z) * k;
      const kt = 1 - Math.pow(0.0009, dt);
      camSmooth.tx += (tx - camSmooth.tx) * kt;
      camSmooth.ty += (ty - camSmooth.ty) * kt;
      camSmooth.tz += (tz - camSmooth.tz) * kt;
    }

    let sx = 0, sy = 0, sz = 0;
    if (S.shake > 0.001) {
      const a = S.shake * 0.35;
      sx = (Math.random() - 0.5) * a; sy = (Math.random() - 0.5) * a; sz = (Math.random() - 0.5) * a;
      S.shake *= Math.pow(0.02, dt);
    }
    camPos[0] = camSmooth.x + sx; camPos[1] = camSmooth.y + sy; camPos[2] = camSmooth.z + sz;
    camTgt[0] = camSmooth.tx; camTgt[1] = camSmooth.ty; camTgt[2] = camSmooth.tz;
    if (S.camMode === 2) {
      camTgt[0] += (Math.random() - 0.5) * S.shake; camTgt[2] += (Math.random() - 0.5) * S.shake;
    }

    /* 不要钻进地面 */
    const pr = Track.project(camPos[0], camPos[2], S.player.phys.idx, {});
    if (camPos[1] < pr.y + 0.7) camPos[1] = pr.y + 0.7;
  }

  /* ------------------------------------------------------------------ */
  /* 渲染                                                               */
  /* ------------------------------------------------------------------ */
  function carMatrix(out, p) {
    return U.trs(out, p.x, p.y, p.z, -p.heading, p.roll, p.pitch, 1, 1, 1);
  }

  function drawCar(car, mtx) {
    const m = car.model, p = car.phys;
    const dark = p.input && p.input.brake > 0.5;
    const steer = p.steerVis || p.steer;

    if (m.legacy) {
      const L = m.legacy;
      GL.draw(L.body, mtx, { useFog: 1 });
      const w0 = [[1.32, 0.36, 0.83, 1], [1.32, 0.36, -0.83, 1], [-1.30, 0.36, 0.83, 0], [-1.30, 0.36, -0.83, 0]];
      for (let i = 0; i < 4; i++) {
        const q = w0[i];
        U.trs(tmpA, q[0], q[1], q[2], q[3] ? steer : 0, 0, car.wheelSpin, 1, 1, 1);
        U.mul(tmpB, mtx, tmpA);
        GL.draw(L.wheel, tmpB, { useFog: 1 });
      }
      GL.draw(L.lights, mtx, { useFog: 1, emissive: [0.55, 0.5, 0.35] });
      GL.draw(L.tail, mtx, { useFog: 1, emissive: [0.9 + (dark ? 0.6 : 0), 0.16 * (dark ? 1 : 0), 0.06] });
      return;
    }

    const P = m.parts;
    for (let i = 0; i < GLB_PART_LIST.length; i++) {
      const nm = GLB_PART_LIST[i][0], kind = GLB_PART_LIST[i][1];
      const mesh = P[nm];
      if (!mesh) continue;
      if (kind === 1) GL.draw(mesh, mtx, { useFog: 1, tint: m.tintBody });
      else if (kind === 2) GL.draw(mesh, mtx, { useFog: 1, tint: m.tintAcc });
      else if (kind === 3) GL.draw(mesh, mtx, { useFog: 1, emissive: [0.30, 0.29, 0.22] });
      else if (kind === 4) GL.draw(mesh, mtx, { useFog: 1, emissive: dark ? [0.95, 0.22, 0.13] : [0.42, 0.05, 0.03] });
      else GL.draw(mesh, mtx, { useFog: 1 });
    }
    // 车轮（位置/半径按车型不同；wheelY 可以是数字或 [前轴, 后轴]）
    const mt = m.meta || DEFAULT_META;
    const wx = mt.wheelX, wz = mt.wheelZ;
    const wyF = Array.isArray(mt.wheelY) ? mt.wheelY[0] : mt.wheelY;
    const wyR = Array.isArray(mt.wheelY) ? mt.wheelY[1] : mt.wheelY;
    const w = [[wx[0], wz, wyF, 1], [wx[0], wz, -wyF, 1], [wx[1], wz, wyR, 0], [wx[1], wz, -wyR, 0]];
    for (let i = 0; i < 4; i++) {
      const q = w[i];
      U.trs(tmpA, q[0], q[1], q[2], q[3] ? steer : 0, 0, car.wheelSpin, 1, 1, 1);
      U.mul(tmpB, mtx, tmpA);
      GL.draw(m.wheel, tmpB, { useFog: 1 });
    }
  }

  function render(dt) {
    const gl = GL.gl;
    const r = GL.resize();
    gl.viewport(0, 0, r.w, r.h);
    gl.clearColor(0.70, 0.80, 0.90, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    const aspect = r.w / Math.max(1, r.h);
    U.perspective(projM, (S.fov || 64) * Math.PI / 180, aspect, 0.35, 1500);
    U.lookAt(view, camPos, camTgt, camUp);
    U.mul(vp, projM, view);

    GL.begin(vp);
    GL.setState({ cam: camPos });

    /* 天空 */
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    U.trs(model, camPos[0], 0, camPos[2], 0, 0, 0, 1, 1, 1);
    GL.draw(W.bSky, model, { useFog: 0, unlit: 1, alpha: 1 });
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);

    /* 路面 */
    GL.draw(W.bRoad, null, { useTex: 1, tex: texA, useFog: 1 });

    /* 场景 */
    if (!S.hideLit) GL.draw(W.bLit, null, { useFog: 1 });

    /* 远山（无光照纯色剪影 + 更远雾，层次干净） */
    GL.draw(W.bFar, null, { useFog: 1, unlit: 1, fogNear: 380, fogFar: 2300 });

    /* 云（无光照 + 半透明，不写深度） */
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    if (!S.hideCloud) GL.draw(W.bCloud, null, { useFog: 1, unlit: 1, alpha: 0.9, fogNear: 900, fogFar: 3400 });
    gl.depthMask(true);
    gl.disable(gl.BLEND);

    /* 起点方格 */
    GL.draw(W.bCheck, null, { useTex: 1, tex: texC, useFog: 1, texAlpha: 0 });

    /* 龙门架横梁 */
    GL.draw(W.bBanner, null, { useTex: 1, tex: texB, useFog: 1 });

    /* 起跑灯 */
    const lightsOn = (S.state === 'count') ? Math.floor(S.countT / 0.9) : 99;
    for (let i = 0; i < W.bLights.length; i++) {
      const lt = W.bLights[i];
      const on = (i < lightsOn && S.state !== 'race') || (S.state === 'count' && lightsOn >= 5);
      const em = on ? [1.0, 0.16, 0.1] : [0.06, 0.01, 0.01];
      U.trs(model, lt.pos[0], lt.pos[1], lt.pos[2], -lt.yaw, 0, 0, 1, 1, 1);
      GL.draw(lt.mesh, model, { useFog: 1, unlit: 1, emissive: em });
    }

    /* 影子 */
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    for (let i = 0; i < S.cars.length; i++) {
      const p = S.cars[i].phys;
      U.trs(model, p.x, p.y + 0.035, p.z, -p.heading, 0, 0, 1, 1, 1);
      GL.draw(W.bBlob, model, { useFog: 1, unlit: 1, useTex: 1, tex: texBlob, texAlpha: 1, alpha: 0.75 });
    }
    gl.depthMask(true);

    /* 幽灵车 */
    if (S.ghostActive && S.ghostPos) {
      gl.depthMask(false);
      U.trs(model, S.ghostPos.x, S.ghostPos.y || 0, S.ghostPos.z, -S.ghostPos.h, 0, 0, 1, 1, 1);
      const gm = S.ghostMesh;
      if (gm.legacy) {
        GL.draw(gm.legacy.body, model, { useFog: 1, unlit: 1, alpha: 0.34 });
      } else {
        GL.draw(gm.parts.body, model, { useFog: 1, unlit: 1, alpha: 0.34, tint: gm.tintBody });
        GL.draw(gm.parts.glass, model, { useFog: 1, unlit: 1, alpha: 0.34 });
      }
      gl.depthMask(true);
      S.ghostDrawn = true;
    }
    gl.disable(gl.BLEND);

    /* 车辆 */
    for (let i = S.cars.length - 1; i >= 0; i--) {
      const c = S.cars[i];
      const dx = c.phys.x - camPos[0], dz = c.phys.z - camPos[2], dy = c.phys.y - camPos[1];
      if (dx * dx + dz * dz + dy * dy < 6.5) continue;   // 相机在车内，跳过避免挡住视线
      carMatrix(model, c.phys);
      drawCar(c, model);
    }
  }

  /* ------------------------------------------------------------------ */
  /* HUD                                                                */
  /* ------------------------------------------------------------------ */
  function hud() {
    const p = S.player.phys;
    const kmh = Math.round(Math.abs(p.u) * 3.6);
    el('spd').innerHTML = kmh + '<small>km/h</small>';
    const g = kmh < 2 ? 'N' : String(clamp(Math.ceil(kmh / 42), 1, 6));
    el('gear').textContent = p.u < -0.5 ? 'R' : g;
    const nb = el('nitroBar');
    nb.style.width = (p.nitro * 100).toFixed(0) + '%';
    nb.classList.toggle('hot', p.nitroOn);

    const c = S.player;
    el('lapTime').textContent = fmt(c.lapT);
    el('lap').textContent = clamp(c.band + 2, 1, LAP) + '/' + LAP;
    el('pos').textContent = (c.pos || 4) + '/' + S.cars.length;
    drawMap();
  }

  function buildMap() {
    const size = 190, pad = 16;
    const cv = document.createElement('canvas');
    cv.width = size; cv.height = size;
    const x = cv.getContext('2d');
    let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
    const T = Track.T;
    for (let i = 0; i < T.N; i++) {
      minX = Math.min(minX, T.X[i]); maxX = Math.max(maxX, T.X[i]);
      minZ = Math.min(minZ, T.Z[i]); maxZ = Math.max(maxZ, T.Z[i]);
    }
    const sc = (size - pad * 2) / Math.max(maxX - minX, maxZ - minZ);
    const ox = pad - minX * sc + ((maxX - minX) * sc < size - pad * 2 ? ((size - pad * 2) - (maxX - minX) * sc) / 2 : 0);
    const oz = pad - minZ * sc + ((maxZ - minZ) * sc < size - pad * 2 ? ((size - pad * 2) - (maxZ - minZ) * sc) / 2 : 0);
    mapCache = { cv: cv, sc: sc, ox: ox, oz: oz };
    function mx(x) { return x * sc + ox; }
    function mz(z) { return z * sc + oz; }
    mapCache.mx = mx; mapCache.mz = mz;
    x.clearRect(0, 0, size, size);
    x.fillStyle = 'rgba(8,13,22,0.55)';
    x.beginPath(); x.arc(size / 2, size / 2, size / 2 - 2, 0, Math.PI * 2); x.fill();
    x.strokeStyle = 'rgba(255,255,255,0.10)'; x.lineWidth = 1;
    x.beginPath(); x.arc(size / 2, size / 2, size / 2 - 2, 0, Math.PI * 2); x.stroke();
    // 赛道
    x.beginPath();
    for (let i = 0; i <= T.N; i += 6) {
      const k = i % T.N;
      const px = mx(T.X[k]), pz = mz(T.Z[k]);
      if (i === 0) x.moveTo(px, pz); else x.lineTo(px, pz);
    }
    x.closePath();
    x.strokeStyle = 'rgba(180,205,235,0.55)'; x.lineWidth = 5; x.stroke();
    x.strokeStyle = 'rgba(255,255,255,0.9)'; x.lineWidth = 1.4; x.stroke();
    // 起点
    const s0 = Track.at(0);
    x.beginPath();
    x.moveTo(mx(s0.x + s0.nx * 9), mz(s0.z + s0.nz * 9));
    x.lineTo(mx(s0.x - s0.nx * 9), mz(s0.z - s0.nz * 9));
    x.strokeStyle = '#ffb040'; x.lineWidth = 2.4; x.stroke();
  }

  function drawMap() {
    const cv = el('map');
    const g = cv.getContext('2d');
    g.clearRect(0, 0, cv.width, cv.height);
    g.drawImage(mapCache.cv, 0, 0);
    const mx = mapCache.mx, mz = mapCache.mz;
    for (let i = S.cars.length - 1; i >= 0; i--) {
      const c = S.cars[i];
      const x = mx(c.phys.x), z = mz(c.phys.z);
      g.beginPath();
      g.arc(x, z, c.isPlayer ? 4.6 : 3.4, 0, Math.PI * 2);
      g.fillStyle = c.isPlayer ? '#ffb040' : DRIVERS[i].color;
      g.fill();
      g.lineWidth = 1.4; g.strokeStyle = 'rgba(0,0,0,0.6)'; g.stroke();
    }
  }

  /* ------------------------------------------------------------------ */
  /* 主循环                                                             */
  /* ------------------------------------------------------------------ */
  let lastT = 0;

  function frame(ts) {
    requestAnimationFrame(frame);
    if (window.__freeze) {
      if (S.state !== 'menu') updateCamera(1 / 30);
      render(1 / 60);
      return;
    }
    let dt = (ts - lastT) / 1000;
    lastT = ts;
    if (!(dt > 0)) dt = 1 / 60;
    dt = Math.min(dt, 0.1);
    S.fps = S.fps * 0.92 + (1 / Math.max(0.0005, dt)) * 0.08;
    tick(dt);
  }

  function tick(dt) {
    const st = S.state;
    if (st === 'count') {
      S.countT += dt;
      const n = Math.floor(S.countT / 0.9);
      if (n !== S.lastCount && n <= 3) {
        S.lastCount = n;
        if (n < 3) { bigMsg(String(3 - n), 700); Audio2.beep(660, 0.16, 0.12); }
      }
      if (S.countT >= 3.0) {
        bigMsg('GO!', 800);
        Audio2.beep(990, 0.4, 0.18);
        Audio2.chime(true);
        setState('race');
        S.t = 0;
      }
      updateWorldSim(dt);
    } else if (st === 'race') {
      S.t += dt;
      updateWorldSim(dt);
      updateStandings();
      hud();
    } else if (st === 'done') {
      /* 玩家已冲线：让还在跑的 AI 继续跑完，实时补齐结算表 */
      for (let i = 0; i < S.cars.length; i++) {
        const c = S.cars[i];
        if (!c.isPlayer && !c.finished) updateCar(c, dt);
      }
      updateStandings();
      if (S.resultDirty) {
        S.resultDirty = false;
        if (el('result').classList.contains('on')) showResult(S.standings.indexOf(S.player) + 1);
      }
      updateCamera(dt);
    }

    if (st === 'race' || st === 'count' || st === 'done' || st === 'menu') {
      updateCamera(st === 'menu' ? 0.016 : dt);
      if (st === 'menu') idleOrbit(dt);
      render(dt);
    }
  }

  let orbitA = 0.60;                 // 起始角度在车头右前方，第一眼是前 3/4
  const orbitLock = (function () {
    const v = new URLSearchParams(location.search).get('orbit');
    if (v === null) return null;
    const n = parseFloat(v);
    if (!isFinite(n)) return null;
    orbitA = n;
    return n;
  })();
  function idleOrbit(dt) {
    if (orbitLock === null) orbitA += dt * 0.10;
    const p = S.player.phys;
    const r = 8.2;
    const cx = p.x + Math.cos(orbitA) * r;
    const cz = p.z + Math.sin(orbitA) * r;
    const cy = p.y + 2.45 + Math.sin(orbitA * 0.7) * 0.42;
    // 相机看车，但视线目标往车的左侧偏 —— 车因此出现在画面右侧，给左边菜单留位
    let dx = p.x - cx, dz = p.z - cz;
    const inv = 1 / Math.max(0.001, Math.hypot(dx, dz));
    dx *= inv; dz *= inv;
    const rx = -dz, rz = dx;              // 屏幕右方向
    const off = 2.35;
    camPos[0] = cx; camPos[1] = cy; camPos[2] = cz;
    camTgt[0] = p.x - rx * off;
    camTgt[1] = p.y + 0.86;
    camTgt[2] = p.z - rz * off;
    S.fov = 58;
  }

  function updateWorldSim(dt) {
    if (dt <= 0) return;
    const p = S.player;
    for (let i = 0; i < S.cars.length; i++) updateCar(S.cars[i], dt);
    collideCars();

    /* 幽灵车播放 */
    if (Ghost.hasGhost() && p.band >= -1 && !p.finished) {
      S.ghostActive = true;
      const gp = Ghost.sample(p.lapT, S.ghostPos || (S.ghostPos = {}));
      if (gp) {
        const pr = Track.project(gp.x, gp.z, S.ghostHint || -1, {});
        S.ghostHint = pr.i;
        S.ghostPos.y = pr.y;
      }
    } else S.ghostActive = false;

    /* 幽灵车录制 */
    if (S.ghostRec && p.band >= -1 && !p.finished) {
      S.ghostRec.tick(p.lapT, p.phys.x, p.phys.z, p.phys.heading);
    }

    /* 音效 */
    if (S.state === 'race') {
      const ph = S.player.phys;
      Audio2.update(Math.abs(ph.u), ph.input.throttle, ph.drift, ph.nitroOn, ph.surface === 'grass');
      if (ph.drift > 0.35) Audio2.skid();
      if (ph.hitWall > 0.25 && !ph._skid) { ph._skid = 1; }
    }
  }

  /* ------------------------------------------------------------------ */
  /* 自测钩子（无头截图用）                                              */
  /* ------------------------------------------------------------------ */
  window.__demo = function (seconds, useAI) {
    if (S.state === 'menu') startRace();
    setState('race');
    S.t = 0; S.countT = 3;
    S.trace = [];
    if (useAI !== false) S.player.ai = new Ai.Driver({ skill: 1.0, aggr: 1.0, seed: 99 });
    const steps = Math.round((seconds || 10) * 60);
    for (let i = 0; i < steps; i++) {
      S.t += 1 / 60;
      updateWorldSim(1 / 60);
      updateStandings();
    }
    updateCamera(1 / 60);
    hud();
    render(1 / 60);
    return {
      state: S.state, t: +S.t.toFixed(2),
      lapTimes: S.player.lapTimes.map(function (t) { return +t.toFixed(3); }),
      prog: +S.player.prog.toFixed(1),
      pos: S.player.pos,
      speed: +(Math.abs(S.player.phys.u) * 3.6).toFixed(0),
      x: +S.player.phys.x.toFixed(1), z: +S.player.phys.z.toFixed(1),
      aiLaps: S.cars.map(function (c) { return c.lapTimes.length; }),
      cars: S.cars.map(function (c) {
        return [c.name, +c.prog.toFixed(1), c.band, +c.phys.s.toFixed(1), +c.phys.lat.toFixed(1), c.finished,
          c.lapTimes.map(function (t) { return +t.toFixed(2); }), +c.lapT.toFixed(2)];
      }),
      trace: S.trace,
      ghost: Ghost.hasGhost(), best: Ghost.best(), isLocal: Ghost.isLocal,
      ghostDrawn: !!S.ghostDrawn, aud: (window.Audio2 && Audio2.ctx) ? Audio2.ctx.state : 'none',
      ghostPos: (S.ghostActive && S.ghostPos) ? {
        x: +S.ghostPos.x.toFixed(1), y: +(S.ghostPos.y || 0).toFixed(2), z: +S.ghostPos.z.toFixed(1),
        s: +Track.project(S.ghostPos.x, S.ghostPos.z, -1, {}).s.toFixed(1)
      } : null,
      playerS: +S.player.phys.s.toFixed(1), playerLapT: +S.player.lapT.toFixed(2)
    };
  };

  window.__S = S;
  window.__ghost = Ghost;

  /* 键盘输入通路（无头验证用） */
  window.__keytest = function () {
    const out = {};
    startRace();
    setState('race');
    const fire = function (k, type) { window.dispatchEvent(new KeyboardEvent(type, { key: k, bubbles: true })); };
    const run = function (n) { for (let i = 0; i < n; i++) { S.t += 1 / 60; updateWorldSim(1 / 60); updateStandings(); } };
    const kmh = function () { return +(Math.abs(S.player.phys.u) * 3.6).toFixed(1); };
    run(100);
    out.rest = kmh();
    fire('w', 'keydown');
    run(180);
    out.throttle = { kmh: kmh(), thr: S.player.phys.input.throttle };
    fire('d', 'keydown');
    run(40);
    out.steerRight = { steer: +S.player.phys.input.steer.toFixed(2), lat: +S.player.phys.lat.toFixed(2), r: +S.player.phys.r.toFixed(2) };
    fire('d', 'keyup'); fire('a', 'keydown');
    run(70);
    out.steerLeft = { steer: +S.player.phys.input.steer.toFixed(2), lat: +S.player.phys.lat.toFixed(2), r: +S.player.phys.r.toFixed(2) };
    fire('a', 'keyup');
    const n0 = S.player.phys.nitro;
    fire('shift', 'keydown');
    run(45);
    out.nitro = { before: +n0.toFixed(2), after: +S.player.phys.nitro.toFixed(2), on: !!S.player.phys.nitroOn, kmh: kmh() };
    fire('shift', 'keyup');
    fire(' ', 'keydown'); fire('d', 'keydown');
    run(35);
    out.hand = { hand: S.player.phys.input.hand, drift: +S.player.phys.drift.toFixed(3) };
    fire(' ', 'keyup'); fire('d', 'keyup');
    fire('c', 'keydown'); fire('c', 'keyup');
    out.camMode = S.camMode;
    fire('Escape', 'keydown'); fire('Escape', 'keyup');
    out.pausedState = S.state;
    fire('Escape', 'keydown'); fire('Escape', 'keyup');
    out.resumeState = S.state;
    fire('ArrowUp', 'keydown');
    run(6);
    out.arrowWorks = { thr: S.player.phys.input.throttle, kmh: kmh() };
    fire('ArrowUp', 'keyup');
    /* 倒车：S 和 ↓ 都应该能从静止倒车（先回到赛道中央，避免贴墙状态干扰） */
    const rp = Track.at(40, {});
    S.player.phys.reset(rp.x, rp.z, Math.atan2(rp.tz, rp.tx));
    fire('w', 'keyup');
    run(30);
    fire('s', 'keydown');
    run(150);
    out.reverseS = { u: +S.player.phys.u.toFixed(2), brake: S.player.phys.input.brake, lat: +S.player.phys.lat.toFixed(1) };
    fire('s', 'keyup');
    run(60);
    out.coastU = +S.player.phys.u.toFixed(2);
    fire('ArrowDown', 'keydown');
    run(90);
    out.reverseArrow = { u: +S.player.phys.u.toFixed(2), brake: S.player.phys.input.brake, lat: +S.player.phys.lat.toFixed(1) };
    fire('ArrowDown', 'keyup');
    out.state = S.state;
    return out;
  };

  /* 起跑静止测试：倒计时与 GO 之后（不给任何输入）车都不该移动 */
  window.__startTest = function () {
    startRace();
    const p = S.player.phys;
    const s0 = p.s, x0 = p.x, z0 = p.z;
    const out = { s0: +s0.toFixed(2), states: [] };
    let sCount = 0, sGo = 0, maxU = 0;
    for (let i = 0; i < 260; i++) {
      S.t += 1 / 60; tick(1 / 60);
      if (S.state === 'count') { sCount = p.s; maxU = Math.min(maxU, p.u); }
      else if (S.state === 'race') sGo = p.s;
      if (i === 120) out.midCount = { state: S.state, s: +p.s.toFixed(2), u: +p.u.toFixed(2) };
    }
    out.countDrift = +(sCount - s0).toFixed(3);
    out.goDrift = +(sGo - s0).toFixed(3);
    out.maxBackU = +maxU.toFixed(3);
    out.u = +p.u.toFixed(3);
    out.moved = +Math.hypot(p.x - x0, p.z - z0).toFixed(3);
    out.state = S.state;
    out.aiMaxBack = +Math.min.apply(null, S.cars.map(function (c) { return c.phys.u; })).toFixed(3);
    return out;
  };

  /* 选车界面测试：方向键 / 数字键 / 点击都应该换车，AI 分车不重复 */
  window.__pickTest = function () {
    const on = function () { return document.querySelector('.carcard.on').getAttribute('data-i'); };
    const fire = function (k) {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keyup', { key: k, bubbles: true }));
    };
    const snap = function () {
      return {
        sel: CARS[carIdx].id, card: on(),
        player: S.player.model.id,
        ai: S.cars.slice(0, 3).map(function (c) { return c.model.id; }),
        tune: S.player.phys.tune
      };
    };
    const out = { start: snap(), steps: [] };
    fire('ArrowRight'); out.steps.push(snap());
    fire('ArrowRight'); out.steps.push(snap());
    fire('ArrowLeft'); out.steps.push(snap());
    fire('4'); out.steps.push(snap());
    fire('2'); out.steps.push(snap());
    out.distinct = (function () {
      const s = {};
      for (let i = 0; i < S.cars.length; i++) s[S.cars[i].model.id] = 1;
      return Object.keys(s).length;
    })();
    out.saved = (function () { try { return localStorage.getItem(CAR_KEY); } catch (e) { return null; } })();
    /* 用当前车型开赛，确认玩家真的换了车 */
    startRace();
    out.raceModel = S.player.model.id;
    out.raceTune = S.player.phys.tune;
    return out;
  };

  /* URL 参数 ?demo=秒数 自动跑（无头自测用） */
  function autoTest() {
    const q = new URLSearchParams(location.search);
    if (!q.has('demo') && !q.has('keys') && !q.has('count') && !q.has('pause') && !q.has('starttest') && !q.has('picktest')) return;
    const secs = parseFloat(q.get('demo')) || 8;
    if (q.has('hide')) { S.hideLit = q.get('hide').indexOf('lit') >= 0; S.hideCloud = q.get('hide').indexOf('cloud') >= 0; }
    setTimeout(function () {
      let r;
      try {
        if (q.has('picktest')) {
          r = window.__pickTest();
        } else if (q.has('count')) {
          startRace(); S.countT = 2.35; window.__freeze = true; r = { state: S.state, countT: S.countT };
        } else if (q.has('starttest')) {
          r = window.__startTest();
        } else if (q.has('pause')) {
          startRace(); setState('race');
          for (let i = 0; i < 240; i++) { S.t += 1 / 60; updateWorldSim(1 / 60); updateStandings(); }
          togglePause(); r = { state: S.state };
        } else {
          r = q.has('keys') ? window.__keytest() : window.__demo(secs, q.get('ai') !== '0');
        }
      }
      catch (e) { r = { error: String(e && e.stack || e) }; }
      window.__demoResult = r;
      document.title = 'RESULT ' + JSON.stringify(r);
      const d = document.createElement('pre');
      d.id = 'testout';
      d.style.cssText = 'position:fixed;left:0;top:0;z-index:99;color:#0f0;font:11px monospace;background:rgba(0,0,0,.7);max-width:100%;white-space:pre-wrap;margin:0;padding:4px';
      d.textContent = JSON.stringify(r, null, 1);
      document.body.appendChild(d);
    }, 400);
  }

  /* 全局错误 */
  window.addEventListener('error', function (e) {
    const el2 = document.getElementById('loadErr');
    if (el2) el2.textContent = '运行错误：' + e.message + ' @' + (e.filename || '') + ':' + e.lineno;
  });

  function begin() { boot(); }
  if (document.readyState === 'complete' || document.readyState === 'interactive') begin();
  else window.addEventListener('DOMContentLoaded', begin);

  setTimeout(autoTest, 1500);
})();

