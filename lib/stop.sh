# shellcheck shell=bash
# Stops the T3 server and tunnel that start started, plus everything the server
# spawned, like CodeWarp's terminal daemon, its shells and agents. T3 sign-in and
# the T3 Connect link stay in place

stop_t3() {
  if codelaunch_stop t3-serve serve; then
    echo "T3 server stopped"
  else
    echo "no T3 server started by CodeLaunch is running"
  fi
  if codelaunch_stop cloudflared 'cloudflared tunnel run'; then
    echo "tunnel stopped"
  fi
}

# --all also stops the caffeinate that start started
cmd_stop() {
  local all=0
  case "$*" in
    '') ;;
    -a|--all) all=1 ;;
    -h|--help) server_usage; exit 0 ;;
    *) server_usage >&2; exit 2 ;;
  esac
  stop_t3
  if [ "$all" = 0 ]; then
    echo "caffeinate still keeps the Mac awake. Run codelaunch server stop --all to stop it too"
  elif codelaunch_stop caffeinate 'caffeinate -dims'; then
    echo "caffeinate stopped"
  else
    echo "no caffeinate started by CodeLaunch is running"
  fi
}
