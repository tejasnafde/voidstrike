#!/bin/zsh
# Is there room for one heavy job? guard.sh [highest load, default 6]. Exit 75 when not. Prints what it saw.
load=$(sysctl -n vm.loadavg | awk '{print $2}')
swap=$(sysctl -n vm.swapusage | sed -E 's/.*used = ([0-9.]+)M.*/\1/')
print "GUARD load $load swap ${swap}M"
print "$(date +%H:%M:%S) load $load swap $swap" >> ${TMPDIR:-/tmp}/voidstrike-guard.log
if (( load >= ${1:-6} || swap > 3300 )); then print "GUARD busy: not starting"; exit 75; fi
if pgrep -ix 'blender|chrome-headless-shell' >/dev/null; then print "GUARD another heavy job is running"; exit 75; fi
