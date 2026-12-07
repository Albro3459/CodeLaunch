#!/usr/bin/env bash
# Runs the T3 CLI that .env selects, like ./t3.sh auth session list
set -euo pipefail
cd "$(dirname "$0")"
. ./scripts/env.sh

t3_cli "$@"
