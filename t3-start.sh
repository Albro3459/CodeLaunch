#!/usr/bin/env bash
# Starts T3 in the mode .env selects, or reuses the server CodeLaunch already
# started. Custom mode then mints a pairing token, and arguments go to t3-pair.sh
#
#   ./t3-start.sh            # start T3
#   ./t3-start.sh 5m         # custom mode: pairing token TTL, 15m by default
#   ./t3-start.sh --detached # custom mode: print the pairing summary without the QR menu
#
# connect        T3 Connect handles remote access and sign-in
# custom/direct  plain server on T3_PORT
# custom/full    plain server plus the Cloudflare tunnel
set -euo pipefail
cd "$(dirname "$0")"
. ./scripts/env.sh

case "${1:-}" in
  -h|--help) echo "Usage: ./t3-start.sh [-d|--detached] [TTL]"; exit 0 ;;
esac

# Starts `t3 serve` in the background and waits until it's ready. Arguments go to serve
start_server() {
  local pid _
  echo "starting T3 server ($T3_PKG) ..."
  nohup npx --yes "$T3_PKG" serve "$@" </dev/null >"$T3_LOG" 2>&1 &
  pid=$!
  echo "$pid" > "$CODELAUNCH_RUN/t3-serve.pid"
  for _ in $(seq 1 90); do
    if grep -qF 'T3 Code server is ready.' "$T3_LOG" 2>/dev/null; then
      echo "T3 server up (PID $pid, log $T3_LOG)"
      return
    fi
    kill -0 "$pid" 2>/dev/null || break
    sleep 1
  done
  echo "T3 server did not start. Last log lines:"
  tail -20 "$T3_LOG"
  codelaunch_stop t3-serve serve || true
  exit 1
}

# The server logs whether T3 Connect accepted its stored credential this boot.
# `connect status` only reads local files, so it can't tell
check_link() {
  local _
  for _ in $(seq 1 45); do
    if grep -qF 'T3 Connect desired link reconciled on startup' "$T3_LOG" 2>/dev/null; then
      echo "T3 Connect link works"
      return
    fi
    if grep -qF 'Failed to reconcile T3 Connect desired link on startup' "$T3_LOG" 2>/dev/null; then
      echo "WARNING: T3 Connect rejected this machine's credential this boot"
      echo "  Sign in again with ./t3.sh connect login --headless, then run ./t3-restart.sh"
      return
    fi
    sleep 1
  done
  echo "note: no T3 Connect result in $T3_LOG after 45s"
}

codelaunch_channel_guard

if [ "$T3_MODE" = connect ]; then
  [ "$#" -eq 0 ] || echo "note: pairing options do nothing in connect mode"

  status=$(t3_cli connect status --json)
  authenticated=$(jq -r .authenticated <<< "$status")
  desired=$(jq -r .desired <<< "$status")
  link_mode=$(jq -r .linkMode <<< "$status")
  relink=1
  if [ "$authenticated" != true ]; then
    echo "signing in to T3 Connect ..."
    t3_cli connect login --headless
  elif [ "$desired" = true ] && [ "$link_mode" = publish_only ]; then
    echo "replacing the publish-only link with a full T3 Connect link ..."
    t3_cli connect unlink
  elif [ "$desired" = true ]; then
    relink=0
  fi
  if [ "$relink" = 1 ]; then
    echo "linking this machine to T3 Connect ..."
    t3_cli connect link --headless
  fi

  if pid=$(codelaunch_pid t3-serve serve); then
    echo "T3 server already running (PID $pid). Run ./t3-restart.sh to apply .env changes"
  else
    start_server
  fi
  check_link
  echo
  echo "Sign in with your T3 account at https://app.t3.codes or in the T3 Code iOS app"
  exit 0
fi

case "$T3_MODE/$T3_CUSTOM_ACCESS" in
  custom/direct|custom/full) ;;
  *) echo "Set T3_MODE to connect or custom, and T3_CUSTOM_ACCESS to direct or full" >&2; exit 1 ;;
esac
: "${T3_PORT:?set T3_PORT in .env}"
case "$T3_BIND" in
  loopback) host=127.0.0.1 ;;
  all)
    host=0.0.0.0
    echo "WARNING: T3_BIND=all opens :$T3_PORT to every device on your network, not just your VPN"
    echo "  The pairing code is the only gate"
    ;;
  *) echo "T3_BIND must be loopback or all" >&2; exit 1 ;;
esac

# Only warns, since a notification setting shouldn't block startup
./t3-publish.sh --check-only || true

if pid=$(codelaunch_pid t3-serve serve); then
  echo "T3 server already running (PID $pid). Run ./t3-restart.sh to apply .env changes"
elif lsof -nP -iTCP:"$T3_PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "another T3 server already listens on :$T3_PORT. Reusing it"
else
  start_server --host "$host" --port "$T3_PORT"
fi

if [ "$T3_CUSTOM_ACCESS" = full ]; then
  : "${TUNNEL_NAME:?set TUNNEL_NAME in .env}"
  if pid=$(codelaunch_pid cloudflared 'cloudflared tunnel run'); then
    echo "tunnel already running (PID $pid)"
  else
    echo "starting tunnel $TUNNEL_NAME ..."
    tunnel_log="$CODELAUNCH_RUN/cloudflared.log"
    nohup cloudflared tunnel run "$TUNNEL_NAME" </dev/null >"$tunnel_log" 2>&1 &
    echo $! > "$CODELAUNCH_RUN/cloudflared.pid"
    for _ in $(seq 1 30); do
      grep -q 'Registered tunnel connection' "$tunnel_log" 2>/dev/null && break
      sleep 1
    done
    if ! grep -q 'Registered tunnel connection' "$tunnel_log"; then
      echo "tunnel did not connect within 30s. Last log lines:"
      tail -20 "$tunnel_log"
      exit 1
    fi
    echo "tunnel connected"
  fi
fi

if [ "$T3_PUBLISH_ACTIVITY" = 1 ] && codelaunch_pid t3-serve serve >/dev/null; then
  check_link
fi

./t3-pair.sh "$@"
