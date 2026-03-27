#!/usr/bin/env bash
set -euo pipefail

# Start the QueryWriter backend + frontend together (non-Docker).
# Run from the repo root (where `app/` lives):
#   ./app/start.sh

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# Backend: starts FastAPI on localhost:9000
cd "$ROOT_DIR/backend"
export DATA_DICT_PATH="$ROOT_DIR/../data_dictionary/json/data_dict"
export GRAPH_CACHE_PATH="$ROOT_DIR/backend/data/join_graph.json"

# Start backend in background so we can start the frontend in the same terminal.
python3 -m uvicorn main:app --reload --port 9000 &
BACKEND_PID=$!

echo "Backend started (pid=$BACKEND_PID) at http://localhost:9000"

tmp_cleanup() {
  echo "\nStopping backend (pid=$BACKEND_PID)..."
  kill "$BACKEND_PID" 2>/dev/null || true
}
trap tmp_cleanup EXIT

# Frontend: starts Vite dev server on localhost:3000
cd "$ROOT_DIR/frontend"
npm run dev -- --host 0.0.0.0 --port 3000
