#!/usr/bin/env bash
# Keeps the Mac awake and starts T3. Arguments go to t3-start.sh
#
#   ./start.sh            # start T3
#   ./start.sh 5m         # custom mode: pairing token TTL, 15m by default
#   ./start.sh --detached # custom mode: print the pairing summary without the QR menu
set -euo pipefail
cd "$(dirname "$0")"
. ./scripts/env.sh

case "$(pmset -g batt)" in
  *'AC Power'*) ;;
  *) echo "WARNING: on battery. caffeinate only keeps the Mac awake on power" ;;
esac

if pid=$(codelaunch_pid caffeinate 'caffeinate -dims'); then
  echo "caffeinate already running (PID $pid)"
else
  nohup caffeinate -dims >/dev/null 2>&1 &
  echo $! > "$CODELAUNCH_RUN/caffeinate.pid"
  echo "started caffeinate -dims to keep the Mac awake"
fi

./t3-start.sh "$@"
