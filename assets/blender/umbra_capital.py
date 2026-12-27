"""
Umbra Syndicate carrier. A warship made from other ships: a split ram prow, slab armour
hung over open frames, one flank rebuilt with cargo modules, heavy triple guns.
Everything stays inside CAPITAL_HULL in src/shared/map.ts.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np

from vslib import capital as C
from vslib import export, sheets

RED = (1.0, 0.26, 0.20)
RUST = (0.95, 0.62, 0.46)
STEEL = (1.0, 1.0, 1.0)
DARK = 0.55
SHADE = 0.75


def shape(*rows):
    y, w = zip(*rows)
    return lambda q: float(np.interp(q, y, w))


def slabs(s, side, x, y0, y1, zs, thick=3.0, seed=0, tilt=0.0):
    """Armour plates of unequal length bolted over a flank, with gaps that show the frame."""
    r = np.random.default_rng(seed)
    for a, b in zip(zs[:-1], zs[1:]):
        t = [STEEL, 0.8, RUST, 0.68, 0.9][int(r.integers(5))]
        lo, hi = y0 + r.uniform(0, 3), y1 - r.uniform(0, 4)
        m = (lo + hi) / 2
        s.frame_box((side * (x + thick / 2), m, (a + b) / 2), (0, 0, (b - a) / 2 - r.uniform(.5, 1.4)), (side * thick / 2, 0, 0), (tilt * side, (hi - lo) / 2, 0), side='plate', tint=t, taper=0.95)
        with s.near():
            for z in np.arange(a + 3, b - 2, 6):       # standoff brackets
                for y in (lo + 1, hi - 1):
                    s.box((side * (x + thick + .3), y, z), (.8, 1.4, 1.6), tint=0.4)


def build():
    s = C.Capital('umbra-capital', 77)

    # Split prow: two unequal rams with a gun-deck of machinery between them.
    for q, z0, w, tint in ((-1, -400, 13, STEEL), (1, -374, 10, RUST)):
        x = q * (34 - w)
        pts = lambda k: (x + q * (1 - k) * 4)
        for a, b, ha, hb in ((z0, z0 + 26, 5, 15), (z0 + 26, -262, 15, 23)):
            for ref, y in ((1, 1), (-1, -1)):
                C.facing(s, (x - w, -4 + y * ha, a), (x - w, -4 + y * hb, b), (x + w, -4 + y * hb, b), (x + w, -4 + y * ha, a), (0, ref, 0), 'plate', tint)
                s.clutter((x - w, -4 + y * ha, a), (0, y * (hb - ha), b - a), (2 * w, 0, 0), 'plate', 2.2, tint, up=(0, ref, 0))
            for sx in (-1, 1):
                inner = sx != q
                C.facing(s, (x + sx * w, -4 - ha, a), (x + sx * w, -4 - hb, b), (x + sx * w, -4 + hb, b), (x + sx * w, -4 + ha, a), (sx, 0, 0), 'machinery' if inner else 'plate', SHADE if inner else tint)
        C.facing(s, (x - w, -9, z0), (x + w, -9, z0), (x + w, 1, z0), (x - w, 1, z0), (0, 0, -1), 'vents', DARK)
        s.box((x + q * w * .7, -4, z0 + 60), (w * .8, 34, 3), side='rib', tint=DARK, bottom=True)
        s.lamp((x, -4, z0 - .5), '#ff3020', 0.8, 0.3 * q, 1.6)
        _ = pts
    core = C.section(shape((-20, 15), (12, 15)), -20, 12, [('pipes', 6, 0, SHADE), ('machinery', 10, 1.5, SHADE), ('decks', 12, 0), ('vents', 4, 1)], top=[('machinery', 1, 0, SHADE)], bottom=[('machinery', 1, 0, DARK)])
    s.sweep(core, [(-352, .8, .8), (-262, 1, 1)], cy=-4, clutter=1.6)
    for x, y in ((-5, 2), (5, 2), (0, -9)):       # fixed battery between the rams
        s.rod([(0, 0), (1.0, 0), (1.5, .5), (1.5, 8), (1.1, 9), (1.4, 36), (2.2, 37), (2.2, 48)], (x, y, -397 if y > 0 else -390), (0, 0, 1), 10, tint=0.42)

    # Fore hull: a stepped block with its port side stripped to the frames.
    fw = shape((-48, 46), (-34, 66), (30, 66), (31, 52), (48, 46))
    star = [('plate', 14, 0), ('machinery', 9, 4, SHADE), ('plate', 12, 0), ('decks', 12, 1), ('vents', 6, 2), ('plate', 25, 0), ('decks', 12, .8), ('plate', 6, 0)]
    port = [('plate', 14, 0), ('machinery', 10, 9, SHADE), ('rib', 2, 0), ('machinery', 10, 9, SHADE), ('rib', 2, 0), ('machinery', 10, 9, SHADE), ('rib', 2, 0), ('decks', 12, 5), ('plate', 16, 0), ('decks', 12, .8), ('plate', 6, 0)]
    fore = C.section(fw, -48, 48, star, port, top=[('plate', 14, 0), ('machinery', 14, 4, SHADE), ('plate', 30, 0, RUST), ('pipes', 6, 2, SHADE), ('plate', 26, 0)], bottom=[('machinery', 20, 3, DARK), ('plate', 40, 0), ('machinery', 20, 3, DARK)])
    s.sweep(fore, [(-268, .74, .68), (-250, .78, .74), (-249.9, .9, .88), (-205, .94, .92), (-204.9, 1, 1), (-134.6, 1, 1)], cap=(True, False))
    slabs(s, 1, 65, -30, 4, (-202, -180, -164, -138), 3.5, 3)
    slabs(s, 1, 65, 8, 29, (-200, -170, -136), 3, 4)
    slabs(s, -1, 65, -32, -12, (-202, -176, -150, -134), 3, 5)
    for z in (-200, -186, -172, -158, -144):       # bare frames
        s.box((-64.5, 2, z), (5, 62, 2.2), side='rib', tint=DARK, bottom=True)
    for y in (-8, 14):
        s.beam((-66, y, -204), (-66, y, -132), 1.6, tint=0.45)
    for k in range(3):                              # field repair, still in primer
        s.frame_box((-67, 16 - k * 5, -168 + k * 9), (0, 0, 9), (-.7, 0, 0), (0, 4, 0), tint=(1.0, .5, .3))
    for up in (1, -1):
        C.barbette(s, 0, 53 * up, -230, up, 20, 14, DARK)

    # Hangar block.
    for up in (1, -1):
        w = shape((36, 99), (60, 99), (60.5, 88), (72, 86)) if up > 0 else shape((-72, 86), (-60.5, 88), (-60, 99), (-36, 99))
        side = [('hazard', 2, 0), ('machinery', 9, 4, SHADE), ('plate', 13, 0), ('decks', 12, 0)]
        lid = [('plate', 30, 0), ('machinery', 14, 4, SHADE), ('plate', 40, 0, RUST), ('pipes', 6, 2, SHADE), ('plate', 32, 0), ('machinery', 20, 4, SHADE), ('plate', 30, 0)]
        sec = C.section(w, 36, 72, side, top=lid, bottom=[(None, 1, 0)]) if up > 0 else C.section(w, -72, -36, side[::-1], bottom=lid, top=[(None, 1, 0)])
        s.sweep(sec, [(-136, 1, 1), (56, 1, 1)], cy=36 * up, clutter=1.2)
        for q in (-1, 1):
            slabs(s, q, 97.2, 47 * up - 6.5, 47 * up + 6.5, (-131, -98, -72, -30, 6, 28, 51), 2.6, 9 + q + up)
            s.box((q * 34, 73 * up, 10 * q), (22, 5, 48), side='deck', tint=0.95, bottom=True)
            s.box((q * 40, 73 * up, -100), (30, 4, 28), side='vents', tint=0.9, bottom=True)
            C.barbette(s, q * 72, 77 * up, -40, up, 12, 13.5, DARK)
        for z in (-110, 4):
            s.truss((-84, 75 * up, z), (84, 75 * up, z), 4, 20, 0.8, 0.5)
    for q in (-1, 1):
        for z in (-138, 58):
            s.box((q * 84, 0, z), (30, 74, 11), side='machinery', tint=SHADE, bottom=True)
            s.box((q * 96, 0, z), (7, 74, 14), side='rib', tint=RED if q * z > 0 else 0.7, bottom=True)
            for y in (-24, 0, 24):
                s.lamp((q * 101, y, z), '#ff6a30', 0.8, 0.1 * (y + 24) / 8, 1.4)
    C.hangar(s, RED, 6)

    # Aft hull: broad citadel, cargo modules on the port flank, armour on the other.
    aw = shape((-62, 70), (-44, 91), (26, 91), (27, 80), (62, 74))
    star = [('plate', 18, 0), ('machinery', 10, 5, SHADE), ('plate', 10, 0), ('decks', 12, 1), ('plate', 20, 0), ('machinery', 10, 6, SHADE), ('plate', 9, 0), ('decks', 12, .8), ('vents', 6, 1), ('plate', 7, 0), ('decks', 10, .8)]
    port = [('plate', 18, 0), ('machinery', 10, 12, SHADE), ('rib', 2, 12), ('machinery', 10, 12, SHADE), ('rib', 2, 12), ('machinery', 10, 12, SHADE), ('rib', 2, 12), ('machinery', 10, 12, SHADE), ('decks', 12, 6), ('plate', 13, 0), ('decks', 12, .8), ('vents', 6, 1), ('plate', 7, 0), ('decks', 10, .8)]
    aft = C.section(aw, -62, 62, star, port, top=[('plate', 30, 0), ('machinery', 16, 5, SHADE), ('plate', 50, 0), ('machinery', 10, 4, SHADE), ('plate', 42, 0, RUST)],
                    bottom=[('machinery', 24, 4, DARK), ('plate', 26, 0), ('pipes', 6, 2, DARK), ('plate', 40, 0), ('machinery', 24, 4, DARK)])
    s.sweep(aft, [(54.6, 1, 1), (276, 1, 1), (276.1, .93, .92), (328, .90, .88)], cap=(False, True))
    slabs(s, 1, 89.5, -40, -14, (60, 92, 118, 124), 3.5, 21)
    slabs(s, 1, 89.5, 2, 25, (60, 84, 122), 3.5, 22)
    slabs(s, -1, 79, 30, 58, (56, 88, 104, 150, 190, 236, 272), 3, 23)
    slabs(s, 1, 79, 32, 48, (64, 120, 158, 214, 270), 2.6, 24)
    r = s.rng
    for k in range(4):                              # containers slung in the open port bay
        for j in range(3):
            if r.random() < .2:
                continue
            s.box((-86, -36 + j * 13, 64 + k * 14.4), (9.5, 11.6, 13.4), side=r.choice(['vents', 'doors', 'plate']), tint=r.choice([RUST, 0.8, (.7, .85, .95), RED, .6]), bottom=True)
    for z in (58, 72.5, 87, 101, 116):
        s.box((-90, -22, z), (2.4, 42, 1.4), side='rib', tint=DARK, bottom=True)
    for q in (-1, 1):
        C.barbette(s, q * 68, 67, 290, 1, 30, 14, DARK)
        s.box((q * 62, 42, 290), (34, 34, 50), side='machinery', tint=SHADE)
        s.box((q * 64, 40, 290), (34, 28, 40), side='plate', tint=RUST if q < 0 else 0.9)

    # Stub wings: a girder and slab each side, not a matched pair.
    C.wing(s, -1, [(84, 126, 294, -18, 2), (150, 126, 294, -18, 2), (150.1, 140, 270, -18, 2), (208, 168, 262, -16, 0)], [('plate', 5), ('machinery', 7, SHADE), ('deck', 4), ('plate', 4)], RUST, 1.4)
    C.wing(s, 1, [(84, 128, 260, -18, 2), (140, 150, 292, -18, 2), (207, 164, 292, -18, 1)], [('plate', 9), ('deck', 4), ('plate', 7)], 0.92, 1.4)
    for q in (-1, 1):
        s.truss((q * 96, -21, 150), (q * 200, -20, 196), 7, 10, 1.1, 0.5)
        s.truss((q * 96, 6, 282 if q < 0 else 250), (q * 160, 5, 250), 6, 6, 1.0, 0.5)
        s.box((q * 116, 5, 180), (34, 7, 44), side='machinery', tint=SHADE)
        s.box((q * 206.4, -8, 214), (2.4, 12, 60), side='rib', tint=RED, bottom=True)
        s.lamp((q * 208, -4, 176), '#ff3a2a' if q < 0 else '#38ff7a', 0, 0, 2.4)

    # Citadel, tower and a lopsided head.
    y = C.stack(s, 0, 180, 61, [('machinery', 9, 50, 74, SHADE, -6), ('plate', 7, 47, 70, RUST, -6), ('decks', 12, 36, 52, .95, 4)])
    y = C.stack(s, 0, 170, y, [('plate', 12, 24, 37, .85), ('decks', 12, 22, 35, 1.0), ('machinery', 8, 19, 32, SHADE), ('plate', 14, 23, 36, STEEL), ('decks', 12, 21, 34, 1.0), ('machinery', 10, 18, 31, SHADE)])
    s.truss((21, 86, 202), (21, 156, 196), 7, 11, 1.0, 0.5)
    s.box((-23, 120, 172), (4, 60, 16), side='pipes', tint=SHADE)
    s.frame_box((0, 104, 134), (17, 0, 0), (0, 20, 0), (0, 0, 2.4), tint=RUST, taper=.9)
    s.box((-4, 157, 162), (70, 5, 42), side='machinery', tint=SHADE, bottom=True)
    C.stack(s, -10, 160, 157, [('plate', 4, 41, 23, .9), ('decks', 12, 38, 22, 1.0), ('plate', 3, 41, 24, STEEL)])
    s.box((0, 172, 139), (36, 16, 8), side='machinery', tint=SHADE, bottom=True)
    s.truss((31, 168, 158), (51, 168, 158), 9, 3, 1.0, 0.5)
    s.box((46, 169, 160), (10, 18, 26), side='vents', tint=0.8, bottom=True)
    for x, h, w in ((-48, 8.5, .8), (-40, 6, .6), (-22, 7, .6), (12, 8.5, .8), (47, 6.5, .6)):
        s.mast((x, 175.8 if x < 40 else 177.5, 172), h, w, 4, lamp=('#ff3020', 0.5, x * .02, 1.6) if abs(x) in (48, 12) else None)
    s.spins['dish'] = ((-8, 176, 158), -0.35)

    for x in (-62, 0, 62):
        s.rod([(31, 320), (31, 338), (26, 342), (26, 364), (0, 364)], (x, 0, 0), (0, 0, 1), 16, kinds=['machinery', 'plate', 'machinery', 'plate'], tint=0.8)
    for x in (-31, 31):
        s.box((x, 0, 344), (8, 26, 40), side='machinery', tint=DARK, bottom=True)

    s.part('turret'); C.turret(s, True, RED)
    s.part('shieldgen'); C.shieldgen(s, RED, DARK)
    s.part('engine'); C.nozzle(s, RED, SHADE, True)
    s.part('bridge'); C.bridge(s, RED)
    s.part('dish'); C.dish(s, 9)
    return s


if __name__ == '__main__':
    export.reset()
    C.finish(build(), sheets.UMBRA, 77, C.size_arg(), 201)
