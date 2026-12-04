# Vista previa: discos de partículas de prueba en el potencial de los halos (Toomre & Toomre).
import numpy as np, sys
from tune import *
from PIL import Image

VT, K = 35.0, 1.5
o = orbit(VT, K, T=9, dt=0.0005)
def centers(t):
    i = min(int(t / 0.0005), len(o) - 2)
    f = t / 0.0005 - i
    return o[i, 1:4] * (1 - f) + o[i + 1, 1:4] * f, o[i, 4:7] * (1 - f) + o[i + 1, 4:7] * f

def rotm(tilt, az):
    tilt, az = np.radians(tilt), np.radians(az)
    Rx = np.array([[1, 0, 0], [0, np.cos(tilt), -np.sin(tilt)], [0, np.sin(tilt), np.cos(tilt)]])
    Rz = np.array([[np.cos(az), -np.sin(az), 0], [np.sin(az), np.cos(az), 0], [0, 0, 1]])
    return Rz @ Rx

def disk(n, Rd, Rmax, g, R, spin):
    rng = np.random.default_rng(1)
    r = rng.gamma(2, Rd, n); r = r[r < Rmax]
    r = np.concatenate([r, rng.gamma(2, Rd, n - len(r)) % Rmax])[:n] + 0.3
    th = rng.uniform(0, 2 * np.pi, n)
    z = rng.normal(0, 0.25, n)
    p = np.stack([r * np.cos(th), r * np.sin(th), z], 1)
    v = vcirc(r, g)[:, None] * np.stack([-np.sin(th), np.cos(th), 0 * th], 1) * spin
    return p @ R.T, v @ R.T

tilts = [float(a) for a in sys.argv[1:5]] if len(sys.argv) > 4 else [30, 0, -60, 90]
N = 12000
dt = 0.002
c0, c1 = centers(0)
Mt = MT
vrel = np.array([-110, VT, 0]) * 1.0227
V0, V1 = -vrel * MT[1] / sum(MT), vrel * MT[0] / sum(MT)
pa, va = disk(N, 3.5, 32, GAL[0], rotm(tilts[0], tilts[1]), 1)
pb, vb = disk(N, 5.0, 40, GAL[1], rotm(tilts[2], tilts[3]), 1)
P = np.concatenate([pa + c0, pb + c1]); V = np.concatenate([va + V0, vb + V1])
gid = np.array([0] * N + [1] * N)
def acc(P, t):
    c0, c1 = centers(t)
    return galacc(P - c0, GAL[0]) + galacc(P - c1, GAL[1])
snaps = [3.5, 4.3, 4.6, 5.0, 5.5, 6.0, 7.0, 8.5]
t = 0; A = acc(P, t); imgs = []
while snaps:
    V += A * dt / 2; P += V * dt; t += dt; A = acc(P, t); V += A * dt / 2
    if t >= snaps[0] - 1e-9:
        snaps.pop(0)
        c0, c1 = centers(t); cm = (c0 * MT[0] + c1 * MT[1]) / sum(MT)
        im = np.zeros((400, 800, 3))
        for j, (ax, ay) in enumerate([(0, 1), (0, 2)]):
            q = P - cm
            x = (q[:, ax] / 120 * 200 + 200 + 400 * j).astype(int); y = (q[:, ay] / 120 * 200 + 200).astype(int)
            m = (x >= 400 * j) & (x < 400 * (j + 1)) & (y >= 0) & (y < 400)
            for gidv, col in [(0, (0.3, 0.6, 1.0)), (1, (1.0, 0.6, 0.3))]:
                mm = m & (gid == gidv)
                np.add.at(im, (y[mm], x[mm]), col)
        im = np.clip(np.sqrt(im / 3), 0, 1)
        imgs.append((t, (im * 255).astype(np.uint8)))
W = np.zeros((400 * 4, 1600, 3), np.uint8)
for i, (tt, im) in enumerate(imgs):
    W[(i // 2) * 400:(i // 2 + 1) * 400, (i % 2) * 800:(i % 2 + 1) * 800] = im
Image.fromarray(W).save('/root/andromeda/tools/preview.png')
print('ok', [round(a, 2) for a, _ in imgs])
