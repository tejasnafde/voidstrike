"""
Build every model, one after another: python3 assets/blender/build_all.py [name ...] [--size 1024]
Plain Python, so only one Blender runs at a time. Stops at the first failure.
"""
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ALL = ['helios_interceptor', 'helios_fighter', 'helios_bomber', 'umbra_interceptor', 'umbra_fighter', 'umbra_bomber', 'helios_capital', 'umbra_capital']

args = sys.argv[1:]
size = [args[args.index('--size') + 1]] if '--size' in args else ['2048']      # what the committed files were built with
names = [a for a in args if a in ALL] or [n for n in ALL if os.path.exists(os.path.join(HERE, n + '.py'))]
for name in names:
    print('BUILD', name, flush=True)
    subprocess.run([os.path.join(HERE, 'run.sh'), name, *size], check=True)
