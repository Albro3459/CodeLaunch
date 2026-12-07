#!/usr/bin/env bash
# Shared config and process helpers. Source this from the repo root

# Keep logs and PID files private
umask 077

if [ -f .env ]; then
  set -a
  . ./.env
  set +a
fi

T3_MODE=${T3_MODE:-connect}
T3_CUSTOM_ACCESS=${T3_CUSTOM_ACCESS:-direct}
T3_BIND=${T3_BIND:-loopback}
T3_PACKAGE=${T3_PACKAGE:-t3}
T3_CHANNEL=${T3_CHANNEL:-latest}
T3_PUBLISH_ACTIVITY=${T3_PUBLISH_ACTIVITY:-0}
T3_PKG="$T3_PACKAGE@${T3_VERSION:-$T3_CHANNEL}"

CODELAUNCH_RUN="$HOME/.codelaunch/run"
T3_LOG="$CODELAUNCH_RUN/t3-serve.log"
mkdir -p "$CODELAUNCH_RUN"

t3_cli() {
  npx --yes "$T3_PKG" "$@"
}

# The CLI and the desktop app share ~/.t3. A CLI on another channel can migrate
# it to a schema the app can't read
codelaunch_channel_guard() {
  local apps app_channel channel=$T3_CHANNEL
  if [ "${T3_CHANNEL_SKIP_CHECK:-0}" = 1 ]; then
    echo "WARNING: T3_CHANNEL_SKIP_CHECK=1 skips the channel check"
    return 0
  fi
  # CodeWarp only builds on stable T3
  [ "$T3_PACKAGE" = t3 ] || channel=latest
  shopt -s nullglob
  apps=(/Applications/T3\ Code*.app "$HOME"/Applications/T3\ Code*.app)
  shopt -u nullglob
  [ "${#apps[@]}" -le 1 ] || echo "note: several T3 Code apps are installed, so the channel check is skipped"
  [ "${#apps[@]}" -eq 1 ] || return 0
  case "$(defaults read "${apps[0]}/Contents/Info" CFBundleShortVersionString 2>/dev/null)" in
    *nightly*) app_channel=nightly ;;
    *) app_channel=latest ;;
  esac
  [ "$app_channel" != "$channel" ] || return 0
  echo "REFUSING: ${apps[0]} is on $app_channel, but $T3_PKG runs on $channel"
  echo "  Fix T3_CHANNEL in .env, or set T3_CHANNEL_SKIP_CHECK=1 if the mismatch is on purpose"
  return 1
}

# Print the PID in run/$1.pid while its command still contains $2, so a stale
# file from before a reboot never points at an unrelated process
codelaunch_pid() {
  local pid
  [ -f "$CODELAUNCH_RUN/$1.pid" ] || return 1
  read -r pid < "$CODELAUNCH_RUN/$1.pid" || true
  case "$(ps -p "${pid:-0}" -o command= 2>/dev/null)" in
    *"$2"*) echo "$pid" ;;
    *) return 1 ;;
  esac
}

# $1 and every process under it. Collect them before signaling since children
# move to launchd once their parent exits
codelaunch_tree() {
  local child
  echo "$1"
  for child in $(pgrep -P "$1" || true); do
    codelaunch_tree "$child"
  done
}

# Stop the process in run/$1.pid and everything under it. Returns 1 when it
# wasn't running
codelaunch_stop() {
  local pid pids _
  if ! pid=$(codelaunch_pid "$1" "$2"); then
    rm -f "$CODELAUNCH_RUN/$1.pid"
    return 1
  fi
  pids=$(codelaunch_tree "$pid")
  kill $pids 2>/dev/null || true
  for _ in $(seq 1 20); do
    kill -0 $pids 2>/dev/null || break
    sleep 1
  done
  if kill -0 $pids 2>/dev/null; then
    kill -9 $pids 2>/dev/null || true
    sleep 1
  fi
  rm -f "$CODELAUNCH_RUN/$1.pid"
}
