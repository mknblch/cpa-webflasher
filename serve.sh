#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PORT="${PORT:-8080}"
HOST="${HOST:-127.0.0.1}"

cat <<EOF
Serving CPA WebFlasher from: $SCRIPT_DIR
Local URL: http://${HOST}:${PORT}/

Notes for phone flashing (Android Chrome):
  - WebUSB and Service Workers require HTTPS (except http://localhost on desktop).
  - For flashing from your phone on the go, serve this repo root over HTTPS via:
    * GitHub Pages (.github/workflows/deploy.yml), Cloudflare Pages, or Netlify
    * Tailscale Serve (tailscale serve https / http://127.0.0.1:${PORT}) or Caddy TLS
EOF

exec python3 -m http.server "$PORT" --bind "$HOST" --directory "$SCRIPT_DIR"
