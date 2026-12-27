#!/bin/zsh
# Build one model, headless and gently: assets/blender/run.sh helios_fighter [texture size]
cd "${0:h}/../.." || exit 1
zmodload zsh/zselect zsh/stat
assets/blender/guard.sh 5 || exit 75
export VOIDSTRIKE_RAW=${TMPDIR:-/tmp}/voidstrike-raw
log=$(mktemp -t voidstrike-blender)
taskpolicy -b nice -n 19 ${BLENDER:-/opt/homebrew/bin/blender} -b -t 2 --factory-startup --python-exit-code 1 -P "assets/blender/$1.py" -- "${@:2}" > $log 2>&1 &
pid=$!
trap 'pkill -9 -P $pid 2>/dev/null; kill -9 $pid 2>/dev/null' INT TERM HUP
peak=0; top=0; why=
while kill -0 $pid 2>/dev/null; do
  zselect -t 200
  rss=$(ps -axo pid=,ppid=,rss= | awk -v p=$pid '$1==p||$2==p{if($3>m)m=$3}END{print int(m/1024)}')
  load=$(sysctl -n vm.loadavg | awk '{print $2}')
  (( rss > peak )) && peak=$rss
  (( load > top )) && top=$load
  (( rss > 1500 )) && why="memory ${rss} MB"
  (( $(date +%s) - $(zstat +mtime $log) > 480 )) && why="8 minutes without progress"
  if [[ -n $why ]]; then pkill -9 -P $pid; kill -9 $pid; break; fi
done
wait $pid; code=$?
grep -E '^(MESH|BAKE|PAINT|WARN|DONE|SIZE)|Error|Traceback|File "' $log | grep -vE 'is not valid'
print "RUN ${why:+KILLED: $why, }exit $code, peak ${peak} MB resident, highest load $top"
rm -f $log
(( code == 0 )) || exit $code
# Blender's file is large and plain: this writes the packed one to public/models.
taskpolicy -b nice -n 19 node assets/blender/pack.mjs $VOIDSTRIKE_RAW public/models ${1//_/-} | grep '^PACK'
code=$pipestatus[1]
exit $code
