#!/usr/bin/env bash
# Restarts T3 to pick up .env changes, a new release or refreshed CLI sign-ins
#
#   ./t3-restart.sh       # same options as ./t3-start.sh
#   ./t3-restart.sh -d 5m # pairing summary without the menu, 5m token
set -euo pipefail
cd "$(dirname "$0")"

./t3-stop.sh && ./t3-start.sh "$@"
