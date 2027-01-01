#!/bin/sh
# Run the bundled CLI as Node, without starting Chromium or a GUI session.
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd -P)
if [ ! -x "$root/fuyplex" ] || [ ! -f "$root/resources/app.asar" ]; then
  echo "Fuyplex CLI: application not found beside this launcher." >&2
  exit 125
fi
unset NODE_OPTIONS NODE_PATH ELECTRON_NO_ASAR
export ELECTRON_RUN_AS_NODE=1
exec "$root/fuyplex" "$root/resources/app.asar/out/main/cliEntry.js" "$@"
