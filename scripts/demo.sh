#!/bin/sh
# Builds the app and starts it with a new made-up household, separate from any real data.
set -e
cd "$(dirname "$0")/.."
export APP_URL="http://localhost:${PORT:-3000}"
export DATA_DIR="$PWD/data/demo"
export AUTH_SECRET="only-for-the-demo-household-on-this-computer"
pnpm build
rm -rf "$DATA_DIR"
pnpm --silent planner demo
pnpm start
