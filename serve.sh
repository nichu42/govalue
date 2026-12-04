#!/usr/bin/env bash
# Start the GoValue local preview. Usage: ./serve.sh [port]
set -euo pipefail

cd "$(dirname "$0")"

PORT="${1:-${PORT:-4173}}"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 18+ is required to serve this static site." >&2
  exit 1
fi

# Reuse a preview that is already listening instead of failing with EADDRINUSE.
if (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null; then
  echo "GoValue is already being served at http://localhost:$PORT"
  exit 0
fi

echo "Serving GoValue at http://localhost:$PORT — press Ctrl+C to stop."
PORT="$PORT" exec node scripts/serve.js
