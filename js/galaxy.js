// Condiciones iniciales: discos, bulbos, halos estelares, gas y polvo de las dos galaxias.
import { GAL, vcirc } from './halo.js';

// Generador pseudoaleatorio reproducible.
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Matriz de orientación del disco: Rz(az)·Rx(incl). Columnas = ejes locales en el mundo.
export function diskFrame(incl, az) {
  const i = (incl * Math.PI) / 180, a = (az * Math.PI) / 180;
  const ci = Math.cos(i), si = Math.sin(i), ca = Math.cos(a), sa = Math.sin(a);
  // Rx: [1 0 0; 0 ci -si; 0 si ci]; Rz: [ca -sa 0; sa ca 0; 0 0 1]
  const M = [
    [ca, -sa * ci, sa * si],
    [sa, ca * ci, -ca * si],
    [0, si, ci],
  ];
  return M; // M[fila][columna]
}
export const FRAMES = [diskFrame(15, 0), diskFrame(55, 155)];
export const SHAPE = [
  { Rd: 3.5, Rmax: 32, bulge: 0.8, share: 0.44 },
  { Rd: 5.0, Rmax: 40, bulge: 1.1, share: 0.56 },
];

// Tipos: 0 estrella de disco · 1 bulbo · 2 halo · 3 gas/región HII · 4 polvo
export const TYPES = { DISK: 0, BULGE: 1, HALO: 2, GAS: 3, DUST: 4 };
const MIX = [
  [TYPES.DISK, 0.62], [TYPES.BULGE, 0.14], [TYPES.HALO, 0.04], [TYPES.GAS, 0.1], [TYPES.DUST, 0.1],
];

export function buildGalaxies(side, c0, c1, v0, v1) {
  const N = side * side;
  const pos = new Float32Array(N * 4), vel = new Float32Array(N * 4), prop = new Float32Array(N * 4);
  const R = rng(20261204);
  const gauss = () => Math.sqrt(-2 * Math.log(R() + 1e-12)) * Math.cos(2 * Math.PI * R());
  const gamma2 = (k) => -k * Math.log((R() + 1e-12) * (R() + 1e-12)); // Gamma(2, k)
  const centers = [c0, c1], vels = [v0, v1];

  // reparto: el polvo va al final para dibujarlo en un rango contiguo
  const plan = [];
  for (const [type, share] of MIX) for (let g = 0; g < 2; g++) plan.push({ type, g, n: Math.round(N * share * SHAPE[g].share) });
  let tot = plan.reduce((s, p) => s + p.n, 0);
  plan[0].n += N - tot;

  let idx = 0;
  const put = (g, type, lx, ly, lz, vx, vy, vz, lum, temp) => {
    const F = FRAMES[g], c = centers[g], V = vels[g];
    const o = idx * 4;
    pos[o] = c[0] + F[0][0] * lx + F[0][1] * ly + F[0][2] * lz;
    pos[o + 1] = c[1] + F[1][0] * lx + F[1][1] * ly + F[1][2] * lz;
    pos[o + 2] = c[2] + F[2][0] * lx + F[2][1] * ly + F[2][2] * lz;
    pos[o + 3] = 1;
    vel[o] = V[0] + F[0][0] * vx + F[0][1] * vy + F[0][2] * vz;
    vel[o + 1] = V[1] + F[1][0] * vx + F[1][1] * vy + F[1][2] * vz;
    vel[o + 2] = V[2] + F[2][0] * vx + F[2][1] * vy + F[2][2] * vz;
    vel[o + 3] = 0;
    prop[o] = type; prop[o + 1] = lum; prop[o + 2] = temp; prop[o + 3] = g;
    idx++;
  };

  // El Sol: índice 0, disco de la Vía Láctea, a 8,2 kpc del centro.
  {
    const r = 8.2, th = 2.2, v = vcirc(GAL[0], r);
    put(0, TYPES.DISK, r * Math.cos(th), r * Math.sin(th), 0.02, -v * Math.sin(th), v * Math.cos(th), 0, 0.6, 5800);
    plan.find((p) => p.type === TYPES.DISK && p.g === 0).n--;
  }

  for (const p of plan) {
    const g = GAL[p.g], S = SHAPE[p.g];
    for (let k = 0; k < p.n; k++) {
      if (p.type === TYPES.BULGE || p.type === TYPES.HALO) {
        let r;
        if (p.type === TYPES.BULGE) {
          do { const u = Math.sqrt(R()); r = (S.bulge * u) / (1 - u); } while (r > 7 || r < 0.12);
        } else {
          do { r = gamma2(9); } while (r > 90 || r < 3);
        }
        // dirección isótropa
        const z = R() * 2 - 1, ph = R() * 6.2832, s = Math.sqrt(1 - z * z);
        const nx = s * Math.cos(ph), ny = s * Math.sin(ph), nz = z;
        // velocidad circular en un plano orbital aleatorio (esfera estable)
        let ax = gauss(), ay = gauss(), az = gauss();
        const d = ax * nx + ay * ny + az * nz; ax -= d * nx; ay -= d * ny; az -= d * nz;
        const al = Math.hypot(ax, ay, az) || 1, v = vcirc(g, r) * (0.92 + 0.08 * R());
        const rot = p.type === TYPES.BULGE ? 0.35 : 0; // algo de rotación neta en el bulbo
        const tx = -ny, ty = nx, tl = Math.hypot(tx, ty) || 1;
        const vx = (ax / al) * (1 - rot) + (tx / tl) * rot, vy = (ay / al) * (1 - rot) + (ty / tl) * rot, vz = (az / al) * (1 - rot);
        const vl = Math.hypot(vx, vy, vz);
        const lum = p.type === TYPES.BULGE ? 0.55 + 0.9 * R() ** 3 : 0.5 + 0.5 * R();
        const temp = p.type === TYPES.BULGE ? 3300 + 1900 * R() : 3600 + 1500 * R();
        put(p.g, p.type, r * nx, r * ny, r * nz, (vx / vl) * v, (vy / vl) * v, (vz / vl) * v, lum, temp);
      } else {
        const Rd = p.type === TYPES.GAS ? S.Rd * 1.25 : p.type === TYPES.DUST ? S.Rd * 1.1 : S.Rd;
        let r;
        do { r = gamma2(Rd * 0.62); } while (r > S.Rmax || r < (p.type === TYPES.DISK ? 0.6 : 2.0));
        const th = R() * 6.2832;
        const h = (p.type === TYPES.DISK ? 0.28 : 0.1) * (1 + r / 14);
        const z = gauss() * h;
        const v = vcirc(g, r);
        const sig = p.type === TYPES.DISK ? 9 + 25 * Math.exp(-r / 4) : 5;
        const vx = -v * Math.sin(th) + gauss() * sig, vy = v * Math.cos(th) + gauss() * sig, vz = gauss() * sig * 0.5;
        let lum, temp;
        if (p.type === TYPES.DISK) {
          const hot = R() < 0.12;
          lum = hot ? 0.9 + 2.2 * R() ** 2 : 0.4 + 0.6 * R();
          temp = hot ? 8000 + 9000 * R() : 3500 + 3200 * R();
        } else if (p.type === TYPES.GAS) {
          lum = 0.6 + 1.6 * R() ** 2;
          temp = R() < 0.62 ? 0 : 1; // 0 = rosa Hα, 1 = cúmulo joven azul
        } else {
          lum = 0.5 + 0.5 * R();
          temp = 0;
        }
        put(p.g, p.type, r * Math.cos(th), r * Math.sin(th), z, vx, vy, vz, lum, temp);
      }
    }
  }
  const dustStart = N - plan.filter((p) => p.type === TYPES.DUST).reduce((s, p) => s + p.n, 0);
  return { pos, vel, prop, N, dustStart };
}
