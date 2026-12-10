# shellcheck shell=bash

server_usage() {
  cat <<HELP
Usage: codelaunch server <command>

  start [TTL] [-y|--yes] [-d|--detached]
                                 Keep the Mac awake and start T3 in the configured mode
  stop [-a|--all]                Stop T3 and the tunnel. --all also lets the Mac sleep
  restart [TTL] [-y|--yes] [-d|--detached]
                                 Restart T3 to apply config changes or a new release
  pair [TTL] [-d|--detached]      Custom mode: mint a pairing code and show its URLs
  status                         Show what runs and how to reach it
  mcp pair                       Mint a two-minute read-only MCP pairing code
  logs [tunnel] [-f]             Show the T3 server log, or the tunnel log
  publish [--disable]            Turn phone notifications on or off
  setup                          Create the config from .env.example
  -- <args>                      Run the configured T3 CLI

Revoke MCP tokens in Settings → Authorized clients or with codelaunch server -- auth session revoke.

TTL sets how long a pairing code works, like 5m, 1h or 30d. The default is 15m.
In custom mode, start and restart ask before minting a pairing code in a terminal.
-y mints without asking. -d skips the prompt and QR codes. Combine them as -yd
to print a pairing code and URLs in a script. With either stdin or stdout
redirected, start and restart mint only with -y or --yes.
In custom mode, pair mints without asking. Use pair -d to skip QR codes.

Config  $HOME/.codelaunch/.env
Logs    $HOME/.codelaunch/run

Run stop and restart outside T3, like in Terminal or over SSH. A T3 agent or
T3's own terminal runs under the server, so it stops along with T3, and restart
never brings T3 back.
HELP
}

cmd_setup() {
  case "$*" in
    '') ;;
    -h|--help) server_usage; exit 0 ;;
    *) server_usage >&2; exit 2 ;;
  esac
  if [ -f "$CODELAUNCH_ENV" ]; then
    echo "config already exists at $CODELAUNCH_ENV"
  else
    cp "$CODELAUNCH_ROOT/.env.example" "$CODELAUNCH_ENV"
    echo "created $CODELAUNCH_ENV from .env.example. Fill it in, then run codelaunch server start"
  fi
}

cmd_logs() {
  local arg file=$T3_LOG follow=0
  # The server prints its startup pairing token, and a QR code of it
  local mask='s/(Token: |token=|token%3D)[A-Za-z0-9]+/\1<hidden>/g; /█|▀|▄/d'
  for arg in "$@"; do
    case "$arg" in
      tunnel) file=$TUNNEL_LOG ;;
      -f|--follow) follow=1 ;;
      -h|--help) server_usage; exit 0 ;;
      *) server_usage >&2; exit 2 ;;
    esac
  done
  if [ ! -f "$file" ]; then
    echo "no log at $file yet"
    exit 1
  fi
  if [ "$follow" = 1 ]; then
    tail -n 100 -f "$file" | sed -l -E "$mask"
  else
    tail -n 100 "$file" | sed -E "$mask"
  fi
}

cmd_server() {
  local subcommand=${1:-help}
  [ "$#" -eq 0 ] || shift
  case "$subcommand" in
    help|-h|--help) server_usage; return ;;
    mcp)
      if [ "${1:-}" != pair ] || [ "$#" -ne 1 ]; then
        echo 'Usage: codelaunch server mcp pair' >&2
        return 2
      fi
      ;;
    --|start|stop|restart|pair|status|logs|publish|setup) ;;
    *) server_usage >&2; return 2 ;;
  esac

  . "$CODELAUNCH_ROOT/lib/common.sh"
  . "$CODELAUNCH_ROOT/lib/start.sh"
  . "$CODELAUNCH_ROOT/lib/stop.sh"
  . "$CODELAUNCH_ROOT/lib/pair.sh"
  . "$CODELAUNCH_ROOT/lib/publish.sh"
  . "$CODELAUNCH_ROOT/lib/status.sh"

  case "$subcommand" in
    --) t3_cli "$@" ;;
    start) cmd_start "$@" ;;
    stop) cmd_stop "$@" ;;
    restart) cmd_restart "$@" ;;
    pair) cmd_pair "$@" ;;
    status) cmd_status "$@" ;;
    logs) cmd_logs "$@" ;;
    publish) cmd_publish "$@" ;;
    setup) cmd_setup "$@" ;;
    mcp) cmd_mcp_pair ;;
  esac
}
