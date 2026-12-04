#!/usr/bin/env bash
# Stops the T3 services CodeLaunch started, with optional caffeinate teardown.
set -euo pipefail
umask 077
cd "$(dirname "$0")"
. ./scripts/env.sh

usage() {
  cat <<'EOF'
Usage: ./stop.sh [-a|--all]
       ./stop.sh t3
       ./stop.sh -h|--help
EOF
}

ALL=0
T3_ONLY=0
while [ "$#" -gt 0 ]; do
  case "$1" in
    -a|--all)
      [ "$ALL" = 0 ] || { echo "duplicate --all option" >&2; usage >&2; exit 2; }
      [ "$T3_ONLY" = 0 ] || { echo "invalid option combination" >&2; usage >&2; exit 2; }
      ALL=1; shift
      ;;
    t3)
      [ "$T3_ONLY" = 0 ] || { echo "duplicate t3 mode" >&2; usage >&2; exit 2; }
      [ "$ALL" = 0 ] || { echo "invalid option combination" >&2; usage >&2; exit 2; }
      T3_ONLY=1; shift
      ;;
    -h|--help) usage; exit 0 ;;
    -*) echo "unknown option: $1" >&2; usage >&2; exit 2 ;;
    *) echo "unexpected argument: $1" >&2; usage >&2; exit 2 ;;
  esac
done

t3_status=0
./t3-stop.sh || t3_status=$?

if [ "$t3_status" -ne 0 ]; then
  echo "WARNING: ./t3-stop.sh failed (exit $t3_status)." >&2
fi

if [ "$ALL" = 0 ]; then
  if [ "$t3_status" = 0 ] && [ "$T3_ONLY" = 0 ]; then
    echo "Use ./stop.sh --all to also stop CodeLaunch-owned caffeinate."
  fi
  exit "$t3_status"
fi

# Only release the sleep assertion started by CodeLaunch
caffeinate_pid=''
if caffeinate_pid=$(codelaunch_caffeinate_owned_pid); then
  kill "$caffeinate_pid" 2>/dev/null || true
  for _ in $(seq 1 10); do
    kill -0 "$caffeinate_pid" 2>/dev/null || break
    sleep 1
  done
  # Re-check before SIGKILL in case the PID was recycled during the grace period
  if codelaunch_caffeinate_record_matches "$caffeinate_pid"; then
    kill -9 "$caffeinate_pid" 2>/dev/null || true
  fi
  if ! kill -0 "$caffeinate_pid" 2>/dev/null; then
    codelaunch_caffeinate_clear_record
    echo "CodeLaunch-owned caffeinate stopped"
  else
    echo "WARNING: CodeLaunch-owned caffeinate is still running (PID $caffeinate_pid)"
    echo "  Stop it with: kill $caffeinate_pid"
  fi
else
  caffeinate_status=$?
  unowned=$(codelaunch_caffeinate_exact_pids | tr '\n' ' ')
  unowned=${unowned% }
  case "$unowned" in
    '')   unowned_label='' ;;
    *\ *) unowned_label="PIDs $unowned" ;;
    *)    unowned_label="PID $unowned" ;;
  esac
  if [ "$caffeinate_status" -eq 1 ]; then
    if [ -n "$unowned" ]; then
      echo "caffeinate -dims is running but not owned by CodeLaunch ($unowned_label) - leaving it up"
      echo "  Stop it with: kill $unowned"
    else
      echo "no CodeLaunch-owned caffeinate running"
    fi
  else
    echo "WARNING: invalid caffeinate ownership record; leaving caffeinate running"
    [ -z "$unowned" ] || echo "  Running caffeinate -dims ($unowned_label) - stop it with: kill $unowned"
  fi
fi

exit "$t3_status"
