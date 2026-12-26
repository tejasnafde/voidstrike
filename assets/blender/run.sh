#!/bin/zsh
# Build one model, headless: assets/blender/run.sh helios_fighter [texture size]
cd "${0:h}/../.." || exit 1
${BLENDER:-/opt/homebrew/bin/blender} -b --factory-startup --python-exit-code 1 -P "assets/blender/$1.py" -- "${@:2}" 2>&1 |
  grep -E '^(MESH|BAKE|PAINT|WARN|DONE|SIZE)|Error|error|Traceback|File "|line ' | grep -vE 'is not valid|Bake'
exit ${pipestatus[1]}
