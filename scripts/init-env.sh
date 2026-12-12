#!/usr/bin/env bash
# Usage: ./scripts/init-env.sh [ANTHROPIC_API_KEY]
# Creates .env from .env.example with freshly generated secrets. Never overwrites an existing .env.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -e .env ] && { echo ".env already exists; leaving it alone."; exit 0; }
key="${1:-${ANTHROPIC_API_KEY:-}}"
jwt="$(openssl rand -hex 32)"
pg="$(openssl rand -hex 16)"
sed -e "s|^JWT_SECRET=.*|JWT_SECRET=${jwt}|" \
    -e "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=${pg}|" \
    -e "s|^ANTHROPIC_API_KEY=.*|ANTHROPIC_API_KEY=${key}|" .env.example > .env
chmod 600 .env
if [ -n "$key" ]; then echo "Created .env. Now run: docker compose up --build"
else echo "Created .env. Add your ANTHROPIC_API_KEY to it, then run: docker compose up --build"; fi
