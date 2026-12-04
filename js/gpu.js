// Motor WebGL2: simulación GPGPU de partículas + render HDR + bloom.
import * as SH from './shaders.js';

function prog(gl, vs, fs) {
  const p = gl.createProgram();
  for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const sh = gl.createShader(t); gl.shaderSource(sh, s); gl.compileShader(sh); gl.attachShader(p, sh);
    p['_' + t] = sh;
  }
  gl.bindAttribLocation(p, 0, 'aPos');
  gl.linkProgram(p);
  return { p, u: {} };
}
function finish(gl, P) {
  if (!gl.getProgramParameter(P.p, gl.LINK_STATUS)) {
    const log = [gl.VERTEX_SHADER, gl.FRAGMENT_SHADER].map((t) => gl.getShaderInfoLog(P.p['_' + t])).join('\n').trim() || gl.getProgramInfoLog(P.p);
    throw new Error(log);
  }
  const n = gl.getProgramParameter(P.p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(P.p, i); P.u[a.name] = gl.getUniformLocation(P.p, a.name); }
}

export class Engine {
  constructor(canvas) {
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('WebGL2 no disponible');
    if (!gl.getExtension('EXT_color_buffer_float')) throw new Error('Tu GPU no permite render en coma flotante (EXT_color_buffer_float)');
    gl.getExtension('EXT_float_blend');
    this.gl = gl; this.canvas = canvas;
    this.parallel = gl.getExtension('KHR_parallel_shader_compile');
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    this.quad = gl.createVertexArray();
    gl.bindVertexArray(this.quad);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.empty = gl.createVertexArray();
    this.P = {
      sim: prog(gl, SH.QUAD_VS, SH.SIM_FS), sky: prog(gl, SH.QUAD_VS, SH.SKY_FS), star: prog(gl, SH.STAR_VS, SH.STAR_FS),
      down: prog(gl, SH.QUAD_VS, SH.DOWN_FS), up: prog(gl, SH.QUAD_VS, SH.UP_FS), comp: prog(gl, SH.QUAD_VS, SH.COMP_FS),
    };
    this.scale = 1; this.w = this.h = 0; this.levels = [];
  }
  ready() {
    const gl = this.gl;
    return new Promise((res, rej) => {
      const tick = () => {
        if (this.parallel && !Object.values(this.P).every((P) => gl.getProgramParameter(P.p, this.parallel.COMPLETION_STATUS_KHR))) return requestAnimationFrame(tick);
        try { Object.values(this.P).forEach((P) => finish(gl, P)); res(); } catch (e) { rej(e); }
      };
      tick();
    });
  }

  tex(w, h, internal, format, type, data, filter) {
    const gl = this.gl, t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, type, data || null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  // ---------- partículas ----------
  initParticles(side, data) {
    const gl = this.gl;
    this.side = side; this.N = side * side; this.dustStart = data.dustStart;
    this.init = data;
    const mk = (arr) => this.tex(side, side, gl.RGBA32F, gl.RGBA, gl.FLOAT, arr, gl.NEAREST);
    this.state = [0, 1].map(() => {
      const pos = mk(data.pos), vel = mk(data.vel), fb = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, pos, 0);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, vel, 0);
      return { pos, vel, fb };
    });
    this.prop = mk(data.prop);
    this.cur = 0;
  }
  resetParticles() {
    const gl = this.gl, s = this.side;
    for (const st of this.state) {
      gl.bindTexture(gl.TEXTURE_2D, st.pos); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, s, s, gl.RGBA, gl.FLOAT, this.init.pos);
      gl.bindTexture(gl.TEXTURE_2D, st.vel); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, s, s, gl.RGBA, gl.FLOAT, this.init.vel);
    }
  }
  step(dt, ha, hb, gal) {
    const gl = this.gl, P = this.P.sim, src = this.state[this.cur], dst = this.state[1 - this.cur];
    gl.useProgram(P.p);
    gl.bindVertexArray(this.quad);
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fb);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    gl.viewport(0, 0, this.side, this.side);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, src.pos); gl.uniform1i(P.u.uPos, 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, src.vel); gl.uniform1i(P.u.uVel, 1);
    gl.uniform3fv(P.u.uC0a, ha.c0); gl.uniform3fv(P.u.uC1a, ha.c1);
    gl.uniform3fv(P.u.uC0b, hb.c0); gl.uniform3fv(P.u.uC1b, hb.c1);
    gl.uniform4f(P.u.uG0, gal[0].Mh, gal[0].ah, gal[0].Mc, gal[0].ac);
    gl.uniform4f(P.u.uG1, gal[1].Mh, gal[1].ah, gal[1].Mc, gal[1].ac);
    gl.uniform1f(P.u.uDt, dt);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.cur = 1 - this.cur;
  }
  // ---------- render ----------
  target(w, h) {
    const gl = this.gl, tex = this.tex(w, h, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, null, gl.LINEAR), fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    return { tex, fb, w, h };
  }
  resize() {
    const gl = this.gl, dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = Math.round(this.canvas.clientWidth * dpr), ch = Math.round(this.canvas.clientHeight * dpr);
    if (this.canvas.width !== cw || this.canvas.height !== ch) { this.canvas.width = cw; this.canvas.height = ch; }
    const w = Math.max(64, Math.round(cw * this.scale)), h = Math.max(64, Math.round(ch * this.scale));
    if (w === this.w && h === this.h) return;
    const del = (t) => { if (t) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fb); } };
    del(this.sceneT); this.levels.forEach(del);
    this.w = w; this.h = h;
    this.sceneT = this.target(w, h);
    this.levels = [];
    let lw = w, lh = h;
    for (let i = 0; i < 7; i++) {
      lw = Math.max(1, lw >> 1); lh = Math.max(1, lh >> 1);
      this.levels.push(this.target(lw, lh));
      if (lw < 8 || lh < 8) break;
    }
  }

  render(s) {
    const gl = this.gl;
    this.resize();
    // cielo
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.sceneT.fb);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
    gl.viewport(0, 0, this.w, this.h);
    gl.disable(gl.BLEND);
    let P = this.P.sky;
    gl.useProgram(P.p);
    gl.bindVertexArray(this.quad);
    gl.uniformMatrix3fv(P.u.uCamRot, false, s.camRot);
    gl.uniform1f(P.u.uTanFov, s.tanFov);
    gl.uniform2f(P.u.uRes, this.w, this.h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // estrellas (aditivo) y polvo (multiplicativo)
    P = this.P.star;
    gl.useProgram(P.p);
    gl.bindVertexArray(this.empty);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.state[this.cur].pos); gl.uniform1i(P.u.uPos, 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.prop); gl.uniform1i(P.u.uProp, 1);
    gl.uniform1i(P.u.uSide, this.side);
    gl.uniformMatrix4fv(P.u.uView, false, s.view);
    gl.uniformMatrix4fv(P.u.uProj, false, s.proj);
    gl.uniform1f(P.u.uPx, this.h / (2 * s.tanFov));
    gl.uniform1f(P.u.uTime, s.simT);
    gl.uniform3fv(P.u.uC0, s.c0); gl.uniform3fv(P.u.uC1, s.c1);
    gl.uniformMatrix3fv(P.u.uR0, false, s.R0); gl.uniformMatrix3fv(P.u.uR1, false, s.R1);
    gl.uniform1f(P.u.uArm, s.arm); gl.uniform1f(P.u.uBurst, s.burst);
    gl.uniform1f(P.u.uExposure, s.exposure);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.uniform1i(P.u.uPass, 0);
    gl.drawArrays(gl.POINTS, 0, this.dustStart);
    if (s.dust) {
      gl.blendFunc(gl.ZERO, gl.ONE_MINUS_SRC_COLOR);
      gl.uniform1i(P.u.uPass, 1);
      gl.drawArrays(gl.POINTS, this.dustStart, this.N - this.dustStart);
    }

    // bloom
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.quad);
    gl.activeTexture(gl.TEXTURE0);
    P = this.P.down; gl.useProgram(P.p);
    let src = this.sceneT;
    this.levels.forEach((L, i) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, L.fb); gl.viewport(0, 0, L.w, L.h);
      gl.bindTexture(gl.TEXTURE_2D, src.tex); gl.uniform1i(P.u.uTex, 0);
      gl.uniform2f(P.u.uTexel, 1 / src.w, 1 / src.h); gl.uniform1f(P.u.uFirst, i ? 0 : 1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      src = L;
    });
    P = this.P.up; gl.useProgram(P.p);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
    for (let i = this.levels.length - 1; i > 0; i--) {
      const a = this.levels[i], b = this.levels[i - 1];
      gl.bindFramebuffer(gl.FRAMEBUFFER, b.fb); gl.viewport(0, 0, b.w, b.h);
      gl.bindTexture(gl.TEXTURE_2D, a.tex); gl.uniform1i(P.u.uTex, 0);
      gl.uniform2f(P.u.uTexel, 1 / a.w, 1 / a.h);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.disable(gl.BLEND);

    P = this.P.comp; gl.useProgram(P.p);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.sceneT.tex); gl.uniform1i(P.u.uScene, 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.levels[0].tex); gl.uniform1i(P.u.uBloom, 1);
    gl.uniform1f(P.u.uBloomK, s.bloom / this.levels.length);
    gl.uniform1f(P.u.uTime, s.time); gl.uniform1f(P.u.uFade, s.fade);
    gl.uniform2f(P.u.uRes, this.canvas.width, this.canvas.height);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.activeTexture(gl.TEXTURE0);
  }
}
