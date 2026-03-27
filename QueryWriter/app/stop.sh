#!/usr/bin/env bash
set -euo pipefail

# Stop the QueryWriter backend + frontend started by app/start.sh.
# Run from the repo root (where `app/` lives):
#   ./app/stop.sh

KILL_PID_FROM_PORT() {
  local port="$1"
  if command -v lsof >/dev/null 2>&1; then
    local pids
    pids=$(lsof -t -i:"$port" 2>/dev/null || true)
    if [ -n "$pids" ]; then
      echo "Stopping processes listening on port $port: $pids"
      kill $pids 2>/dev/null || true
    else
      echo "No process found listening on port $port."
    fi
  else
    echo "lsof not available; cannot detect processes by port."
  fi
}

# Backend default port
KILL_PID_FROM_PORT 9000

# Frontend default port
KILL_PID_FROM_PORT 3000

# Fallback: also kill common process patterns if any remain.
for pattern in "uvicorn main:app" "vite" "npm"; do
  pids=$(pgrep -f "$pattern" || true)
  if [ -n "$pids" ]; then
    echo "Stopping processes matching '$pattern': $pids"
    kill $pids 2>/dev/null || true
  fi
done

echo "Stop script complete."
