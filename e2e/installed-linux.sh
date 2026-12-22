#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Run only on an ephemeral GitHub-hosted Linux runner.
set -euo pipefail
deb=$(find "$PWD/src-tauri/target" -type f -path "*/bundle/deb/*.deb" -print -quit)
test -f "$deb"
pkg=$(dpkg-deb -f "$deb" Package)
sudo apt-get install -y xvfb xauth dbus-x11 "$deb"
worker=$(dpkg -L "$pkg" | grep '/browser/worker.cjs$')
test -f "$(dirname "$worker")/playwright-core/index.js"
node -e 'if (typeof require(process.argv[1]).run !== "function") process.exit(1)' "$worker"

export XDG_DATA_HOME="$(mktemp -d)"
export XDG_CONFIG_HOME="$(mktemp -d)"
export NUBI_DISABLE_OS_KEYCHAIN=1
xvfb-run -a dbus-run-session -- bash -eu <<'DESKTOP'
/usr/bin/nubi &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT
db="$XDG_DATA_HOME/app.nubi.desktop/nubi.sqlite"
for i in {1..30}; do
  kill -0 "$pid"
  if test -f "$db"; then break; fi
  sleep 1
done
sleep 6
kill -0 "$pid"
python3 - "$db" <<'PY'
import sqlite3, sys
with sqlite3.connect("file:" + sys.argv[1] + "?mode=ro", uri=True) as conn:
    for table in ("agents", "rooms", "schedules", "workflows"):
        count, = conn.execute("SELECT COUNT(*) FROM " + table).fetchone()
        print(table, count)
        assert count == 0
PY
DESKTOP
