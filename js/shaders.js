// Shaders GLSL ES 3.0
export const QUAD_VS = /* glsl */ `#version 300 es
in vec2 aPos; out vec2 vUv;
void main(){ vUv = aPos*0.5+0.5; gl_Position = vec4(aPos,0.,1.); }`;

// ---------- integrador (kick-drift-kick, un paso por pasada, MRT pos+vel) ----------
export const SIM_FS = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uPos, uVel;
uniform vec3 uC0a, uC1a, uC0b, uC1b;
uniform vec4 uG0, uG1;
uniform float uDt;
layout(location=0) out vec4 oPos;
layout(location=1) out vec4 oVel;
const float G = 44985.0;
vec3 hern(vec3 d, float M, float a){ float r = length(d) + 1e-3; return -G*M*d/(r*(r+a)*(r+a)); }
vec3 acc(vec3 p, vec3 c0, vec3 c1){
  vec3 d0 = p - c0, d1 = p - c1;
  return hern(d0, uG0.x, uG0.y) + hern(d0, uG0.z, uG0.w) + hern(d1, uG1.x, uG1.y) + hern(d1, uG1.z, uG1.w);
}
void main(){
  ivec2 ij = ivec2(gl_FragCoord.xy);
  vec4 P = texelFetch(uPos, ij, 0), V = texelFetch(uVel, ij, 0);
  vec3 v = V.xyz + acc(P.xyz, uC0a, uC1a) * (0.5*uDt);
  vec3 p = P.xyz + v*uDt;
  v += acc(p, uC0b, uC1b) * (0.5*uDt);
  oPos = vec4(p, P.w); oVel = vec4(v, V.w);
}`;

// ---------- cielo de fondo: galaxias lejanas y estrellas tenues ----------
export const SKY_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUv; out vec4 fragColor;
uniform mat3 uCamRot; uniform float uTanFov; uniform vec2 uRes;
float hash13(vec3 p){ p = fract(p*0.1031); p += dot(p, p.zyx+31.32); return fract((p.x+p.y)*p.z); }
float noise(vec3 x){ vec3 i=floor(x), f=fract(x); f=f*f*(3.-2.*f);
  return mix(mix(mix(hash13(i),hash13(i+vec3(1,0,0)),f.x),mix(hash13(i+vec3(0,1,0)),hash13(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(hash13(i+vec3(0,0,1)),hash13(i+vec3(1,0,1)),f.x),mix(hash13(i+vec3(0,1,1)),hash13(i+vec3(1,1,1)),f.x),f.y),f.z); }
vec3 layer(vec3 d, float sc, float keep, float gain, float spread){
  vec3 p = d*sc, id = floor(p), f = fract(p);
  float h = hash13(id);
  if(h > keep) return vec3(0);
  vec3 c = vec3(hash13(id+1.3), hash13(id+7.1), hash13(id+3.7))*0.7+0.15;
  vec3 q = f - c;
  // galaxias lejanas: manchitas elípticas orientadas al azar
  vec3 ax = normalize(vec3(hash13(id+2.),hash13(id+4.),hash13(id+6.))-0.5);
  float el = dot(q, ax);
  float dd = dot(q,q) + el*el*spread;
  float m = pow(hash13(id+11.), 5.0);
  vec3 col = mix(vec3(1.0,0.82,0.62), vec3(0.65,0.78,1.0), hash13(id+5.));
  return col * exp(-dd*90.0) * (0.12 + 2.5*m) * gain;
}
void main(){
  vec2 uv = (gl_FragCoord.xy - 0.5*uRes)/uRes.y;
  vec3 d = normalize(uCamRot * vec3(uv*2.0*uTanFov, -1.0));
  vec3 col = layer(d, 70.0, 0.06, 0.55, 8.0) + layer(d, 160.0, 0.08, 0.35, 4.0) + layer(d, 380.0, 0.1, 0.22, 0.0);
  col += vec3(0.010,0.012,0.022) * pow(noise(d*2.5), 3.0);
  fragColor = vec4(col, 1.0);
}`;

// ---------- partículas ----------
export const STAR_VS = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D uPos, uProp;
uniform int uSide;
uniform mat4 uView, uProj;
uniform float uPx;          // píxeles por unidad a distancia 1
uniform float uTime;
uniform vec3 uC0, uC1;
uniform mat3 uR0, uR1;
uniform float uArm, uBurst, uExposure;
uniform int uPass;
out vec3 vCol;
out float vDust;

vec3 blackbody(float k){
  float t = clamp(k, 1000.0, 40000.0)/100.0; vec3 c;
  c.r = t <= 66.0 ? 1.0 : 1.29293618606*pow(t-60.0, -0.1332047592);
  c.g = t <= 66.0 ? 0.39008157876*log(t) - 0.63184144378 : 1.12989086089*pow(t-60.0, -0.0755148492);
  c.b = t >= 66.0 ? 1.0 : (t <= 19.0 ? 0.0 : 0.54320678911*log(t-10.0) - 1.19625408914);
  return clamp(c, 0.0, 1.0);
}
float hash11(float p){ p = fract(p*0.1031); p *= p+33.33; p *= p+p; return fract(p); }

void main(){
  int id = gl_VertexID;
  ivec2 ij = ivec2(id % uSide, id / uSide);
  vec4 P = texelFetch(uPos, ij, 0);
  vec4 Q = texelFetch(uProp, ij, 0);
  int type = int(Q.x + 0.5);
  float lum = Q.y, temp = Q.z;
  bool g1 = Q.w > 0.5;

  vec4 vp = uView * vec4(P.xyz, 1.0);
  float d = -vp.z;
  vDust = 0.0;
  if(d < 0.02 || (uPass == 0) == (type == 4)){ gl_Position = vec4(2.0); gl_PointSize = 0.0; vCol = vec3(0); return; }
  gl_Position = uProj * vp;

  // patrón espiral (onda de densidad) en el sistema de su galaxia; se borra con el choque
  vec3 c = g1 ? uC1 : uC0;
  mat3 R = g1 ? uR1 : uR0;
  vec3 l = transpose(R) * (P.xyz - c);
  float rr = length(l.xy);
  float th = atan(l.y, l.x);
  float pitch = g1 ? 0.21 : 0.26;
  float omp = g1 ? 4.0 : 5.0;
  float ph = 2.0*(th - log(max(rr, 0.3))/pitch) - omp*uTime;
  float env = smoothstep(1.5, 4.0, rr) * (1.0 - smoothstep(22.0, 36.0, rr)) * uArm;
  float arm = pow(0.5 + 0.5*cos(ph), 3.0);
  float armDust = pow(0.5 + 0.5*cos(ph + 0.55), 6.0);

  float size;   // tamaño físico (kpc)
  vec3 col;
  if(type == 0){ // disco
    col = blackbody(temp) * lum * mix(1.0, 0.35 + 2.2*arm*(temp > 7500.0 ? 1.8 : 1.0), env);
    size = 0.12;
  } else if(type == 1){ // bulbo
    col = blackbody(temp) * lum * 0.75; size = 0.1;
  } else if(type == 2){ // halo estelar
    col = blackbody(temp) * lum * 0.6; size = 0.15;
  } else if(type == 3){ // gas: regiones HII y cúmulos jóvenes
    float vis = env*arm*arm*1.6 + uBurst*(0.4 + 0.6*hash11(float(id)));
    col = (temp < 0.5 ? vec3(1.0, 0.3, 0.5) : vec3(0.55, 0.72, 1.0)) * lum * vis * 2.6;
    size = 0.32;
  } else { // polvo (absorción)
    vDust = 0.22 * lum * (env*armDust*1.5 + (1.0-uArm)*0.18 + 0.12) * smoothstep(2.0, 5.0, rr);
    size = 0.9;
  }

  float s = uPx * size / d;
  float px = clamp(s, 1.2, type == 4 ? 40.0 : 7.0);
  // conservación del flujo cuando el punto es más pequeño que un píxel
  float area = s < 1.2 ? (s*s)/(1.44) : 1.0;
  float cap = clamp((s - 7.0) / 7.0, 0.0, 1.0);
  vCol = col * uExposure * mix(1.0, 0.25, cap) * max(area, 0.06) / (px*px) * 2.2;
  vDust *= max(area, 0.0);
  gl_PointSize = px;
}`;

export const STAR_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
in vec3 vCol; in float vDust;
uniform int uPass;
out vec4 fragColor;
void main(){
  vec2 q = gl_PointCoord*2.0 - 1.0;
  float r2 = dot(q,q);
  if(r2 > 1.0) discard;
  float w = exp(-r2*3.5);
  if(uPass == 0) fragColor = vec4(vCol*w*1.6, 1.0);
  else fragColor = vec4(vec3(0.75, 0.86, 1.0)*vDust*w, 1.0);
}`;

// ---------- bloom y composición ----------
export const DOWN_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUv; out vec4 fragColor;
uniform sampler2D uTex; uniform vec2 uTexel; uniform float uFirst;
vec3 s(vec2 o){ return texture(uTex, vUv + o*uTexel).rgb; }
void main(){
  vec3 a=s(vec2(-2,2)), b=s(vec2(0,2)), c=s(vec2(2,2)), d=s(vec2(-2,0)), e=s(vec2(0,0)), f=s(vec2(2,0));
  vec3 g=s(vec2(-2,-2)), h=s(vec2(0,-2)), i=s(vec2(2,-2)), j=s(vec2(-1,1)), k=s(vec2(1,1)), l=s(vec2(-1,-1)), m=s(vec2(1,-1));
  vec3 col = e*0.125 + (a+c+g+i)*0.03125 + (b+d+f+h)*0.0625 + (j+k+l+m)*0.125;
  if(uFirst > 0.5){ float br = max(col.r, max(col.g, col.b)); col *= clamp((br - 0.2)/max(br,1e-4), 0.0, 1.0); col = min(col, vec3(30.0)); }
  fragColor = vec4(col, 1.0);
}`;
export const UP_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUv; out vec4 fragColor;
uniform sampler2D uTex; uniform vec2 uTexel;
vec3 s(vec2 o){ return texture(uTex, vUv + o*uTexel).rgb; }
void main(){
  vec3 col = s(vec2(0))*4.0 + (s(vec2(-1,0))+s(vec2(1,0))+s(vec2(0,-1))+s(vec2(0,1)))*2.0 + s(vec2(-1,-1))+s(vec2(1,-1))+s(vec2(-1,1))+s(vec2(1,1));
  fragColor = vec4(col/16.0, 1.0);
}`;
export const COMP_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUv; out vec4 fragColor;
uniform sampler2D uScene, uBloom;
uniform float uBloomK, uTime, uFade; uniform vec2 uRes;
vec3 aces(vec3 x){ const float a=2.51,b=0.03,c=2.43,d=0.59,e=0.14; return clamp((x*(a*x+b))/(x*(c*x+d)+e),0.0,1.0); }
float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233)))*43758.5453); }
void main(){
  vec2 c = vUv - 0.5; float r2 = dot(c,c);
  vec3 col = texture(uScene, vUv).rgb + texture(uBloom, vUv).rgb*uBloomK;
  col = aces(col);
  col *= 1.0 - smoothstep(0.2, 0.9, r2*1.5)*0.5;
  col = pow(col, vec3(1.0/2.2));
  col += (hash(vUv*uRes + fract(uTime*7.13)*100.0) - 0.5)*0.022;
  fragColor = vec4(col*uFade, 1.0);
}`;
