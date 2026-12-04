# Ajuste fuera de línea de la órbita de los halos y vista previa con partículas de prueba.
import numpy as np, sys, json
G = 44985.0  # kpc^3 / (Gyr^2 · 1e10 Msun)
GAL = [dict(Mh=100, ah=30, Mc=10, ac=2.5), dict(Mh=125, ah=34, Mc=13, ac=3.0)]
MT = [g['Mh'] + g['Mc'] for g in GAL]

def acc_h(d, M, a):
    r = np.linalg.norm(d, axis=-1, keepdims=True) + 1e-3
    return -G * M * d / (r * (r + a) ** 2)

def galacc(d, g):
    return acc_h(d, g['Mh'], g['ah']) + acc_h(d, g['Mc'], g['ac'])

def vcirc(r, g):
    return np.sqrt(G * g['Mh'] * r / (r + g['ah']) ** 2 + G * g['Mc'] * r / (r + g['ac']) ** 2)

def halo_accs(x0, x1, v0, v1, k, r0):
    d = x1 - x0
    r = np.linalg.norm(d)
    F = 0.5 * (galacc(d, GAL[0]) * MT[1] - galacc(-d, GAL[1]) * MT[0])
    a1, a0 = F / MT[1], -F / MT[0]
    f = k / (1 + (r / r0) ** 2)
    vr = v1 - v0
    return a0 + f * vr * MT[1] / sum(MT), a1 - f * vr * MT[0] / sum(MT)

def orbit(vt, k, r0=50, T=10, dt=0.0005, vr=-110):
    x0, x1 = np.zeros(3), np.array([780.0, 0, 0])
    vrel = np.array([vr, vt, 0]) * 1.0227
    v0, v1 = -vrel * MT[1] / sum(MT), vrel * MT[0] / sum(MT)
    out = []
    t = 0
    a0, a1 = halo_accs(x0, x1, v0, v1, k, r0)
    while t < T + 1e-9:
        out.append([t, *x0, *x1])
        v0 = v0 + a0 * dt / 2; v1 = v1 + a1 * dt / 2
        x0 = x0 + v0 * dt; x1 = x1 + v1 * dt
        a0, a1 = halo_accs(x0, x1, v0, v1, k, r0)
        v0 = v0 + a0 * dt / 2; v1 = v1 + a1 * dt / 2
        t += dt
    return np.array(out)

def peris(o):
    d = np.linalg.norm(o[:, 4:7] - o[:, 1:4], axis=1)
    idx = [i for i in range(1, len(d) - 1) if d[i] < d[i - 1] and d[i] < d[i + 1]]
    return [(round(o[i, 0], 2), round(d[i], 1)) for i in idx][:6]

if __name__ == '__main__':
    for vt in [float(a) for a in sys.argv[1].split(',')]:
        for k in [float(a) for a in sys.argv[2].split(',')]:
            print(vt, k, peris(orbit(vt, k)))
