#!/bin/bash
# Linux E2E: a virtual screen (no window on the desktop) and an unlocked GNOME
# keyring in a private D-Bus session, so saved passwords work as on a desktop.
# Needs: xvfb, gnome-keyring, dbus. Usage: scripts/e2e-linux.sh [playwright args]
set -e
cd "$(dirname "$0")/.."
exec dbus-run-session -- bash -c '
  echo -n e2e | gnome-keyring-daemon --unlock --components=secrets >/dev/null
  export XDG_CURRENT_DESKTOP=GNOME FUYPLEX_E2E_KEYRING=1
  env -u WAYLAND_DISPLAY xvfb-run -a -s "-screen 0 1600x1000x24" npx playwright test "$@"
' _ "$@"
