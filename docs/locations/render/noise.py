"""Seeded noise and small field helpers on numpy arrays. Used by the scenes and by the grade."""
import numpy as np


def _h(x, y, z, seed):
    """Hash of integer lattice points to 32 bits."""
    with np.errstate(over='ignore'):
        h = (x.astype(np.uint32) * np.uint32(0x8DA6B343)) ^ (y.astype(np.uint32) * np.uint32(0xD8163841)) ^ (z.astype(np.uint32) * np.uint32(0xCB1AB31F))
        h = h + np.uint32((seed * 0x9E3779B1) & 0xFFFFFFFF)
        h ^= h >> np.uint32(15)
        h = h * np.uint32(0x2C1B3C6D)
        h ^= h >> np.uint32(12)
        h = h * np.uint32(0x297A2D39)
        h ^= h >> np.uint32(15)
    return h


def _f(h):
    return h.astype(np.float32) * np.float32(1 / 4294967296.0)


def value(p, seed=0):
    """Smooth value noise, -1..1. p is (..., 3)."""
    i = np.floor(p).astype(np.int64)
    f = (p - i).astype(np.float32)
    u = f * f * f * (f * (f * 6 - 15) + 10)
    x, y, z = i[..., 0], i[..., 1], i[..., 2]
    ux, uy, uz = u[..., 0], u[..., 1], u[..., 2]
    def c(a, b, d):
        return _f(_h(x + a, y + b, z + d, seed))
    x00 = c(0, 0, 0) * (1 - ux) + c(1, 0, 0) * ux
    x10 = c(0, 1, 0) * (1 - ux) + c(1, 1, 0) * ux
    x01 = c(0, 0, 1) * (1 - ux) + c(1, 0, 1) * ux
    x11 = c(0, 1, 1) * (1 - ux) + c(1, 1, 1) * ux
    return ((x00 * (1 - uy) + x10 * uy) * (1 - uz) + (x01 * (1 - uy) + x11 * uy) * uz) * 2 - 1


def fbm(p, octaves=5, seed=0, gain=0.5, lac=2.03, ridged=False):
    out, amp, total = 0.0, 1.0, 0.0
    for o in range(octaves):
        n = value(p, seed + o * 17)
        if ridged:
            n = 1 - 2 * np.abs(n)
        out = out + amp * n
        total += amp
        amp *= gain
        p = p * lac + 13.7
    return out / total


def worley(p, seed=0, jitter=0.95):
    """Returns F1, F2 and a random number 0..1 of the nearest cell."""
    i = np.floor(p).astype(np.int64)
    f1 = np.full(p.shape[:-1], 9.0, np.float32)
    f2 = f1.copy()
    idr = np.zeros_like(f1)
    for a in (-1, 0, 1):
        for b in (-1, 0, 1):
            for c in (-1, 0, 1):
                x, y, z = i[..., 0] + a, i[..., 1] + b, i[..., 2] + c
                h = _h(x, y, z, seed)
                qx = x + 0.5 + jitter * (_f(h) - 0.5)
                qy = y + 0.5 + jitter * (_f(_h(x, y, z, seed + 101)) - 0.5)
                qz = z + 0.5 + jitter * (_f(_h(x, y, z, seed + 202)) - 0.5)
                d = np.sqrt((p[..., 0] - qx) ** 2 + (p[..., 1] - qy) ** 2 + (p[..., 2] - qz) ** 2).astype(np.float32)
                near = d < f1
                f2 = np.where(near, f1, np.minimum(f2, d))
                idr = np.where(near, _f(_h(x, y, z, seed + 303)), idr)
                f1 = np.where(near, d, f1)
    return f1, f2, idr


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def smin(a, b, k):
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0, 1)
    return b * (1 - h) + a * h - k * h * (1 - h)


def unit(v):
    v = np.asarray(v, float)
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)
