# shellcheck shell=bash
# start and restart. Modes:
#   connect        T3 Connect handles remote access and sign-in
#   custom/direct  plain server on T3_PORT
#   custom/full    plain server plus the Cloudflare tunnel

# Fails on a config start can't use, before restart stops anything
check_config() {
  # Without one, start would fall back to connect mode and relink this machine
  if [ ! -f "$CODELAUNCH_ENV" ]; then
    echo "no config at $CODELAUNCH_ENV. Run codelaunch server setup" >&2
    exit 1
  fi
  [ "$T3_MODE" != connect ] || return 0
  case "$T3_MODE/$T3_CUSTOM_ACCESS" in
    custom/direct|custom/full) ;;
    *) echo "Set T3_MODE to connect or custom, and T3_CUSTOM_ACCESS to direct or full" >&2; exit 1 ;;
  esac
  case "$T3_BIND" in
    loopback|all) ;;
    *) echo "T3_BIND must be loopback or all" >&2; exit 1 ;;
  esac
  : "${T3_PORT:?set T3_PORT in $CODELAUNCH_ENV}"
  if [ "$T3_CUSTOM_ACCESS" = full ]; then
    : "${T3_HOSTNAME:?set T3_HOSTNAME in $CODELAUNCH_ENV}"
    : "${TUNNEL_NAME:?set TUNNEL_NAME in $CODELAUNCH_ENV}"
  fi
}

start_caffeinate() {
  local pid
  case "$(pmset -g batt)" in
    *'AC Power'*) ;;
    *) echo "WARNING: on battery. caffeinate only keeps the Mac awake on power" ;;
  esac
  if pid=$(codelaunch_pid caffeinate 'caffeinate -dims'); then
    echo "caffeinate already running (PID $pid)"
  else
    codelaunch_spawn caffeinate /dev/null caffeinate -dims
    echo "started caffeinate -dims to keep the Mac awake"
  fi
}

# Starts `t3 serve` in the background and waits until it's ready. Arguments go to serve
start_server() {
  local pid _
  echo "starting T3 server ($T3_PKG) ..."
  codelaunch_spawn t3-serve "$T3_LOG" npx --yes "$T3_PKG" serve "$@"
  read -r pid < "$CODELAUNCH_RUN/t3-serve.pid"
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
      echo "  Sign in again with codelaunch server -- connect login --headless, then run codelaunch server restart"
      return
    fi
    sleep 1
  done
  echo "note: no T3 Connect result in $T3_LOG after 45s"
}

start_tunnel() {
  local pid _
  if pid=$(codelaunch_pid cloudflared 'cloudflared tunnel run'); then
    echo "tunnel already running (PID $pid)"
    return
  fi
  echo "starting tunnel $TUNNEL_NAME ..."
  codelaunch_spawn cloudflared "$TUNNEL_LOG" cloudflared tunnel run "$TUNNEL_NAME"
  for _ in $(seq 1 30); do
    if grep -q 'Registered tunnel connection' "$TUNNEL_LOG" 2>/dev/null; then
      echo "tunnel connected"
      return
    fi
    sleep 1
  done
  echo "tunnel did not connect within 30s. Last log lines:"
  tail -20 "$TUNNEL_LOG"
  exit 1
}

start_t3() {
  local pid status host=127.0.0.1 relink=1 answer
  # Run servers from $HOME so they never hold the directory codelaunch ran from
  cd "$HOME"
  start_caffeinate

  if [ "$T3_MODE" = connect ]; then
    [ "$#" -eq 0 ] || echo "note: pairing options do nothing in connect mode"
    status=$(t3_cli connect status --json)
    if [ "$(jq -r .authenticated <<< "$status")" != true ]; then
      echo "signing in to T3 Connect ..."
      t3_cli connect login --headless
    elif jq -e '.desired and .linkMode == "publish_only"' <<< "$status" >/dev/null; then
      echo "replacing the publish-only link with a full T3 Connect link ..."
      t3_cli connect unlink
    elif [ "$(jq -r .desired <<< "$status")" = true ]; then
      relink=0
    fi
    if [ "$relink" = 1 ]; then
      echo "linking this machine to T3 Connect ..."
      t3_cli connect link --headless
    fi

    if pid=$(codelaunch_pid t3-serve serve); then
      echo "T3 server already running (PID $pid). Run codelaunch server restart to apply config changes"
    else
      start_server
    fi
    check_link
    echo
    echo "Sign in with your T3 account at https://app.t3.codes or in the T3 Code iOS app"
    exit 0
  fi

  if [ "$T3_BIND" = all ]; then
    host=0.0.0.0
    echo "WARNING: T3_BIND=all opens :$T3_PORT to every device on your network, not just your VPN"
    echo "  The pairing code is the only gate"
  fi

  # Only warns, since a notification setting shouldn't block startup
  if status=$(t3_cli connect status --json); then
    publish_check "$status"
  fi

  if pid=$(codelaunch_pid t3-serve serve); then
    echo "T3 server already running (PID $pid). Run codelaunch server restart to apply config changes"
  elif lsof -nP -iTCP:"$T3_PORT" -sTCP:LISTEN >/dev/null 2>&1; then
    echo "another T3 server already listens on :$T3_PORT. Reusing it"
  else
    start_server --host "$host" --port "$T3_PORT"
  fi

  [ "$T3_CUSTOM_ACCESS" != full ] || start_tunnel

  if [ "$T3_PUBLISH_ACTIVITY" = 1 ] && codelaunch_pid t3-serve serve >/dev/null; then
    check_link
  fi

  if [ "$yes" = 1 ]; then
    show_pairing
    return
  fi
  check_custom_listener
  if [ "$detached" = 0 ] && [ -t 0 ] && [ -t 1 ] &&
    IFS= read -rp 'Mint a pairing token? [y/N] ' answer; then
    case "$answer" in
      y|Y) show_pairing ;;
    esac
  fi
}

cmd_start() {
  local ttl detached yes=0
  pair_args start "$@"
  check_config
  codelaunch_channel_guard
  start_t3 "$@"
}

# Leaves caffeinate running, and start brings it back if it stopped
cmd_restart() {
  local ttl detached yes=0
  pair_args start "$@"
  check_config
  codelaunch_channel_guard
  # Fetch the package and runtime while the old server still runs, so a bad
  # T3_VERSION fails here and a new release doesn't add downtime
  echo "fetching $T3_PKG ..."
  t3_cli --version
  stop_t3
  start_t3 "$@"
}
