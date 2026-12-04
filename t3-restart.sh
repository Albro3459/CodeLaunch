#!/usr/bin/env bash
# Restart T3 with the configured package and version.
#
#   ./t3-restart.sh              # same options as ./t3-start.sh
#   ./t3-restart.sh -d 5m        # pairing summary without the menu, 5m token
set -euo pipefail
cd "$(dirname "$0")"

./t3-stop.sh && ./t3-start.sh "$@"
