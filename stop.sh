#!/usr/bin/env bash
# Stops T3. --all also stops the caffeinate that start.sh started
#
#   ./stop.sh       # stop T3 and keep the Mac awake for a later remote start
#   ./stop.sh --all # also let the Mac sleep
set -euo pipefail
cd "$(dirname "$0")"
. ./scripts/env.sh

case "${1:-}" in
  ''|-a|--all) ;;
  -h|--help) echo "Usage: ./stop.sh [-a|--all]"; exit 0 ;;
  *) echo "Usage: ./stop.sh [-a|--all]" >&2; exit 2 ;;
esac

./t3-stop.sh

if [ -z "${1:-}" ]; then
  echo "caffeinate still keeps the Mac awake. Run ./stop.sh --all to stop it too"
elif codelaunch_stop caffeinate 'caffeinate -dims'; then
  echo "caffeinate stopped"
else
  echo "no caffeinate started by CodeLaunch is running"
fi
