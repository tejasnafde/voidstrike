"""blender -b --factory-startup -P run.py -- <location> <shot> <scale> <samples> <out folder>"""
import importlib
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
loc, shot, scale, samples, out = sys.argv[sys.argv.index('--') + 1:]
import vsloc  # noqa: E402

view = importlib.import_module(loc).SHOTS[shot]()
os.makedirs(out, exist_ok=True)
vsloc.shoot(os.path.join(out, f'{loc}-{shot}'), scale=float(scale), samples=int(samples), **view)
