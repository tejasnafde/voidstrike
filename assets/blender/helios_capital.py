"""
Helios Vanguard carrier. A long faceted hull that swells towards the stern, ringed by
frames, with gold bands and a slim tower. Everything stays inside CAPITAL_HULL in src/shared/map.ts.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np

from vslib import capital as C
from vslib import export, sheets

GOLD = (0.86, 0.56, 0.20)
DARK = 0.48
SHADE = 0.72


def shape(*rows):
    y, w = zip(*rows)
    return lambda q: float(np.interp(q, y, w))


def frames(s, sec, zs, scale, wide=2.6, tint=SHADE, cy=0.0):
    for z in zs:
        k = scale(z) * 1.018
        s.sweep([(x, y, 'rib' if kd != 'plate' else 'plate', tint) for x, y, kd, _ in sec], [(z, k, k), (z + wide, k, k)], clutter=0, cy=cy)


def build():
    s = C.Capital('helios-capital', 41)

    # Prow: a blunt sensor head on a tapering neck.
    prow = C.section(shape((-28, 18), (-16, 33), (6, 34), (20, 17)), -28, 20,
                     [('plate', 12, 0), ('machinery', 6, 2.5, SHADE), ('plate', 5, 0), ('decks', 12, 0.6), ('plate', 13, 0)],
                     top=[('plate', 10, 0), ('pipes', 6, 1.6, SHADE), ('plate', 10, 0)], bottom=[('plate', 10, 0), ('machinery', 8, 2, DARK), ('plate', 10, 0)])
    st = [(-396, .40, .42), (-388, .56, .60), (-355, .80, .83), (-310, .96, .97), (-262, 1, 1)]
    s.sweep(prow, st, cy=-4)
    s.sweep([(x, y, k, GOLD) for x, y, k, _ in prow], [(-345, .872, .89), (-337, .90, .915)], clutter=0, cy=-4)
    s.rod([(0, -7), (5, -6), (9, -2), (11, 3), (11.5, 8)], (0, -4, -393), (0, 0, 1), 20, kinds=['plate', 'vents', 'plate', 'rib'], tint=DARK)
    for x, y in ((-7, 6), (8, 5), (-4, -15)):
        s.rod([(0, 0), (.3, 0), (.5, 12), (1.2, 12), (1.2, 20)], (x, y, -400 if y > 0 else -399), (0, 0, 1), 6, tint=0.35)

    # Fore hull.
    fw = shape((-48, 38), (-22, 70), (14, 72), (48, 42))
    flank = [('plate', 16, 0, .7), ('pipes', 5, 2.5, SHADE), ('plate', 8, 0, .82), ('decks', 12, .8), ('rib', 2, -1), ('machinery', 9, 4.5, SHADE), ('rib', 2, -1), ('decks', 12, .8), ('plate', 12, 0), ('vents', 6, 1), ('plate', 12, 0)]
    fore = C.section(fw, -48, 48, flank, top=[('plate', 12, 0), ('machinery', 9, 3, SHADE), ('plate', 24, 0), ('machinery', 9, 3, SHADE), ('plate', 12, 0)],
                     bottom=[('plate', 20, 0), ('machinery', 10, 3, DARK), ('plate', 20, 0)])
    s.sweep(fore, [(-270, .50, .56), (-262, .60, .64), (-225, .87, .88), (-185, 1, 1), (-134.6, 1, 1)], cap=(True, False))
    fs = shape((-270, .50), (-225, .87), (-185, 1), (-130, 1))
    frames(s, fore, (-222, -186, -150), fs)
    s.sweep([(x, y, k, GOLD) for x, y, k, _ in fore], [(-175, 1.006, 1.006), (-164, 1.006, 1.006)], clutter=0)
    for up in (1, -1):
        C.barbette(s, 0, 53 * up, -230, up, 20)

    # Hangar block: roof and floor slabs, posts at the corners of each mouth.
    for up in (1, -1):
        w = shape((36, 98), (52, 99), (72, 80)) if up > 0 else shape((-72, 80), (-52, 99), (-36, 98))
        side = [('hazard', 2, 0), ('decks', 12, 1), ('machinery', 8, 4, SHADE), ('plate', 14, 0)]
        lid = [('plate', 26, 0), ('machinery', 10, 3.5, SHADE), ('plate', 14, 0), ('vents', 6, 1), ('plate', 48, 0), ('vents', 6, 1), ('plate', 14, 0), ('machinery', 10, 3.5, SHADE), ('plate', 26, 0)]
        sec = C.section(w, 36, 72, side, top=lid, bottom=[(None, 1, 0)]) if up > 0 else C.section(w, -72, -36, side[::-1], bottom=lid, top=[(None, 1, 0)])
        # No inner face (None): hangar() draws the deck and the ceiling.
        s.sweep(sec, [(-136, .97, 1), (-127, 1, 1), (47, 1, 1), (56, .97, 1)], cy=36 * up, clutter=1.0)
        for z in (-128, -84, -42, 0, 42):
            s.box((0, 71.4 * up, z), (164, 2.6, 3), side='rib', tint=SHADE, bottom=True)
            for q in (-1, 1):
                s.frame_box((q * 90.5, 62.5 * up, z), (0, 0, 1.5), (q * .9, 1.0 * up, 0), (q * 11.5, -11.2 * up, 0), tint=SHADE, bottom=True)
        for q in (-1, 1):
            s.box((q * 60, 73 * up, -8), (20, 4, 26), side='vents', tint=0.85, bottom=True)
            s.box((q * 60, 73 * up, -86), (24, 5, 34), side='deck', tint=0.95, bottom=True)
            C.barbette(s, q * 72, 77 * up, -40, up, 12)
    for q in (-1, 1):
        for z in (-137, 57):
            s.box((q * 85, 0, z), (27, 74, 10), side='doors', tint=0.9, bottom=True)
            s.box((q * 97, 0, z), (5, 74, 13), side='rib', tint=GOLD, bottom=True)
            for y in (-30, -10, 10, 30):
                s.lamp((q * 101, y, z), '#9fd0ff', 1.0, 0.08 * (y + 30) / 10, 1.3)
    s.letters('HV-01', (0, 72, -63), (1, 0, 0), (0, 0, -1), 11, 0.22, 0.4)
    C.hangar(s, GOLD, 5)

    # Aft hull.
    aw = shape((-62, 52), (-30, 92), (18, 95), (62, 62))
    flank = [('plate', 14, 0, .7), ('machinery', 8, 4, SHADE), ('plate', 10, 0, .82), ('decks', 12, .8), ('rib', 2, -1), ('pipes', 6, 3, SHADE), ('machinery', 10, 6, SHADE), ('rib', 2, -1), ('decks', 12, .8), ('plate', 12, 0), ('vents', 6, 1.2), ('plate', 8, 0), ('decks', 12, .8), ('plate', 10, 0)]
    aft = C.section(aw, -62, 62, flank, top=[('plate', 26, 0), ('machinery', 9, 3.5, SHADE), ('plate', 54, 0), ('machinery', 9, 3.5, SHADE), ('plate', 26, 0)],
                    bottom=[('plate', 30, 0), ('machinery', 12, 4, DARK), ('plate', 20, 0), ('machinery', 12, 4, DARK), ('plate', 30, 0)])
    s.sweep(aft, [(54.6, .97, .97), (62, 1, 1), (250, 1, 1), (300, .97, .94), (328, .92, .84)], cap=(False, True))
    asc = shape((50, .97), (62, 1), (250, 1), (328, .9))
    frames(s, aft, (64, 100, 262, 296), asc, 3)
    s.sweep([(x, y, k, GOLD) for x, y, k, _ in aft], [(76, 1.006, 1.006), (90, 1.006, 1.006)], clutter=0)
    for q in (-1, 1):
        C.barbette(s, q * 68, 67, 290, 1, 30)
        s.frame_box((q * 63, 42, 290), (17, 0, 0), (0, 17.5, 0), (0, 0, 27), side='decks', tint=0.95, taper=0.8)      # turret house
        for k in range(5):                 # escape craft in their cradles
            s.box((q * 91, -26, 116 + k * 20), (7, 7, 13), side='doors', tint=0.9, bottom=True)

    # Wings that carry the field coils.
    for q in (-1, 1):
        C.wing(s, q, [(84, 118, 304, -20, 4), (128, 132, 300, -18, 2), (168, 154, 288, -18, 2), (202, 176, 266, -16, 0), (208, 186, 256, -13, -4)],
               [('plate', 4), ('deck', 4), ('machinery', 5, SHADE), ('deck', 4), ('plate', 3)])
        s.box((q * 118, 4, 150), (30, 5, 24), side='deck', tint=0.95)
        s.box((q * 118, 3.4, 270), (34, 5, 26), side='vents', tint=0.85)
        s.box((q * 150, 2.6, 210), (4, 1.6, 130), tint=GOLD)
        s.rail([(q * 206, 0, 190), (q * 206, 0, 254)])
        s.truss((q * 100, -24, 210), (q * 172, -20, 210), 6, 8, 0.9, 0.5)
        s.lamp((q * 209, -8, 186), '#ff3a2a' if q < 0 else '#38ff7a', 0, 0, 2.4)

    # Deckhouse, tower and head.
    y = C.stack(s, 0, 176, 61, [('decks', 12, 44, 66, 1.0), ('rib', 2, 45, 67, SHADE), ('decks', 12, 34, 54, .97, 0, 4)])
    y = C.stack(s, 0, 170, y, [('machinery', 6, 21, 33, SHADE), ('plate', 9, 24, 38, 1.0), ('decks', 12, 21, 35, 1.0), ('rib', 2, 23, 37, GOLD), ('plate', 14, 21, 34, .92), ('machinery', 5, 18, 30, SHADE), ('deck', 4, 20, 32, .97), ('plate', 6, 22, 33, .9), ('rib', 2, 23, 34, SHADE)], 0.96)
    for q in (-1, 1):                      # buttress fins and lift shafts
        s.frame_box((q * 23, 108, 196), (1.6, 0, 0), (0, 46, 0), (0, 0, 12), side='plate', tint=0.9, taper=0.6)
        s.box((q * 24.4, 112, 160), (3, 76, 7), side='pipes', tint=SHADE)
    s.box((0, 158, 164), (74, 6, 40), side='pipes', tint=SHADE, bottom=True)
    C.stack(s, 0, 160, 160, [('plate', 5, 46, 21, .9), ('deck', 4, 50, 23, 1.0), ('plate', 3, 52, 24, 1.0), ('rib', 2, 50, 23, GOLD), ('deck', 4, 40, 18, .95)], 0.95)
    s.rail([(-50, 174, 137), (50, 174, 137)])
    s.box((0, 172, 139), (36, 16, 8), side='machinery', tint=SHADE, bottom=True)
    for x, h, r in ((-44, 7, .5), (-34, 8.5, .6), (0, 8, .6), (30, 7, .5), (44, 6, .4)):
        s.mast((x, 175.5, 170), h, r, 3, lamp=('#ff5030', 0.7, x * 0.01, 1.4) if abs(x) in (34, 0) else None)
    s.spins['dish'] = ((18, 176.5, 160), 0.5)

    # Engine housings.
    for x in (-62, 0, 62):
        s.rod([(31, 318), (30.5, 340), (27, 346), (25, 362), (19, 362), (0, 362)], (x, 0, 0), (0, 0, 1), 32, kinds=['vents', 'plate', 'machinery', 'plate', 'plate'], tint=0.8)
    for x in (-31, 31):
        s.truss((x, 0, 324), (x, 0, 366), 9, 5, 1.0, 0.45)
    s.lamp((0, 48, 330), '#ffffff', 0.5, 0, 2.2)

    s.part('turret'); C.turret(s, False, GOLD)
    s.part('shieldgen'); C.shieldgen(s, GOLD, SHADE)
    s.part('engine'); C.nozzle(s, GOLD, SHADE, False)
    s.part('bridge'); C.bridge(s, GOLD)
    s.part('dish'); C.dish(s, 8)
    return s


if __name__ == '__main__':
    export.reset()
    C.finish(build(), sheets.HELIOS, 41, C.size_arg(), 101)
