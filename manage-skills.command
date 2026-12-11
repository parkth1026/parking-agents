#!/bin/bash
# Double-click launcher (macOS): start the local Parking Skills web manager
# (auto-installs and builds apps/skill-manager on first run, binds 127.0.0.1).
# Args pass through (--port <n> / --no-open / --rebuild). No sudo needed.

DIR="$(cd "$(dirname "$0")" && pwd)"

if ! command -v node >/dev/null 2>&1; then
  echo "ERROR: node was not found on PATH. Install Node.js first."
  if [ $# -eq 0 ]; then
    echo "Press any key to close..."
    read -n 1
  fi
  exit 1
fi

node "$DIR/scripts/skill-manager.mjs" "$@"
status=$?

if [ "$status" -ne 0 ] && [ $# -eq 0 ]; then
  echo
  echo "Skill Manager exited with an error - see output above."
  echo "Press any key to close..."
  read -n 1
fi
exit "$status"
