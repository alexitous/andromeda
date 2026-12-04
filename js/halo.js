// Órbita de los dos halos (Vía Láctea y Andrómeda), integrada en la CPU con paso fino.
// Unidades: kpc, Gyr (mil millones de años), 1e10 masas solares.
// Las estrellas son partículas de prueba en este potencial dependiente del tiempo
// (el método de Toomre & Toomre, 1972). Una fricción dinámica simple hace que los halos se fundan.
export const G = 44985.0;
export const GAL = [
  { name: 'Vía Láctea', Mh: 100, ah: 30, Mc: 10, ac: 2.5 },
  { name: 'Andrómeda', Mh: 125, ah: 34, Mc: 13, ac: 3.0 },
];
export const KPC_LY = 3261.56;
export const KMS = 1 / 1.0227; // kpc/Gyr → km/s
const MT = GAL.map((g) => g.Mh + g.Mc);
const MSUM = MT[0] + MT[1];

function hern(dx, dy, dz, M, a, out, s) {
  const r = Math.hypot(dx, dy, dz) + 1e-3;
  const f = (-G * M) / (r * (r + a) * (r + a));
  out[0] += f * dx * s; out[1] += f * dy * s; out[2] += f * dz * s;
}
export function galAcc(g, dx, dy, dz, out, s = 1) {
  hern(dx, dy, dz, g.Mh, g.ah, out, s);
  hern(dx, dy, dz, g.Mc, g.ac, out, s);
}
export function vcirc(g, r) {
  return Math.sqrt((G * g.Mh * r) / (r + g.ah) ** 2 + (G * g.Mc * r) / (r + g.ac) ** 2);
}

const VT = 35, VR = -110, K = 1.5, R0 = 50;
export const TABLE_DT = 0.0005;
export const T_MAX = 9.5;

export function buildOrbit() {
  const n = Math.ceil(T_MAX / TABLE_DT) + 2;
  const tab = new Float64Array(n * 12); // x0 y0 z0 x1 y1 z1 vx0 vy0 vz0 vx1 vy1 vz1
  const x0 = [0, 0, 0], x1 = [780, 0, 0];
  const vrel = [VR / KMS, VT / KMS, 0];
  const v0 = vrel.map((v) => (-v * MT[1]) / MSUM), v1 = vrel.map((v) => (v * MT[0]) / MSUM);
  const a0 = [0, 0, 0], a1 = [0, 0, 0], F = [0, 0, 0];
  const accs = () => {
    const dx = x1[0] - x0[0], dy = x1[1] - x0[1], dz = x1[2] - x0[2];
    const r = Math.hypot(dx, dy, dz);
    F[0] = F[1] = F[2] = 0;
    galAcc(GAL[0], dx, dy, dz, F, 0.5 * MT[1]);
    galAcc(GAL[1], -dx, -dy, -dz, F, -0.5 * MT[0]);
    const f = K / (1 + (r / R0) ** 2);
    for (let i = 0; i < 3; i++) {
      const vr = v1[i] - v0[i];
      a1[i] = F[i] / MT[1] - (f * vr * MT[0]) / MSUM;
      a0[i] = -F[i] / MT[0] + (f * vr * MT[1]) / MSUM;
    }
  };
  accs();
  const dt = TABLE_DT;
  for (let s = 0; s < n; s++) {
    const o = s * 12;
    for (let i = 0; i < 3; i++) {
      tab[o + i] = x0[i]; tab[o + 3 + i] = x1[i]; tab[o + 6 + i] = v0[i]; tab[o + 9 + i] = v1[i];
    }
    for (let i = 0; i < 3; i++) { v0[i] += a0[i] * dt * 0.5; v1[i] += a1[i] * dt * 0.5; x0[i] += v0[i] * dt; x1[i] += v1[i] * dt; }
    accs();
    for (let i = 0; i < 3; i++) { v0[i] += a0[i] * dt * 0.5; v1[i] += a1[i] * dt * 0.5; }
  }
  // pericentros (para el texto y el brillo de los brotes estelares)
  const sep = (s) => Math.hypot(tab[s * 12 + 3] - tab[s * 12], tab[s * 12 + 4] - tab[s * 12 + 1], tab[s * 12 + 5] - tab[s * 12 + 2]);
  const peris = [];
  for (let s = 1; s < n - 1; s++) if (sep(s) < sep(s - 1) && sep(s) <= sep(s + 1)) peris.push({ t: s * dt, d: sep(s) });
  return { tab, n, peris };
}

// Estado interpolado de los halos en el instante t.
export function haloAt(orbit, t, out = {}) {
  const f = Math.min(Math.max(t, 0), T_MAX) / TABLE_DT;
  const i = Math.min(Math.floor(f), orbit.n - 2), u = f - i;
  const A = orbit.tab, a = i * 12, b = a + 12;
  const L = (k) => A[a + k] + (A[b + k] - A[a + k]) * u;
  out.c0 = [L(0), L(1), L(2)];
  out.c1 = [L(3), L(4), L(5)];
  out.v0 = [L(6), L(7), L(8)];
  out.v1 = [L(9), L(10), L(11)];
  out.sep = Math.hypot(out.c1[0] - out.c0[0], out.c1[1] - out.c0[1], out.c1[2] - out.c0[2]);
  out.vrel = Math.hypot(out.v1[0] - out.v0[0], out.v1[1] - out.v0[1], out.v1[2] - out.v0[2]) * KMS;
  out.com = out.c0.map((x, k) => (x * MT[0] + out.c1[k] * MT[1]) / MSUM);
  return out;
}
