#!/usr/bin/env bash
# Keeps the Mac awake and starts T3 in the configured mode.
#
#   ./start.sh            # 15m pairing token (default)
#   ./start.sh 5m         # custom TTL, passed through to t3-start.sh
#   ./start.sh --detached # print pairing summary without the menu
#
set -euo pipefail
umask 077
cd "$(dirname "$0")"
. ./scripts/env.sh

usage() {
  cat <<'EOF'
Usage: ./start.sh [-d|--detached] [TTL]
       ./start.sh -h|--help
EOF
}

TTL=15m
DETACHED=0
TTL_SET=0
while [ "$#" -gt 0 ]; do
  case "$1" in
    -d|--detached)
      [ "$DETACHED" = 0 ] || { echo "duplicate detached option" >&2; usage >&2; exit 2; }
      DETACHED=1; shift
      ;;
    -h|--help) usage; exit 0 ;;
    -*) echo "unknown option: $1" >&2; usage >&2; exit 2 ;;
    *)
      [ "$TTL_SET" = 0 ] || { echo "too many arguments" >&2; usage >&2; exit 2; }
      TTL=$1; TTL_SET=1; shift
      ;;
  esac
done

# Honor the opt-out in older configurations before starting any services
codelaunch_private_file .env
codelaunch_load_env --optional T3_ENABLED
case "${T3_ENABLED:-1}" in
  0) echo "T3 is disabled by T3_ENABLED=0. Remove the setting to enable startup."; exit 0 ;;
  1) ;;
  *) echo "T3_ENABLED must be '0' or '1', got '$T3_ENABLED'" >&2; exit 1 ;;
esac

if pmset -g batt | grep -q 'AC Power'; then
  echo "on AC power"
else
  echo "WARNING: not on AC power - sleep assertions release when unplugged (see QUICK-SETUP.md)"
fi
caffeinate_pid=''
if caffeinate_pid=$(codelaunch_caffeinate_owned_pid); then
  echo "caffeinate -dims already owned by CodeLaunch (reusing PID $caffeinate_pid)"
else
  caffeinate_status=$?
  [ "$caffeinate_status" -ne 2 ] || { echo "REFUSING: invalid caffeinate ownership record" >&2; exit 1; }
  existing_caffeinate=$(codelaunch_caffeinate_exact_pids | head -1 || true)
  if [ -n "$existing_caffeinate" ]; then
    echo "caffeinate -dims already running (reusing without claiming PID $existing_caffeinate)"
  else
    codelaunch_prepare_runtime
    nohup caffeinate -dims >/dev/null 2>&1 &
    caffeinate_pid=$!
    caffeinate_verified=0
    for _ in $(seq 1 20); do
      kill -0 "$caffeinate_pid" 2>/dev/null || break
      if codelaunch_caffeinate_exact_command "$caffeinate_pid"; then
        caffeinate_verified=1
        break
      fi
      sleep 0.05
    done
    if [ "$caffeinate_verified" -ne 1 ]; then
      echo "caffeinate -dims failed verification" >&2
      exit 1
    fi
    codelaunch_caffeinate_write_pid "$caffeinate_pid"
    echo "started caffeinate -dims (display/idle/system awake while on power)"
  fi
fi

# Forward only explicitly supplied pairing options
T3_ARGS=()
[ "$TTL_SET" = 1 ] && T3_ARGS+=("$TTL")
[ "$DETACHED" = 1 ] && T3_ARGS+=(--detached)
./t3-start.sh ${T3_ARGS[@]+"${T3_ARGS[@]}"}
