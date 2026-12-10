# shellcheck shell=bash
# Read-only summary of what runs and how to reach it

row() {
  printf '%-14s %s\n' "$1" "$2"
}

cmd_status() {
  local pid pids='' ours=0 servers server_pids version listen status link='' label address access=Access
  local port=${T3_PORT:-3773}
  case "$*" in
    '') ;;
    -h|--help) server_usage; exit 0 ;;
    *) server_usage >&2; exit 2 ;;
  esac

  row CodeLaunch "$(codelaunch_version)"
  if [ -f "$CODELAUNCH_ENV" ]; then
    row Config "$CODELAUNCH_ENV"
  else
    row Config "missing. Run codelaunch server setup"
  fi
  echo

  # Include the server when status runs inside its terminal
  if pid=$(codelaunch_pid t3-serve serve); then
    ours=1
    row T3 "running, pid $pid, started by codelaunch"
    pids=$(codelaunch_tree "$pid" -a)
  elif pid=$(lsof -tiTCP:"$port" -sTCP:LISTEN 2>/dev/null); then
    pid=${pid%%$'\n'*}
    row T3 "running, pid $pid, not started by codelaunch"
    pids=$(codelaunch_tree "$pid" -a)
  else
    row T3 "not running"
  fi
  if [ -n "$pids" ]; then
    pids=$(echo $pids | tr ' ' ,)
    servers=$(ps -ww -o pid=,command= -p "$pids" | awk '/^[[:space:]]*[0-9]+[[:space:]]+(.+\/)?t3 serve([[:space:]]|$)/') || true
    version=$(sed -n 's|.*/runtime/versions/\([^/]*\)/t3 serve.*|\1|p' <<< "$servers" | sort -u)
    row Package "$T3_PKG, running ${version:-unknown}"

    # T3 helpers can listen on their own ports
    server_pids=$pid
    if [ "$ours" = 1 ]; then
      server_pids=$(awk 'NF { print $1 }' <<< "$servers" | paste -sd , -)
    fi
    if [ -n "$server_pids" ]; then
      listen=$(lsof -nP -a -p "$server_pids" -c t3 -iTCP -sTCP:LISTEN 2>/dev/null | awk 'NR > 1 { print $9 }' | sort -u | paste -sd ' ' -) || true
    fi
    row Listening "${listen:-unknown}"
  else
    row Package "$T3_PKG"
  fi

  if pid=$(codelaunch_pid caffeinate 'caffeinate -dims'); then
    row Caffeinate "running, pid $pid, started by codelaunch"
  elif pid=$(pgrep -f '^caffeinate -dims'); then
    row Caffeinate "running, pid ${pid%%$'\n'*}, not started by codelaunch"
  else
    row Caffeinate "not running, so the Mac can sleep"
  fi
  echo

  if [ "$T3_MODE" = connect ]; then
    row Mode connect
    row Access "T3 Connect at https://app.t3.codes or in the T3 Code iOS app"
  else
    row Mode "$T3_MODE/$T3_CUSTOM_ACCESS, bind $T3_BIND"
    if [ "$T3_CUSTOM_ACCESS" = full ]; then
      if pid=$(codelaunch_pid cloudflared 'cloudflared tunnel run'); then
        row Access "https://${T3_HOSTNAME:-}, tunnel running, pid $pid"
      else
        row Access "https://${T3_HOSTNAME:-}, but the tunnel isn't running"
      fi
      access=''
    fi
    row "$access" "http://127.0.0.1:$port"
    if [ "$T3_BIND" = all ]; then
      while read -r label address; do
        row '' "http://$address:$port ($label)"
      done < <(lan_addresses)
    fi
  fi

  if ! status=$(t3_cli connect status --json); then
    row Connect "unknown, connect status failed"
    return
  fi
  # The log only covers the server CodeLaunch started
  if [ "$ours" = 1 ] && jq -e .desired <<< "$status" >/dev/null; then
    if grep -qF 'T3 Connect desired link reconciled on startup' "$T3_LOG"; then
      link=', accepted at last start'
    elif grep -qF 'Failed to reconcile T3 Connect desired link on startup' "$T3_LOG"; then
      link=', rejected at last start. Run codelaunch server -- connect login --headless, then codelaunch server restart'
    fi
  fi
  row Connect "$(jq -r '
    if (.authenticated | not) then "signed out"
    elif .revoked then "link revoked"
    elif (.desired | not) then "signed in, not linked"
    elif .linkMode == "publish_only" then "signed in, publish-only link"
    else "signed in, full link" end' <<< "$status")$link"
  row Notifications "$(jq -r 'if .publishAgentActivity then "on" else "off. Turn them on with codelaunch server publish" end' <<< "$status")"
  [ "$T3_MODE" != custom ] || publish_check "$status"
}
