'use strict';
/* WebGL 薄封装：着色器、网格、纹理、绘制状态 */
window.GL = (function () {
  const canvas = document.getElementById('c');
  let gl = null, isGL2 = false;
  function init() {
    const opt = { antialias: true, alpha: false, depth: true, stencil: false, powerPreference: 'high-performance', preserveDrawingBuffer: true };
    gl = canvas.getContext('webgl2', opt);
    if (gl) isGL2 = true;
    else gl = canvas.getContext('webgl', opt) || canvas.getContext('experimental-webgl', opt);
    if (!gl) throw new Error('WebGL 不可用');
    return gl;
  }

  const VS = `
precision highp float;
attribute vec3 a_pos; attribute vec3 a_nrm; attribute vec3 a_col; attribute vec2 a_uv;
uniform mat4 u_mvp, u_model;
uniform vec3 u_cam;
varying vec3 v_nrm, v_col, v_wpos; varying vec2 v_uv; varying float v_dist;
void main(){
  vec4 wp = u_model * vec4(a_pos, 1.0);
  v_wpos = wp.xyz;
  v_nrm = mat3(u_model) * a_nrm;
  gl_Position = u_mvp * vec4(a_pos, 1.0);
  v_col = a_col; v_uv = a_uv;
  v_dist = length(wp.xyz - u_cam);
}`;

  const FS = `
precision mediump float;
varying vec3 v_nrm, v_col, v_wpos; varying vec2 v_uv; varying float v_dist;
uniform vec3 u_light, u_amb, u_fogColor, u_tint, u_emissive;
uniform float u_fogNear, u_fogFar, u_alpha, u_useTex, u_useFog, u_unlit, u_texAlpha;
uniform sampler2D u_tex;
void main(){
  vec4 tx = vec4(1.0);
  if (u_useTex > 0.5) tx = texture2D(u_tex, v_uv);
  vec3 base = v_col * u_tint * tx.rgb;
  float alpha = u_alpha * mix(1.0, tx.a, u_texAlpha);
  vec3 col;
  if (u_unlit > 0.5) {
    col = base;
  } else {
    vec3 n = normalize(v_nrm);
    // 双面光照：三角形绕序不可靠时也不出现黑面
    if (!gl_FrontFacing) n = -n;
    float ndl = max(dot(n, u_light), 0.0);
    float up = 0.5 + 0.5 * n.y;
    vec3 amb = u_amb * (0.55 + 0.45 * up);
    // 轻微天空反光
    col = base * (amb + vec3(1.0, 0.98, 0.94) * ndl * 0.9);
  }
  col += u_emissive;
  if (u_useFog > 0.5) col = mix(col, u_fogColor, smoothstep(u_fogNear, u_fogFar, v_dist));
  gl_FragColor = vec4(col, alpha);
}`;

  function compile(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('shader: ' + gl.getShaderInfoLog(s));
    return s;
  }

  function makeProgram(vsSrc, fsSrc) {
    const p = gl.createProgram();
    gl.attachShader(p, compile(gl.VERTEX_SHADER, vsSrc));
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fsSrc));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('link: ' + gl.getProgramInfoLog(p));
    const u = {};
    const nu = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < nu; i++) {
      const info = gl.getActiveUniform(p, i);
      u[info.name] = gl.getUniformLocation(p, info.name);
    }
    const a = {};
    const na = gl.getProgramParameter(p, gl.ACTIVE_ATTRIBUTES);
    for (let i = 0; i < na; i++) {
      const info = gl.getActiveAttrib(p, i);
      a[info.name] = gl.getAttribLocation(p, info.name);
    }
    return { p, u, a };
  }

  let prog = null;

  /* 网格：{pos:[], nrm:[], col:[], uv:[]} → GPU buffer */
  function mesh(data) {
    const m = {
      pos: gl.createBuffer(), nrm: gl.createBuffer(), col: gl.createBuffer(), uv: gl.createBuffer(),
      count: data.pos.length / 3
    };
    const up = (buf, arr) => { gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(arr), gl.STATIC_DRAW); };
    up(m.pos, data.pos); up(m.nrm, data.nrm); up(m.col, data.col);
    up(m.uv, (data.uv && data.uv.length) ? data.uv : new Array(data.pos.length / 3 * 2).fill(0));
    return m;
  }

  function bindMesh(m) {
    const bind = (buf, loc, size) => {
      if (loc < 0) return;
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
    };
    bind(m.pos, prog.a.a_pos, 3);
    bind(m.nrm, prog.a.a_nrm, 3);
    bind(m.col, prog.a.a_col, 3);
    bind(m.uv, prog.a.a_uv, 2);
  }

  function textureFromCanvas(cv, repeat) {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv);
    const w = cv.width, h = cv.height;
    const pot = (w & (w - 1)) === 0 && (h & (h - 1)) === 0;
    if (pot) gl.generateMipmap(gl.TEXTURE_2D);
    const wrap = repeat === false ? gl.CLAMP_TO_EDGE : gl.REPEAT;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, pot ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return t;
  }

  /* 渲染状态默认值 */
  const S = {
    light: [0.42, 0.86, 0.28],
    amb: [0.46, 0.5, 0.56],
    fog: [0.72, 0.83, 0.93],
    fogNear: 180, fogFar: 900,
    tint: [1, 1, 1],
    emissive: [0, 0, 0],
    alpha: 1,
    useTex: 0,
    useFog: 1,
    unlit: 0,
    texAlpha: 0,
    tex: null,
    cam: [0, 0, 0]
  };

  function setState(o) { Object.assign(S, o); }

  let baseMVP = null;
  const tmpMV = new Float32Array(16);

  function begin(mvp) {
    baseMVP = mvp;
    gl.useProgram(prog.p);
    gl.uniformMatrix4fv(prog.u.u_mvp, false, mvp);
    gl.uniform3fv(prog.u.u_light, S.light);
    gl.uniform3fv(prog.u.u_amb, S.amb);
    gl.uniform3fv(prog.u.u_fogColor, S.fog);
    gl.uniform1f(prog.u.u_fogNear, S.fogNear);
    gl.uniform1f(prog.u.u_fogFar, S.fogFar);
    gl.uniform3fv(prog.u.u_cam, S.cam);
    gl.uniform1i(prog.u.u_tex, 0);
    gl.activeTexture(gl.TEXTURE0);
  }

  function draw(m, model, opts) {
    opts = opts || {};
    const st = Object.assign({}, S, opts);
    const mm = model || IDENT;
    let mvp = baseMVP || IDENT;
    if (mm !== IDENT && baseMVP) {
      const a = baseMVP, b = mm, o = tmpMV;
      for (let c = 0; c < 4; c++) {
        for (let r = 0; r < 4; r++) {
          o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
        }
      }
      mvp = o;
    }
    gl.uniformMatrix4fv(prog.u.u_mvp, false, mvp);
    gl.uniformMatrix4fv(prog.u.u_model, false, mm);
    gl.uniform3fv(prog.u.u_tint, st.tint);
    gl.uniform3fv(prog.u.u_emissive, st.emissive);
    gl.uniform1f(prog.u.u_alpha, st.alpha);
    gl.uniform1f(prog.u.u_useTex, st.useTex);
    gl.uniform1f(prog.u.u_useFog, st.useFog);
    gl.uniform1f(prog.u.u_unlit, st.unlit);
    gl.uniform1f(prog.u.u_texAlpha, st.texAlpha);
    gl.uniform1f(prog.u.u_fogNear, st.fogNear);
    gl.uniform1f(prog.u.u_fogFar, st.fogFar);
    if (st.useTex > 0.5 && st.tex) gl.bindTexture(gl.TEXTURE_2D, st.tex);
    bindMesh(m);
    gl.drawArrays(gl.TRIANGLES, 0, m.count);
  }

  const IDENT = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

  return {
    init, mesh, draw, begin, setState, textureFromCanvas, IDENT,
    get gl() { return gl; }, get canvas() { return canvas; },
    get state() { return S; },
    initProgram: () => { prog = makeProgram(VS, FS); },
    resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.floor(canvas.clientWidth * dpr), h = Math.floor(canvas.clientHeight * dpr);
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      return { w, h, dpr };
    }
  };
})();
