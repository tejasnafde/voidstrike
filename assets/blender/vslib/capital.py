"""
Capital ships. No bake: the hull is built from swept sections and blocks that all
share two tiling sheets (sheets.py), and large-scale shading is a ray-cast
occlusion stored per corner in the vertex colour.

Game space as in geo.py. Faces are lists of corners, counter-clockwise from outside.
Kinds: 'plate' uses the plating sheet; every other kind is a row of the trim sheet.
"""
import json
import math
import os
import random
import sys
import tempfile
import time

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

from . import export, sheets
from .geo import to_blender, unit
from .paint import _FONT

PI = math.pi
M = sheets.METRES
ROW_H = dict(sheets.ROWS)
MATS = ('plate', 'trim')
BEVEL_FROM = 3.0  # a box whose thinnest side is this many metres gets its edges cut
STEP = 15.0      # longest face edge along the hull, so the corner shading has somewhere to live
HARDPOINTS = [('shieldgen', (-180, 14, 210), 1), ('shieldgen', (180, 14, 210), 1), ('shieldgen', (0, -74, 150), -1),
              ('turret', (0, 53, -230), 1), ('turret', (0, -53, -230), -1), ('turret', (-72, 77, -40), 1), ('turret', (72, 77, -40), 1),
              ('turret', (-72, -77, -40), -1), ('turret', (72, -77, -40), -1), ('turret', (-68, 67, 290), 1), ('turret', (68, 67, 290), 1),
              ('engine', (-62, 0, 392), 1), ('engine', (0, 0, 392), 1), ('engine', (62, 0, 392), 1), ('bridge', (0, 172, 130), 1)]


class Part:
    """Faces of one exported mesh: near only, or shared with the far mesh."""

    def __init__(self):
        self.f = []

    def add(self, pts, uv, mat, tint, far, nrm=None):
        self.f.append((pts, uv, mat, tint, far, nrm))


class Capital:
    def __init__(self, name, seed):
        self.name = name
        self.rng = random.Random(seed)
        self.parts = {'body': Part()}
        self.cur = self.parts['body']
        self.far = True          # new faces also go to the far mesh
        self.empties = []
        self.spins = {}

    def part(self, name):
        self.cur = self.parts.setdefault(name, Part())

    # ---------------------------------------------------------------- faces

    def face(self, pts, kind='plate', tint=1.0, phase=None, nrm=None):
        """
        One polygon. Quads on trim rows run bottom left, bottom right, top right, top left.
        nrm: a normal per corner, for faces that should shade as if they were round.
        """
        p = np.asarray(pts, dtype=float)
        n = np.cross(p[1] - p[0], p[2] - p[0])
        if np.linalg.norm(n) < 1e-6 and len(p) > 3:
            n = np.cross(p[2] - p[0], p[3] - p[0])
        if np.linalg.norm(n) < 1e-6:
            return
        if kind == 'plate':
            k = int(np.argmax(np.abs(n)))
            uv = (p[:, [2, 1]] if k == 0 else p[:, [2, 0]] if k == 1 else p[:, [0, 1]]) / M + 0.137 * k + (phase or 0)
        else:
            along, up = p[1] - p[0], p[-1] - p[0]
            L, H = np.linalg.norm(along), np.linalg.norm(up)
            v0, v1 = sheets.row_range(kind)
            if H < ROW_H[kind] * 0.8:
                room = ROW_H[kind] - H
                o = self.rng.uniform(0, room) if kind in ('machinery', 'pipes', 'vents') else (int(room // 4) * 4 if kind == 'decks' else 0)
                v0 += o / M
                v1 = v0 + (H - 0.1) / M
            u0 = (self.rng.random() if phase is None else phase)
            a = unit(along)
            uv = np.stack([u0 + (p - p[0]) @ a / M, np.where(np.arange(len(p)) < 2, v0, v1)], 1)
            _ = L
        t = np.broadcast_to(np.asarray(tint, dtype=float), (3,))
        self.cur.add(p, uv, 0 if kind == 'plate' else 1, t, self.far, nrm)

    def chamfer(self, pts, nrm, tint=1.0):
        """A cut edge. Its corners carry the normals of the faces they touch, so it shades as a rounded one. Any winding."""
        p, n = np.asarray(pts, dtype=float), np.asarray(nrm, dtype=float)
        if np.dot(np.cross(p[1] - p[0], p[2] - p[0]) + np.cross(p[2] - p[0], p[-1] - p[0]), n.sum(0)) < 0:
            p, n = p[::-1], n[::-1]
        self.face(p, 'plate', np.minimum(np.asarray(tint, dtype=float) * 1.12, 1), None, n)

    def wall(self, bl, br, tr, tl, kind='plate', tint=1.0, phase=None):
        """A quad cut into pieces along its length."""
        bl, br, tr, tl = (np.asarray(q, dtype=float) for q in (bl, br, tr, tl))
        L = max(np.linalg.norm(br - bl), np.linalg.norm(tr - tl))
        n = max(1, math.ceil(L / STEP)) if self.far else 1
        ph = self.rng.random() if phase is None and kind != 'plate' else phase
        H = np.linalg.norm(tl - bl)
        m = max(1, math.ceil(H / 24)) if self.far and kind == 'plate' else 1
        for i in range(n):
            a, b = i / n, (i + 1) / n
            for j in range(m):
                c, d = j / m, (j + 1) / m
                q = lambda s, t: (bl + (br - bl) * s) * (1 - t) + (tl + (tr - tl) * s) * t
                self.face([q(a, c), q(b, c), q(b, d), q(a, d)], kind, tint, None if ph is None else ph + (a * L / M if kind != 'plate' else 0))

    def quad(self, o, u, v, kind='plate', tint=1.0):
        o, u, v = (np.asarray(q, dtype=float) for q in (o, u, v))
        self.wall(o, o + u, o + u + v, o + v, kind, tint)

    # --------------------------------------------------------------- solids

    def frame_box(self, c, x, y, z, side='plate', top='plate', bottom=False, tint=1.0, taper=1.0, end=None):
        """Box from half vectors; y is its up. taper scales the top."""
        c, x, y, z = (np.asarray(q, dtype=float) for q in (c, x, y, z))
        if np.dot(np.cross(x, y), z) < 0:
            x = -x
        b = [c - x - y - z, c + x - y - z, c + x - y + z, c - x - y + z]
        t = [c + (-x - z) * taper + y, c + (x - z) * taper + y, c + (x + z) * taper + y, c + (-x + z) * taper + y]
        small = 2 * min(np.linalg.norm(q) for q in (x * taper, y, z * taper))
        if small >= BEVEL_FROM:
            self._round_box(b, t, min(0.09 * small, 0.9), side, top, bottom, tint, end or side)
            return
        for i, (j, k) in enumerate(((1, 0), (2, 1), (3, 2), (0, 3))):
            self.wall(b[j], b[k], t[k], t[j], (end or side) if i % 2 == 0 else side, tint)
        self.wall(t[3], t[2], t[1], t[0], top, tint)
        if bottom:
            self.wall(b[0], b[1], b[2], b[3], 'plate', tint)

    def _round_box(self, b, t, r, side, top, bottom, tint, end):
        """frame_box with its upright and top edges cut back by r. It never leaves the box it replaces."""
        cut = lambda ring, i, j: ring[i] + unit(ring[j] - ring[i]) * r
        low = lambda i, j: cut(t, i, j) + unit(b[i] - t[i]) * r
        lid = [t[i] + (unit(t[(i + 1) % 4] - t[i]) + unit(t[i - 1] - t[i])) * r for i in range(4)]
        up = unit(np.cross(t[2] - t[3], t[1] - t[2]))
        out = {}
        for i, (j, k) in enumerate(((1, 0), (2, 1), (3, 2), (0, 3))):
            self.wall(cut(b, j, k), cut(b, k, j), low(k, j), low(j, k), end if i % 2 == 0 else side, tint)
            out[j, k] = out[k, j] = unit(np.cross(b[k] - b[j], t[j] - b[j]))
        self.wall(lid[3], lid[2], lid[1], lid[0], top, tint)
        for i in range(4):
            n, p = (i + 1) % 4, (i - 1) % 4
            a, c = out[i, n], out[i, p]
            self.chamfer([cut(b, i, n), low(i, n), low(i, p), cut(b, i, p)], [a, a, c, c], tint)
            self.chamfer([low(i, n), low(n, i), lid[n], lid[i]], [a, a, up, up], tint)
            self.chamfer([low(i, n), low(i, p), lid[i]], [a, c, up], tint)
        if bottom:
            self.face([q for i in range(4) for q in (cut(b, i, (i - 1) % 4), cut(b, i, (i + 1) % 4))], 'plate', tint)

    def box(self, c, size, **kw):
        s = np.asarray(size, dtype=float) / 2
        self.frame_box(c, (s[0], 0, 0), (0, s[1], 0), (0, 0, s[2]), **kw)

    def beam(self, a, b, w, h=None, tint=0.5, up=(0, 1, 0), kind='plate'):
        """Bar between two points: four plain sides."""
        a, b = np.asarray(a, dtype=float), np.asarray(b, dtype=float)
        d = unit(b - a)
        if abs(np.dot(d, up)) > 0.95:
            up = (1, 0, 0)
        s = unit(np.cross(d, up)) * w / 2
        t = unit(np.cross(s, d)) * (h or w) / 2
        ring = [-s - t, s - t, s + t, -s + t]
        for i in range(4):
            p, q = ring[i], ring[(i + 1) % 4]
            self.face([a + p, a + q, b + q, b + p][::-1], kind, tint)

    def rod(self, prof, c, axis=(0, 0, 1), segs=12, kind='plate', tint=1.0, kinds=None):
        """Revolved profile [(radius, along)]; outside runs with increasing `along`, inside runs back."""
        w = unit(axis)
        u = unit(np.cross(w, (0, 1, 0) if abs(w[1]) < 0.9 else (0, 0, 1)))
        v = np.cross(w, u)
        c = np.asarray(c, dtype=float)
        at = lambda r, z, k: c + w * z + (u * math.cos(2 * PI * k / segs) + v * math.sin(2 * PI * k / segs)) * r
        for i, ((r0, z0), (r1, z1)) in enumerate(zip(prof[:-1], prof[1:])):
            kd = kinds[i] if kinds else kind
            ph = self.rng.random()
            for k in range(segs):
                p = [at(r0, z0, k), at(r0, z0, k + 1), at(r1, z1, k + 1), at(r1, z1, k)]
                if r1 < 1e-3:
                    p = p[:3]
                elif r0 < 1e-3:
                    p = [p[0], p[2], p[3]]
                # Shaded round: each corner looks straight away from the axis, tilted with the profile.
                q = np.array([u * math.cos(2 * PI * j / segs) + v * math.sin(2 * PI * j / segs) for j in (k, k + 1, k + 1, k)]) * (z1 - z0) - w * (r1 - r0)
                q = q / max(1e-9, np.linalg.norm(q[0]))
                q = q[:3] if r1 < 1e-3 else q[[0, 2, 3]] if r0 < 1e-3 else q
                self.face(p, kd if len(p) == 4 else 'plate', tint, ph + 2 * PI * max(r0, r1) * k / segs / M if kd != 'plate' else None, q if segs >= 8 else None)

    def sweep(self, sec, stations, cap=(True, True), clutter=1.0, cy=0.0):
        """
        Section [(x, y, kind, tint)] counter-clockwise seen from the stern, each kind
        covering the edge to the next point, through stations (z, scale x, scale y[, dy]).
        """
        sec = _cut_corners(sec)
        n = len(sec)
        st = [tuple(s) + (0.0,) * (4 - len(s)) for s in stations]
        at = lambda s, q: np.array([q[0] * s[1], cy + (q[1] - cy) * s[2] + s[3], s[0]])
        phase = [self.rng.random() for _ in sec]
        for s0, s1 in zip(st[:-1], st[1:]):
            for i in range(n):
                q, r = sec[i], sec[(i + 1) % n]
                if q[2] is None or math.hypot(q[0] - r[0], q[1] - r[1]) < 1e-4:
                    continue
                a, b, c, d = at(s0, q), at(s0, r), at(s1, r), at(s1, q)
                if q[2] == 'edge':
                    look = lambda i, j: unit(np.cross(at(s0, sec[j]) - at(s0, sec[i]), at(s1, sec[i]) - at(s0, sec[i])))
                    before, after = look(i - 1, i), look((i + 1) % n, (i + 2) % n)
                    m = max(1, math.ceil((s1[0] - s0[0]) / (2 * STEP)))
                    for g in range(m):
                        e, f = g / m, (g + 1) / m
                        self.chamfer([a + (d - a) * e, b + (c - b) * e, b + (c - b) * f, a + (d - a) * f], [before, after, after, before], q[3])
                    continue
                ph = phase[i] + s0[0] / M
                if q[2] == 'plate':
                    self.wall(b, c, d, a, 'plate', q[3])
                elif r[1] >= q[1] - 1e-6:      # rows stay upright on both flanks
                    self.wall(d, a, b, c, q[2], q[3], -phase[i] - s1[0] / M)
                else:
                    self.wall(b, c, d, a, q[2], q[3], ph)
                if clutter:
                    self.clutter(a, d - a, b - a, q[2], clutter, q[3])
        for e, s in ((0, st[0]), (1, st[-1])):
            if not cap[e]:
                continue
            mid = np.mean([at(s, q) for q in sec], 0)
            for i in range(n):
                a, b = at(s, sec[i]), at(s, sec[(i + 1) % n])
                self.face([mid, a, b] if e else [mid, b, a], 'plate', 0.8)

    # --------------------------------------------------------------- detail

    def near(self):
        return _Near(self)

    def clutter(self, o, u, v, kind='plate', density=1.0, tint=1.0, size=None, up=None):
        """Equipment on a surface: dense in trenches, sparse doublers and housings on plating."""
        rate, lo, hi, tall = {'machinery': (0.034, 0.8, 5.5, 2.2), 'pipes': (0.02, 0.8, 4, 1.3), 'plate': (0.0042, 1.5, 9, 0.9),
                              'vents': (0.004, 1, 3, 0.8)}.get(kind, (0, 1, 1, 1))
        if size:
            lo, hi, tall = size
        u, v = np.asarray(u, dtype=float), np.asarray(v, dtype=float)
        L, H = np.linalg.norm(u), np.linalg.norm(v)
        if rate == 0 or L < 3 or H < 1.5:
            return
        a, b = u / L, unit(v)
        n = unit(np.cross(b, a))
        if up is not None and np.dot(n, up) < 0:
            n = -n
        r = self.rng
        if kind in ('machinery', 'pipes') and not size:
            self._plant(np.asarray(o, dtype=float), a, b, n, L, H, min(tall, 2.2), density, np.asarray(tint))
            return
        with self.near():
            for _ in range(int(L * H * rate * density + r.random())):
                su = min(r.uniform(lo, hi), L * 0.7)
                sv = min(r.uniform(lo * 0.6, hi * 0.45), H * 0.6)
                h = tall * r.uniform(0.25, 1.0) ** 1.5
                p = np.asarray(o) + a * r.uniform(su / 2, L - su / 2) + b * r.uniform(sv / 2, H - sv / 2)
                k = r.random()
                tn = np.asarray(tint) * r.uniform(0.6, 1.0)
                if kind != 'plate' and k < 0.14:
                    self.rod([(sv * 0.4, 0), (sv * 0.4, h), (sv * 0.28, h * 1.15), (0, h * 1.15)], p, n, 8, tint=tn)
                elif kind != 'plate' and k < 0.3:
                    q = p + n * h * 0.7
                    self.beam(q - a * su, q + a * su, 0.35, tint=0.45)
                else:
                    side = 'machinery' if kind != 'plate' and k < 0.7 else 'plate'
                    self.frame_box(p + n * h / 2, b * sv / 2, n * h / 2, a * su / 2, side=side, top='plate' if k < 0.8 else 'machinery', tint=tn, taper=r.choice([1, 1, 0.86]))

    def _plant(self, o, a, b, n, L, H, tall, density, tint):
        """
        Machines in a trench, laid out as people would: a frame every few metres, one machine
        between two frames, and a pipe that runs past them all. a runs along the trench, b across, n out.
        All of it is 'rib', bare steel: the livery paints plating, and a navy tank reads as hull.
        """
        r = self.rng
        bays = max(1, round(L / r.uniform(8.5, 11.0)))
        w = L / bays
        with self.near():
            side = r.choice((0.14, 0.86))
            q = o + b * H * side + n * tall * 0.75
            self.beam(q, q + a * L, min(0.7, H * 0.1), tint=0.9, kind='rib')
            for k in range(bays):
                at = o + a * w * k
                if k:
                    self.frame_box(at + b * H / 2 + n * tall * 0.3, b * H / 2, n * tall * 0.3, a * 0.35, side='rib', top='rib', tint=tint)
                if r.random() > 0.75 * density:
                    continue
                mid = at + a * w / 2 + b * H * (0.42 if side > 0.5 else 0.58)
                pick = r.random()
                tone = tint * r.uniform(0.75, 1.0)
                if pick < 0.35:                 # a tank on its side
                    R, h = min(H * 0.24, tall * 0.5), w * r.uniform(0.25, 0.36)
                    self.rod([(R * 0.55, -h), (R, -h * 0.86), (R, h * 0.86), (R * 0.55, h)], mid + n * R, a, 8, kind='rib', tint=np.minimum(tone * 1.3, 1))
                elif pick < 0.7:                # a housing with its controls beside it
                    self.frame_box(mid - a * w * 0.1 + n * tall * 0.36, b * H * 0.24, n * tall * 0.36, a * w * 0.2, side='vents', top='rib', tint=tone)
                    self.frame_box(mid + a * w * 0.25 + n * tall * 0.22, b * H * 0.16, n * tall * 0.22, a * w * 0.08, side='rib', top='rib', tint=tone)
                else:                           # a pump: drum on a foot, standing out of the trench floor
                    R = min(H * 0.28, w * 0.24)
                    self.rod([(R, 0), (R, tall * 0.5), (R * 0.62, tall * 0.62), (R * 0.62, tall * 0.9), (0, tall * 0.9)], mid, n, 8, kind='rib', tint=np.minimum(tone * 1.3, 1))

    def rail(self, pts, h=1.2, gap=4.0, tint=(0.5, 0.4, 0.2)):
        with self.near():
            for a, b in zip(pts[:-1], pts[1:]):
                a, b = np.asarray(a, dtype=float), np.asarray(b, dtype=float)
                n = max(1, int(np.linalg.norm(b - a) / gap))
                for i in range(n + 1):
                    p = a + (b - a) * i / n
                    self.beam(p, p + (0, h, 0), 0.12, tint=tint)
                for t in (0.55, 1.0):
                    self.beam(a + (0, h * t, 0), b + (0, h * t, 0), 0.1, tint=tint)

    def truss(self, a, b, w, bays, t=0.9, tint=0.5):
        """Square lattice girder from a to b."""
        a, b = np.asarray(a, dtype=float), np.asarray(b, dtype=float)
        d = unit(b - a)
        s = unit(np.cross(d, (0, 1, 0) if abs(d[1]) < 0.9 else (1, 0, 0))) * w / 2
        q = unit(np.cross(s, d)) * w / 2
        c = [-s - q, s - q, s + q, -s + q]
        for k in c:
            self.beam(a + k, b + k, t, tint=tint)
        with self.near():
            for i in range(bays):
                p0, p1 = a + (b - a) * i / bays, a + (b - a) * (i + 1) / bays
                for j in range(4):
                    k, m = c[j], c[(j + 1) % 4]
                    self.beam(p0 + k, p0 + m, t * 0.6, tint=tint)
                    self.beam(p0 + (k if i % 2 else m), p1 + (m if i % 2 else k), t * 0.5, tint=tint)

    def mast(self, p, h, r=0.8, arms=3, tint=0.45, lamp=None, axis=(0, 1, 0)):
        p, ax = np.asarray(p, dtype=float), unit(axis)
        self.rod([(r, 0), (r * 0.8, h * 0.4), (r * 0.45, h * 0.42), (r * 0.25, h), (0, h)], p, ax, 6, tint=tint)
        with self.near():
            for i in range(arms):
                q = p + ax * h * (0.45 + 0.45 * i / max(1, arms))
                w = r * (5 - i)
                self.beam(q - (w, 0, 0), q + (w, 0, 0), r * 0.3, tint=tint)
                for s in (-1, 1):
                    self.beam(q + (s * w, 0, 0), q + (s * w, h * 0.06, 0), r * 0.25, tint=tint)
        if lamp:
            self.lamp(p + ax * h, *lamp)

    def letters(self, text, c, u, v, height, tint=0.3, lift=0.12):
        """Stencil characters laid on a surface; u is reading direction, v up."""
        u, v, c = unit(u), unit(v), np.asarray(c, dtype=float)
        n = np.cross(u, v)
        k = height / 6
        with self.near():
            for i, ch in enumerate(text):
                for x0, y0, x1, y1 in _FONT.get(ch, []):
                    off = i * 5.7 - (5.7 * len(text) - 1.7) / 2
                    a, b = np.array([x0 + off, y0 - 3]) * k, np.array([x1 + off, y1 - 3]) * k
                    d = unit(b - a) * k * 0.4
                    s = np.array([-d[1], d[0]])
                    self.face([c + n * lift + u * q[0] + v * q[1] for q in (a - d - s, b + d - s, b + d + s, a - d + s)], 'plate', tint)

    def lamp(self, pos, color, blink=0.0, phase=0.0, size=1.6):
        self.empties.append((f'light{len(self.empties)}', tuple(np.asarray(pos, dtype=float)), dict(color=color, blink=float(blink), phase=float(phase), size=float(size))))


def _cut_corners(sec):
    """Cut the outer corners of a section back by up to a metre. The points it adds have the kind 'edge'."""
    # Two spans that meet flush leave the same point twice: the first one covers nothing.
    sec = [q for i, q in enumerate(sec) if math.hypot(q[0] - sec[(i + 1) % len(sec)][0], q[1] - sec[(i + 1) % len(sec)][1]) > 1e-4]
    p = np.array([q[:2] for q in sec], dtype=float)
    out = []
    for i, q in enumerate(sec):
        a, b = p[i] - p[i - 1], p[(i + 1) % len(sec)] - p[i]
        la, lb = np.linalg.norm(a), np.linalg.norm(b)
        r = min(0.9, la * 0.3, lb * 0.3)
        turn = math.atan2(a[0] * b[1] - a[1] * b[0], a @ b) if min(la, lb) > 1e-4 else 0
        if r < 0.45 or turn < math.radians(20) or q[2] is None or sec[i - 1][2] is None:
            out.append(q)
            continue
        tint = np.maximum(q[3], sec[i - 1][3])
        out += [(*(p[i] - a / la * r), 'edge', tint), (*(p[i] + b / lb * r), q[2], q[3])]
    return out


class _Near:
    """Faces made inside `with ship.near():` are left out of the far mesh."""

    def __init__(self, ship):
        self.s = ship

    def __enter__(self):
        self.old, self.s.far = self.s.far, False

    def __exit__(self, *_):
        self.s.far = self.old


def section(half, y0, y1, right, left=None, top=(('plate', 1, 0),), bottom=(('plate', 1, 0),), tint=1.0):
    """
    Closed section. half(y) is the half width at y. right and left list the flank from
    the keel up, top and bottom list the deck from starboard to port: (kind, share, inset[, tint]).
    """
    def spans(items, a, b):
        total = sum(i[1] for i in items)
        s = a
        for i in items:
            e = s + (b - a) * i[1] / total
            yield i[0], s, e, i[2], (np.asarray(i[3]) if len(i) > 3 else tint)
            s = e
    out = []
    for kind, a, b, ins, t in spans(right, y0, y1):
        out += [(half(a) - ins, a, kind, t), (half(b) - ins, b, 'plate', 0.8)]
    w = out[-1][0]
    lw = half(y1) - list(left or right)[-1][2]
    for kind, a, b, ins, t in spans(top, w, -lw):
        out += [(a, y1 - ins, kind, t), (b, y1 - ins, 'plate', 0.8)]
    for kind, a, b, ins, t in list(spans(left or right, y0, y1))[::-1]:
        out += [(-half(b) + ins, b, kind, t), (-half(a) + ins, a, 'plate', 0.8)]
    w, rw = out[-1][0], half(y0) - right[0][2]
    for kind, a, b, ins, t in spans(bottom, w, rw):
        out += [(a, y0 + ins, kind, t), (b, y0 + ins, 'plate', 0.8)]
    return out


def facing(s, bl, br, tr, tl, ref, kind='plate', tint=1.0):
    """wall(), turned over if needed so that it faces ref and stays upright."""
    n = np.cross(np.subtract(br, bl), np.subtract(tl, bl))
    if np.dot(n, ref) < 0:
        bl, br, tr, tl = br, bl, tl, tr
    s.wall(bl, br, tr, tl, kind, tint)


def wing(s, side, st, edge, tint=1.0, clutter=1.0):
    """Slab wing from stations (x, z lead, z trail, y low, y high) out from the root; edge lists (kind, share[, tint])."""
    P = lambda q, z, y: (side * q[0], y, z)
    total = sum(e[1] for e in edge)
    C, tip = 0.7, st[-1]
    # Top and bottom stop short of the rim by C, and the rim's own height by C: the strip between is the cut edge.
    X = lambda q: (q[0] - (C if q is tip else 0),)
    for a, b in zip(st[:-1], st[1:]):
        for k, up in ((4, 1), (3, -1)):
            facing(s, P(X(a), a[2] - C, a[k]), P(X(b), b[2] - C, b[k]), P(X(b), b[1] + C, b[k]), P(X(a), a[1] + C, a[k]), (0, up, 0), 'plate', tint)
            for i, d in ((1, 1), (2, -1)):
                flat, out = (0, up, 0), unit(np.multiply(np.cross(np.subtract(P(b, b[i], 0), P(a, a[i], 0)), (0, 1, 0)), 1))
                out = out if out[2] * d < 0 else -out
                s.chamfer([P(X(a), a[i] + d * C, a[k]), P(X(b), b[i] + d * C, b[k]), P(b, b[i], b[k] - up * C), P(a, a[i], a[k] - up * C)], [flat, flat, out, out], tint)
            if b is tip:
                flat, out = (0, up, 0), (side, 0, 0)
                s.chamfer([P(X(b), b[1] + C, b[k]), P(X(b), b[2] - C, b[k]), P(b, b[2], b[k] - up * C), P(b, b[1], b[k] - up * C)], [flat, flat, out, out], tint)
        z0, z1 = max(a[1], b[1]), min(a[2], b[2])      # only where both ends have wing under them
        s.clutter(P(a, z0, a[4]), (0, 0, z1 - z0), np.subtract(P(b, z0, b[4]), P(a, z0, a[4])), 'plate', clutter * 1.6, tint, up=(0, 1, 0))
    runs = [((a, 1), (b, 1), (0, 0, -1)) for a, b in zip(st[:-1], st[1:])] + [((a, 2), (b, 2), (0, 0, 1)) for a, b in zip(st[:-1], st[1:])]
    runs.append(((st[-1], 1), (st[-1], 2), (side, 0, 0)))
    for (a, i), (b, j), ref in runs:
        t = 0
        for e in edge:
            f0, f1 = t / total, (t + e[1]) / total
            y = lambda q, f: q[3] + C + (q[4] - q[3] - 2 * C) * f
            facing(s, P(a, a[i], y(a, f0)), P(b, b[j], y(b, f0)), P(b, b[j], y(b, f1)), P(a, a[i], y(a, f1)), ref, e[0], e[2] if len(e) > 2 else tint)
            t += e[1]


def stack(s, x, z, y, levels, taper=1.0):
    """Storeys on top of each other: (kind, height, half x, half z[, tint, dx, dz])."""
    for lv in levels:
        kind, h, hx, hz = lv[:4]
        t, dx, dz = (list(lv[4:]) + [0.9, 0, 0][len(lv) - 4:])[:3]
        s.box((x + dx, y + h / 2, z + dz), (hx * 2, h, hz * 2), side=kind, tint=t, bottom=True, taper=taper)
        s.clutter((x + dx - hx, y + h, z + dz - hz), (0, 0, 2 * hz), (2 * hx, 0, 0), 'plate', 1.2, t, up=(0, 1, 0))
        y += h
    return y


def barbette(s, x, y, z, up, depth, r=12.5, tint=0.85):
    """Round foot that carries a turret down to a sloping hull. y is the hardpoint height."""
    s.rod([(r + 2, -depth), (r + 1, -8.5), (r, -6.8), (0, -6.8)], (x, y, z), (0, up, 0), 20, kinds=['vents', 'plate', 'plate'], tint=tint)


# ---------------------------------------------------------------- shared rooms

def hangar(s, accent, seed):
    """
    The fly-through bay. The sim says x -100..100, y -36..36, z -130..50 is clear, so
    everything here is recessed: walls, galleries, cranes and stores sit behind those planes.
    """
    r = random.Random(seed)
    X, Y, Z0, Z1, D = 97, 36, -130, 50, 4.4
    for z, d in ((Z0, 1), (Z1, -1)):          # end walls, seven storeys, set back D metres
        back, y = z - d * D, -Y
        for kind, h in (('hangar', 14), ('rib', 2), ('decks', 12), ('machinery', 10), ('light', 2), ('doors', 6), ('decks', 12), ('vents', 6), ('pipes', 6), ('light', 2)):
            a, b = (-X, y, back), (X, y, back)
            if d < 0:
                a, b = b, a
            s.wall(a, b, (b[0], y + h, back), (a[0], y + h, back), kind, 1.0)
            if kind in ('machinery', 'pipes'):
                s.clutter(a, np.subtract(b, a), (0, h, 0), kind, 0.7, up=(0, 0, d))
            if kind in ('doors', 'decks'):      # a gallery with its rail
                s.box((0, y + 0.3, z - d * D * 0.52), (2 * X, 0.5, D * 0.94), tint=0.6, bottom=True)
                s.rail([(-X, y + 0.5, z - d * 0.3), (X, y + 0.5, z - d * 0.3)], gap=6)
            y += h
        for x in np.arange(-90, 91, 30):       # wall frames, flush with the clear plane
            s.box((x, 0, z - d * (D / 2 + 0.1)), (3, 72, D), side='rib', tint=0.8)
        with s.near():                          # stores and tugs parked in the wall bays
            x = -92
            while x < 88:
                w, h = r.uniform(2.5, 7), r.uniform(1.6, 4.5)
                if r.random() < 0.7:
                    s.box((x + w / 2, -Y + h / 2, z - d * D * 0.55), (w, h, D * r.uniform(0.5, 0.8)), side=r.choice(['plate', 'vents', 'machinery']),
                          tint=r.choice([0.8, 0.5, accent, (0.55, 0.3, 0.2), (0.35, 0.42, 0.45)]))
                x += w + r.uniform(0.6, 6)
    # Deck: plating just under the clear space, painted lines just above the plating.
    F, n = -Y - 0.3, 0.12
    s.wall((-100, F, Z1 + D), (100, F, Z1 + D), (100, F, Z0 - D), (-100, F, Z0 - D), 'plate', 0.62)
    strip = lambda x0, z0, x1, z1, kind, t=1.0: s.wall((x0, F + n, z1), (x1, F + n, z1), (x1, F + n, z0), (x0, F + n, z0), kind, t)
    for z in (Z0 + 3, Z1 - 5):
        strip(-100, z, 100, z + 2, 'hazard')
    for z in (-72, -8):
        strip(-100, z - 0.6, 100, z + 0.6, 'light')
    for x in (-99, 97):
        s.wall((x + 2, F + n, Z1), (x + 2, F + n, Z0), (x, F + n, Z0), (x, F + n, Z1), 'hazard')
    with s.near():
        for x, z in ((0, -40), (-66, -104), (-66, 24), (66, -104), (66, 24)):     # landing rings
            q = lambda t, R: (x + R * math.cos(t), F + n * 1.5, z + R * math.sin(t))
            for k in range(32):
                if k % 8 == 7:
                    continue
                a, b = 2 * PI * k / 32, 2 * PI * (k + 1) / 32
                s.face([q(b, 13), q(a, 13), q(a, 14), q(b, 14)], 'plate', accent)
                s.face([q(b, 9), q(a, 9), q(a, 9.3), q(b, 9.3)], 'plate', 0.25)
        for x in np.arange(-94, 95, 9.4):       # taxi dashes
            s.face([(x, F + n, -39.5), (x + 5, F + n, -39.5), (x + 5, F + n, -40.5), (x, F + n, -40.5)], 'plate', accent)
    # Overhead: a ceiling set back 7 m, beams and light bars flush, cranes stowed between the beams.
    T = Y + 7
    s.wall((-97, T, Z0 - D), (97, T, Z0 - D), (97, T, Z1 + D), (-97, T, Z1 + D), 'plate', 0.5)
    for q in (-1, 1):
        s.box((q * 98, Y + 3.6, (Z0 + Z1) / 2), (3, 7, Z1 - Z0 + 2 * D), side='rib', bottom=True, tint=0.7)
    for k, x in enumerate(np.arange(-88, 89, 22)):
        s.box((x, Y + 3.6, -40), (3.2, 7, 188), side='rib', bottom=True, tint=0.7)
        if x > 80:
            continue
        s.clutter((x + 2, T, Z0), (18, 0, 0), (0, 0, Z1 - Z0), 'pipes', 0.35, 0.8, up=(0, -1, 0), size=(1, 6, 1.6))
        for z in (-105, -62, -18, 25):
            y = T - 2.2
            s.box((x + 11, y + 0.5, z), (9, 1, 29), tint=0.5)
            s.wall((x + 7, y, z - 14), (x + 15, y, z - 14), (x + 15, y, z + 14), (x + 7, y, z + 14), 'light', 1.0)
        if k in (2, 5):
            s.truss((x + 11, Y + 2.4, Z0), (x + 11, Y + 2.4, Z1), 4, 21, 0.7, accent)
            s.box((x + 11, Y + 2.6, -80 + 20 * k), (8, 4.6, 9), side='machinery', bottom=True, tint=accent)


def turret(s, heavy, accent):
    """Twin gun house on a barbette. Origin is the hardpoint; the hull is 5 m below."""
    s.rod([(9.4, -7), (9.4, -4.4), (8.4, -3.6), (0, -3.6)], (0, 0, 0), (0, 1, 0), 20, kinds=['plate', 'rib', 'plate'], tint=0.8)
    s.rod([(7.6, -3.6), (7.6, -2.6), (0, -2.6)], (0, 0, 0), (0, 1, 0), 20, tint=0.5)
    s.box((0, 0.4, 1), (12, 6, 11), taper=0.8, side='plate')
    s.box((0, 0.6, -5.4), (9, 4, 4), taper=0.75, tint=0.8)
    s.box((0, 4.0, 2.5), (5, 1.6, 5), taper=0.8, tint=0.7)
    s.box((4.2, 4.2, 4.4), (1.6, 2, 1.6), tint=0.4)
    s.box((0, 0.2, 7.4), (8, 3.6, 2.4), side='machinery', tint=0.8)
    L = 19 if heavy else 23
    for q in ((-3, 3) if not heavy else (-3.6, 0, 3.6)):
        s.rod([(0.85, 0), (1.25, 0.2), (1.25, 5), (0.8, 5.4), (0.72, L - 3), (1.05, L - 2.8), (1.05, L), (0.55, L), (0.55, L - 2)], (q, 1.0, -6), (0, 0.1, -1), 8, tint=0.36)
        s.box((q, 1.0, -6.6), (2.4, 2.6, 2), tint=0.6)
    for q in (-1, 1):
        s.box((q * 6.2, -0.2, 2), (1, 3.2, 6), tint=accent)
        for k in range(4):
            s.beam((q * 5.6, -2 + k * 1.0, 5.4), (q * 5.6, -2 + k * 1.0, 6.6), 0.16, tint=0.3)


def shieldgen(s, accent, dark):
    """Field coil: stacked rings round a core inside four pylons. Sphere radius 25, hull about 12 m below."""
    s.rod([(23, -14), (23, -9), (20, -8), (0, -8)], (0, 0, 0), (0, 1, 0), 28, kinds=['plate', 'rib', 'plate'], tint=dark)
    s.rod([(9, -8), (9, 14), (6, 17), (0, 17)], (0, 0, 0), (0, 1, 0), 20, kinds=['light', 'plate', 'plate'], tint=1.0)
    for k, y in enumerate((-5.5, 0.5, 6.5, 12.0)):
        R = (18, 17, 15, 12)[k]
        s.rod([(R - 3.2, y), (R - 0.7, y), (R, y + 0.7), (R, y + 2.4), (R - 0.7, y + 3.1), (R - 3.2, y + 3.1), (R - 3.2, y)], (0, 0, 0), (0, 1, 0), 28,
              kinds=['plate', 'plate', 'rib', 'plate', 'plate', 'plate'], tint=accent if k == 3 else 0.9)
    for k in range(4):
        a = PI / 4 + k * PI / 2
        c = np.array([math.cos(a), 0, math.sin(a)])
        t = np.array([-c[2], 0, c[0]])
        s.frame_box(c * 18.4 + (0, 2, 0), t * 1.6, (0, 12, 0), c * 2.6, side='machinery', tint=0.75, taper=0.7)
        s.beam(c * 17 + (0, 13, 0), (0, 16, 0), 1.2, tint=0.5)
    s.rod([(1.2, 17), (0.5, 24), (0, 24)], (0, 0, 0), (0, 1, 0), 8, tint=0.4)


def nozzle(s, accent, dark, blunt):
    """Main engine bell, origin at the hardpoint (z 392). Core face at z -14."""
    s.rod([(24, -40), (28.5, -34), (29.5, -16), (28.4, -14), (28.4, -6), (29.6, -4), (28.6 if not blunt else 29.6, 18 if not blunt else 26), (26.6, 29.8), (25.0, 29.8), (24.4, 14), (22, -8), (21, -14), (0, -14)],
          (0, 0, 0), (0, 0, 1), 36, kinds=['plate', 'vents', 'plate', 'machinery', 'plate', 'vents', 'plate', 'plate', 'rib', 'rib', 'plate', 'plate'], tint=dark)
    n = 12 if not blunt else 8
    for k in range(n):
        a = 2 * PI * k / n
        c = np.array([math.cos(a), math.sin(a), 0])
        t = np.array([-c[1], c[0], 0])
        s.frame_box(c * 29.4 + (0, 0, 4), t * (1.7 if not blunt else 3.4), c * 1.0, (0, 0, 17), tint=accent if k % 3 == 0 else 0.7)
        with s.near():
            s.beam(c * 27.5 + (0, 0, -36), c * 30.0 + (0, 0, -12), 1.1, tint=0.4)
            s.beam(c * 21 + (0, 0, -11), c * 4 + (0, 0, -11), 0.9, tint=0.25)
    s.rod([(5, -14), (4.4, -8), (0, -3)], (0, 0, 0), (0, 0, 1), 14, tint=0.4)


def bridge(s, accent):
    """Glazed command deck, origin at the hardpoint (z 130), facing the bow."""
    s.frame_box((0, -6, 2), (15.5, 0, 0), (0, 4, 0), (0, 0, 9), side='deck', tint=0.95, bottom=True)
    s.frame_box((0, 1.5, 1), (16, 0, 0), (0, 3.4, 0), (0, 0, 10.5), side='decks', tint=1.0, taper=0.93, bottom=True)
    s.frame_box((0, 6.4, 2.5), (13, 0, 0), (0, 1.5, 0), (0, 0, 8), side='deck', tint=0.8, taper=0.9)
    s.box((0, 4.9, -9.4), (30, 0.5, 3), tint=accent, bottom=True)
    s.box((0, -2.2, -10), (33, 0.5, 4), tint=0.7, bottom=True)
    s.rail([(-16, -2, -11.8), (16, -2, -11.8)], gap=3)
    for x in (-9, 9):
        s.mast((x, 7.6, 4), 4, 0.3, 1)
    s.rod([(2.4, 0), (2.4, 1), (1.6, 2.6), (0, 3.2)], (0, 7.8, 2), (0, 1, 0), 12, tint=0.7)


def dish(s, r):
    """Search radar, origin at its bearing; spins about y."""
    s.rod([(0.9, 0), (0.7, 4), (0, 4)], (0, 0, 0), (0, 1, 0), 8, tint=0.4)
    s.frame_box((0, 5.6, 0), (r, 0, 0), (0, 1.9, 0), (0, 0, 0.35), side='vents', tint=0.8, bottom=True)
    for k in np.linspace(-r, r, 7):
        s.beam((k, 3.9, 0.3), (k * 0.5, 4.2, 2.6), 0.22, tint=0.4)
    s.beam((-r, 5.5, 0.6), (r, 5.5, 0.6), 0.5, tint=0.4)


# -------------------------------------------------------------------- output

def _mesh(name, faces, mats, dist, ao=True):
    """Merge faces to one Blender mesh with smooth-free normals, UVs and occlusion in the colour."""
    verts = to_blender(np.concatenate([f[0] for f in faces]))
    counts = np.array([len(f[0]) for f in faces])
    starts = np.concatenate([[0], np.cumsum(counts)[:-1]])
    me = bpy.data.meshes.new(name)
    me.vertices.add(len(verts))
    me.vertices.foreach_set('co', verts.astype(np.float32).ravel())
    me.loops.add(len(verts))
    me.loops.foreach_set('vertex_index', np.arange(len(verts), dtype=np.int32))
    me.polygons.add(len(faces))
    me.polygons.foreach_set('loop_start', starts.astype(np.int32))
    me.polygons.foreach_set('material_index', np.array([f[2] for f in faces], dtype=np.int32))
    me.update(calc_edges=True)
    uv = me.uv_layers.new(name='UVMap')
    uv.data.foreach_set('uv', np.concatenate([f[1] for f in faces]).astype(np.float32).ravel())
    tint = np.repeat(np.array([f[3] for f in faces]), counts, axis=0)
    shade = np.ones(len(verts))
    if ao:
        shade = _occlusion(verts, starts, counts, faces, dist)
    rgba = np.ones((len(verts), 4), np.float32)
    rgba[:, :3] = np.clip(tint * shade[:, None], 0, 1)
    c = me.color_attributes.new('Color', 'BYTE_COLOR', 'CORNER')
    c.data.foreach_set('color', rgba.ravel())
    me.color_attributes.active_color = c
    me.color_attributes.render_color_index = 0
    for m in mats:
        me.materials.append(m)
    # Flat everywhere, except on cut edges and round things, which bring their own.
    flat = []
    for f in faces:
        if f[5] is not None:
            flat.append(np.asarray(f[5], dtype=float))
            continue
        p = f[0]
        n = np.cross(p[1] - p[0], p[2] - p[0])
        if np.linalg.norm(n) < 1e-6:
            n = np.cross(p[2] - p[0], p[-1] - p[0])
        flat.append(np.repeat(unit(n)[None], len(p), 0))
    me.polygons.foreach_set('use_smooth', [True] * len(faces))
    me.normals_split_custom_set(to_blender(np.concatenate(flat)).tolist())
    return me


def _occlusion(verts, starts, counts, faces, dist, rays=14):
    """Cosine-weighted rays from every corner, pulled in towards its face centre; far hits count less."""
    solid = [i for i, f in enumerate(faces) if f[4] or np.ptp(f[0], axis=0).max() > 5]
    tree = BVHTree.FromPolygons([tuple(v) for v in verts], [tuple(range(starts[i], starts[i] + counts[i])) for i in solid])
    rng = np.random.default_rng(5)
    k = (np.arange(rays) + 0.5) / rays
    phi = PI * (1 + 5 ** 0.5) * np.arange(rays)
    dirs = np.stack([np.sqrt(k) * np.cos(phi), np.sqrt(k) * np.sin(phi), np.sqrt(1 - k)], 1)
    out = np.ones(len(verts))
    memo = {}
    for i, f in enumerate(faces):
        s, c = starts[i], counts[i]
        p = verts[s:s + c]
        n = np.cross(p[1] - p[0], p[2] - p[0])
        if np.linalg.norm(n) < 1e-7:
            n = np.cross(p[2] - p[0], p[-1] - p[0])
        n = unit(n)
        t = unit(np.cross(n, (0, 0, 1) if abs(n[2]) < 0.9 else (1, 0, 0)))
        b = np.cross(n, t)
        mid = p.mean(0)
        small = np.ptp(p, axis=0).max() < 5
        spots = [mid] if small else p + (mid - p) * 0.06
        val = []
        for q in spots:
            key = (tuple(np.round(q * 2).astype(int)), tuple(np.round(n * 4).astype(int)))
            if key not in memo:
                a = rng.random() * 2 * PI
                ca, sa = math.cos(a), math.sin(a)
                o = Vector(q + n * 0.25)
                miss = 0.0
                for d in dirs:
                    w = t * (d[0] * ca - d[1] * sa) + b * (d[0] * sa + d[1] * ca) + n * d[2]
                    hit = tree.ray_cast(o, Vector(w), dist)[3]
                    miss += 1 if hit is None else (hit / dist) ** 0.7 * 0.8
                memo[key] = miss / rays
            val.append(memo[key])
        out[s:s + c] = 0.22 + 0.78 * np.array(val if not small else val * c) ** 1.1
    return out


def tris(faces):
    return sum(len(f[0]) - 2 for f in faces)


def check(s):
    """The model must agree with src/shared/map.ts: overall size, and a hangar with nothing in it."""
    lo, hi = np.full(3, 1e9), np.full(3, -1e9)

    def grow(faces, pos, turn=1):
        nonlocal lo, hi
        p = np.concatenate([f[0] for f in faces]) * (turn, turn, 1) + pos
        lo, hi = np.minimum(lo, p.min(0)), np.maximum(hi, p.max(0))
    grow(s.parts['body'].f, (0, 0, 0))
    for kind, pos, up in HARDPOINTS:
        grow(s.parts[kind].f, pos, up)
    for name, (pos, _) in s.spins.items():
        grow(s.parts[name].f, pos)
    size = hi - lo
    print('SIZE', np.round(size, 1).tolist(), 'from', np.round(lo, 1).tolist(), 'to', np.round(hi, 1).tolist(), flush=True)
    a, b = np.array([-104, -36, -130]) + (0, .02, .02), np.array([104, 36, 50]) - (0, .02, .02)
    bad = [f for f in s.parts['body'].f if (f[0].min(0) < b).all() and (f[0].max(0) > a).all()]
    for f in bad[:8]:
        print('WARN in the hangar:', np.round(f[0].min(0), 1).tolist(), np.round(f[0].max(0), 1).tolist())
    assert not bad, f'{len(bad)} faces inside the clear hangar'
    assert (abs(size - (416, 284, 822)) < 3).all(), 'overall size differs from CAPITAL_SIZE'


def finish(s, pal, seed, size, first_id):
    """Paint the sheets, build the meshes, place the hardpoints, write the GLB."""
    t0 = time.time()
    check(s)
    link = bpy.context.scene.collection.objects.link
    with tempfile.TemporaryDirectory() as tmp:
        mats = []
        for k, fn in (('plate', sheets.plate_sheet), ('trim', sheets.trim_sheet)):
            t = time.time()
            maps = fn(size, pal, seed)
            if k == 'plate':
                maps['emit'][:] = 0
            # Painted large, stored at 1024: from 40 m off the hull the two look alike.
            mats.append(export.material(k, maps, tmp, dict.fromkeys(('base', 'normal', 'orm', 'emit'), min(size, 1024))))
            print(f'PAINT {k} {size} px {time.time() - t:.1f} s', flush=True)
            del maps
        root = bpy.data.objects.new(s.name, None)
        link(root)

        def put(name, me, pos=(0, 0, 0), turn=False, **props):
            o = bpy.data.objects.new(name, me)
            link(o)
            o.location = to_blender(np.array(pos, dtype=float))
            if turn:
                o.rotation_euler = (0, PI, 0)      # roll about the hull axis, for mounts under the keel
            o.parent = root
            for k, v in props.items():
                o[k] = v
            return o
        body = s.parts['body'].f
        t = time.time()
        put('body', _mesh('body', body, mats, 38))
        far = [f for f in body if f[4]]
        put('lod1', _mesh('lod1', far, mats, 38))
        print(f'MESH body {tris(body)} triangles, far {tris(far)}, occlusion {time.time() - t:.1f} s', flush=True)
        shared = {k: _mesh(k, s.parts[k].f, mats, 14) for k in ('turret', 'shieldgen', 'engine', 'bridge')}
        total = tris(body)
        for i, (kind, pos, up) in enumerate(HARDPOINTS):
            put(str(first_id + i), shared[kind], pos, up < 0, kind=kind, hardpoint=i)
            total += tris(s.parts[kind].f)
        for name, (pos, rate) in s.spins.items():
            put(name, _mesh(name, s.parts[name].f, mats, 10), pos, spin=float(rate))
            total += tris(s.parts[name].f)
        for name, pos, props in s.empties:
            put(name, None, pos, **props)
        path = export.write(root, s.name, 84, export_vertex_color='NAME', export_vertex_color_name='Color')
    print('DONE', json.dumps(dict(name=s.name, triangles=total, lod_triangles=tris(far), bytes=os.path.getsize(path), seconds=round(time.time() - t0), peak_mb=export.peak_mb())), flush=True)


def size_arg():
    args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    return int(args[0]) if args else 1024
