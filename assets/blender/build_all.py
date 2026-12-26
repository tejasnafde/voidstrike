"""
Build every model, one after another, each in its own Blender process so memory is freed.
blender -b -P assets/blender/build_all.py -- [name ...] [--size 1024]
"""
import os
import subprocess
import sys

import bpy

HERE = os.path.dirname(os.path.abspath(__file__))
ALL = ['helios_interceptor', 'helios_fighter', 'helios_bomber', 'umbra_interceptor', 'umbra_fighter', 'umbra_bomber', 'helios_capital', 'umbra_capital']

args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
size = args[args.index('--size') + 1] if '--size' in args else None
names = [a for a in args if a in ALL] or [n for n in ALL if os.path.exists(os.path.join(HERE, n + '.py'))]
for name in names:
    print('BUILD', name, flush=True)
    cmd = [bpy.app.binary_path, '-b', '--factory-startup', '--python-exit-code', '1', '-P', os.path.join(HERE, name + '.py'), '--']
    subprocess.run(cmd + ([size] if size else []), check=True)
