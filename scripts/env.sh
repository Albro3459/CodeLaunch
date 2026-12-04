#!/usr/bin/env bash
# Shared environment and private runtime helpers. Source this file; do not execute it.

CODELAUNCH_VALUE=''

codelaunch_trim() {
  CODELAUNCH_VALUE=$1
  CODELAUNCH_VALUE="${CODELAUNCH_VALUE#${CODELAUNCH_VALUE%%[!$' \t\r\n']*}}"
  CODELAUNCH_VALUE="${CODELAUNCH_VALUE%${CODELAUNCH_VALUE##*[!$' \t\r\n']}}"
}

codelaunch_allowed_env() {
  case "$1" in
    T3_ENABLED|T3_MODE|T3_CUSTOM_ACCESS) return 0 ;;
    T3_HOSTNAME|T3_PORT|T3_BIND|T3_CHANNEL|T3_CHANNEL_SKIP_CHECK|T3_PACKAGE|T3_VERSION|T3_PUBLISH_ACTIVITY|TUNNEL_NAME|ACCESS_EMAIL|CLOUDFLARE_TEAM) return 0 ;;
    *) return 1 ;;
  esac
}

codelaunch_requested_env() {
  local key=$1 requested
  shift
  [ "$#" -eq 0 ] && return 0
  for requested in "$@"; do
    [ "$requested" = "$key" ] && return 0
  done
  return 1
}

codelaunch_parse_value() {
  local value=$1 first last inner char next i
  codelaunch_trim "$value"
  value=$CODELAUNCH_VALUE
  [ -z "$value" ] && { CODELAUNCH_VALUE=''; return 0; }
  first=${value:0:1}
  last=${value: -1}
  if [ "$first" = "'" ] || [ "$first" = '"' ]; then
    [ "$last" = "$first" ] || return 1
    inner=${value:1:${#value}-2}
    value=''
    i=0
    while [ "$i" -lt "${#inner}" ]; do
      char=${inner:$i:1}
      if [ "$first" = '"' ] && [ "$char" = $'\\' ]; then
        i=$((i + 1))
        [ "$i" -lt "${#inner}" ] || return 1
        next=${inner:$i:1}
        [ "$next" = $'\\' ] || [ "$next" = '"' ] || return 1
        value=$value$next
      else
        [ "$char" != "$first" ] || return 1
        case "$char" in
          [A-Za-z0-9._:@/+,%-]|' ') value=$value$char ;;
          *) return 1 ;;
        esac
      fi
      i=$((i + 1))
    done
  else
    case "$value" in
      *[!A-Za-z0-9._:@/+,%-]*) return 1 ;;
    esac
  fi
  CODELAUNCH_VALUE=$value
}

codelaunch_load_env() {
  local optional=0 env_file=.env
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --optional) optional=1; shift ;;
      --file)
        [ "$#" -ge 2 ] || { echo "codelaunch_load_env: --file requires a path" >&2; return 2; }
        env_file=$2
        shift 2
        ;;
      --) shift; break ;;
      -*) echo "codelaunch_load_env: unknown option '$1'" >&2; return 2 ;;
      *) break ;;
    esac
  done

  local requested
  for requested in "$@"; do
    codelaunch_allowed_env "$requested" || {
      echo "codelaunch_load_env: unsupported variable '$requested'" >&2
      return 2
    }
  done

  if [ ! -f "$env_file" ]; then
    [ "$optional" = 1 ] && return 0
    echo "$env_file missing. Run: cp .env.example .env and fill it in." >&2
    return 1
  fi

  local line line_number=0 key raw_value value
  while IFS= read -r line || [ -n "$line" ]; do
    line_number=$((line_number + 1))
    case "$line" in *$'\r') line=${line%$'\r'} ;; esac
    codelaunch_trim "$line"
    line=$CODELAUNCH_VALUE
    [ -z "$line" ] && continue
    case "$line" in \#*) continue ;; esac

    case "$line" in
      export[[:space:]]*) line=${line#export}; codelaunch_trim "$line"; line=$CODELAUNCH_VALUE ;;
    esac
    case "$line" in
      *=*) ;;
      *) continue ;;
    esac

    key=${line%%=*}
    raw_value=${line#*=}
    codelaunch_trim "$key"
    key=$CODELAUNCH_VALUE
    # Only the requested keys are parsed; anything else in .env is ignored.
    codelaunch_requested_env "$key" "$@" || continue
    if [[ ! "$key" =~ ^[A-Z][A-Z0-9_]*$ ]]; then
      echo "$env_file:$line_number: invalid variable name '$key'" >&2
      return 1
    fi
    codelaunch_allowed_env "$key" || {
      echo "$env_file:$line_number: unsupported variable '$key'" >&2
      return 1
    }
    codelaunch_parse_value "$raw_value" || {
      echo "$env_file:$line_number: unsupported value for '$key'" >&2
      return 1
    }
    value=$CODELAUNCH_VALUE
    printf -v "$key" '%s' "$value"
    export "$key"
  done < "$env_file"
}

codelaunch_require_env() {
  local key
  for key in "$@"; do
    [ -n "${!key:-}" ] || { echo "set $key in .env" >&2; return 1; }
  done
}

codelaunch_private_file() {
  [ ! -e "$1" ] || chmod 600 "$1"
}

codelaunch_reset_private_log() {
  [ ! -L "$1" ] || { echo "REFUSING: log path is a symlink: $1" >&2; return 1; }
  : > "$1" || return 1
  chmod 600 "$1"
}

# Current non-loopback, non-link-local IPv4 addresses.
codelaunch_local_ipv4() {
  /sbin/ifconfig 2>/dev/null \
    | awk '$1 == "inet" && $2 != "127.0.0.1" { print $2 }' \
    | grep -vE '^169\.254\.' \
    | sort -u
}

# Emits `label|address` rows for active VPN interfaces, in stable order.
codelaunch_vpn_ipv4() {
  local iface address
  /sbin/ifconfig -l 2>/dev/null | tr ' ' '\n' | awk '/^utun[0-9]+$/ { print }' | sort | while IFS= read -r iface; do
    [ -n "$iface" ] || continue
    /sbin/ifconfig "$iface" 2>/dev/null \
      | awk '$1 == "inet" { print $2 }' \
      | while IFS= read -r address; do
          case "$address" in
            ''|127.*|169.254.*) continue ;;
            *.*.*.*) printf 'VPN|%s\n' "$address" ;;
          esac
        done
  done | sort -t '|' -k2,2 -k1,1 -u
}

# Emits one `label|address` row for the active Wi-Fi interface.
codelaunch_wifi_ipv4() {
  local port address
  [ -x /usr/sbin/networksetup ] || return 0
  [ -x /usr/sbin/ipconfig ] || return 0
  port=$(/usr/sbin/networksetup -listallhardwareports 2>/dev/null \
    | awk '/^Hardware Port: (Wi-Fi|AirPort)$/ { wanted=1; next } /^Hardware Port:/ { wanted=0 } wanted && /^Device:/ { print $2; exit }')
  [ -n "$port" ] || return 0
  address=$(/usr/sbin/ipconfig getifaddr "$port" 2>/dev/null || true)
  case "$address" in
    ''|127.*|169.254.*) return 0 ;;
    *.*.*.*) printf 'Wi-Fi|%s\n' "$address" ;;
  esac
}

# Match only the named tunnel, not unrelated cloudflared connectors.
codelaunch_tunnel_pids() {
  local name=$1 pid args
  [ -n "$name" ] || return 0
  for pid in $(pgrep -f 'cloudflared tunnel run' 2>/dev/null); do
    args=$(ps -ww -p "$pid" -o args= 2>/dev/null) || continue
    case " $args " in *" $name "*) echo "$pid" ;; esac
  done
}

codelaunch_prepare_runtime() {
  local root="$HOME/.codelaunch"
  CODELAUNCH_RUNTIME_DIR="$root/run"
  [ ! -L "$root" ] || { echo "REFUSING: runtime path is a symlink: $root" >&2; return 1; }
  [ ! -L "$CODELAUNCH_RUNTIME_DIR" ] || { echo "REFUSING: runtime path is a symlink: $CODELAUNCH_RUNTIME_DIR" >&2; return 1; }
  mkdir -p "$root" "$CODELAUNCH_RUNTIME_DIR" || return 1
  chmod 700 "$root" "$CODELAUNCH_RUNTIME_DIR" || return 1
  export CODELAUNCH_RUNTIME_DIR
}

# --- T3 lifecycle ----------------------------------------------------------
# Log lines the server prints on startup. The reconcile pair is the only signal
# that the stored T3 Connect credential still works - `connect status` reports
# "provisioned" off local files even after the relay refused the credential.
CODELAUNCH_T3_READY='T3 Code server is ready.'
CODELAUNCH_T3_RECONCILE_OK='T3 Connect desired link reconciled on startup'
CODELAUNCH_T3_RECONCILE_FAIL='Failed to reconcile T3 Connect desired link on startup'

# Reads the channel from CFBundleShortVersionString (e.g. 0.0.29-nightly.20260722.875 -> nightly) so a renamed .app still classifies correctly.
codelaunch_t3_app_channel() {
  local ver
  ver=$(defaults read "$1/Contents/Info" CFBundleShortVersionString 2>/dev/null) || return 1
  [ -n "$ver" ] || return 1
  case "$ver" in
    *nightly*) echo "nightly" ;;
    *)         echo "latest" ;;
  esac
}

# Prefers the app that owns $1, when a port is given, since that's the backend
# the CLI will migrate against. Falls back to scanning installed bundles.
# Returns 2 when several are installed and none owns the port.
codelaunch_t3_desktop_app() {
  local port=${1:-} running_pid running_cmd found='' n=0 dir app
  if [ -n "$port" ]; then
    running_pid=$(lsof -nP -iTCP:"$port" -sTCP:LISTEN -t 2>/dev/null | head -1 || true)
    if [ -n "$running_pid" ]; then
      running_cmd=$(ps -p "$running_pid" -o command= 2>/dev/null || true)
      # Strips at the first ".app/" to get the outermost bundle, since Electron helper bundles are nested and have no version string of their own.
      case "$running_cmd" in
        *.app/Contents/*) printf '%s\n' "${running_cmd%%.app/*}.app"; return 0 ;;
      esac
    fi
  fi
  for dir in /Applications "$HOME/Applications"; do
    for app in "$dir"/T3\ Code*.app; do
      [ -d "$app" ] || continue
      found=$app
      n=$((n + 1))
    done
  done
  [ "$n" -ne 0 ] || return 1
  [ "$n" -eq 1 ] || return 2
  printf '%s\n' "$found"
}

# Check T3_CHANNEL against the desktop app to protect the shared ~/.t3 store
codelaunch_t3_channel_guard() {
  local channel=$1 port=${2:-} app status app_channel
  if [ "${T3_CHANNEL_SKIP_CHECK:-0}" = 1 ]; then
    echo "WARNING: T3_CHANNEL_SKIP_CHECK=1 - channel match not verified"
    return 0
  fi
  if ! app=$(codelaunch_t3_desktop_app "$port"); then
    status=$?
    if [ "$status" -eq 2 ]; then
      echo "note: multiple T3 Code apps installed - cannot verify T3_CHANNEL against a specific one"
    else
      echo "no T3 desktop app found - using T3_CHANNEL=$channel for the headless backend"
    fi
    return 0
  fi
  if ! app_channel=$(codelaunch_t3_app_channel "$app"); then
    echo "note: could not read a version from $app - skipping channel check"
    return 0
  fi
  if [ "$app_channel" != "$channel" ]; then
    echo "REFUSING: T3_CHANNEL=$channel but the desktop app is '$app_channel'."
    echo "  app:  $app"
    echo "  Mismatched channels can corrupt the shared ~/.t3 store during migrations."
    echo "  Fix: set T3_CHANNEL=$app_channel in .env, or install the $channel cask."
    echo "  Override (not recommended): T3_CHANNEL_SKIP_CHECK=1 ./t3-start.sh"
    return 1
  fi
  echo "channel ok: T3_CHANNEL=$channel matches the desktop app"
}

# Set the npm command and hint for the selected T3 package
codelaunch_t3_cli_init() {
  local pkg=$1 channel=${T3_CHANNEL:-latest}
  if [ "${T3_PACKAGE:-t3}" = t3 ]; then
    case "$channel" in
      nightly|latest) ;;
      *) echo "T3_CHANNEL must be 'nightly' or 'latest', got '$channel'"; return 1 ;;
    esac
  fi
  case "$pkg" in -*) echo "T3_PACKAGE must be an npm package name" >&2; return 1 ;; esac
  if [ "${T3_PACKAGE:-t3}" != t3 ]; then
    # Its releases are stable builds, so the desktop channel check compares against latest.
    # Only an exact version pin can deliberately run on another channel's data
    local pinned=0 version_pattern='^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$'
    if [[ ${T3_VERSION:-} =~ $version_pattern ]]; then pinned=1; fi
    if [ "$channel" != latest ] && { [ "$pinned" != 1 ] || [ "${T3_CHANNEL_SKIP_CHECK:-0}" != 1 ]; }; then
      echo "$T3_PACKAGE publishes stable builds only. Set T3_CHANNEL=latest in .env. A pinned T3_VERSION runs against another channel's data only with T3_CHANNEL_SKIP_CHECK=1." >&2
      return 1
    fi
    unset T3CODE_WARP_BUNDLE_DIR T3CODE_PANELWARP_DIR
  fi
  CODELAUNCH_T3_CLI=(npx --yes "$pkg")
  CODELAUNCH_T3_HINT="npx --yes $pkg"
}

codelaunch_t3_cli() {
  "${CODELAUNCH_T3_CLI[@]}" "$@"
}

# Prints ok, failed, or unknown for this boot's T3 Connect link reconcile.
codelaunch_t3_wait_reconcile() {
  local log=$1 timeout=${2:-45} _
  for _ in $(seq 1 "$timeout"); do
    if grep -qF "$CODELAUNCH_T3_RECONCILE_OK" "$log" 2>/dev/null; then echo ok; return 0; fi
    if grep -qF "$CODELAUNCH_T3_RECONCILE_FAIL" "$log" 2>/dev/null; then echo failed; return 0; fi
    sleep 1
  done
  echo unknown
}

codelaunch_t3_state_file() {
  local root="$HOME/.codelaunch"
  [ ! -L "$root" ] || return 2
  [ ! -L "$root/run" ] || return 2
  printf '%s/run/t3-serve.pid\n' "$root"
}

codelaunch_t3_start_identity() {
  local pid=$1 identity
  # Pin locale/timezone so the recorded identity compares stably across DST changes
  identity=$(LC_ALL=C TZ=UTC ps -p "$pid" -o lstart= 2>/dev/null | awk '{$1=$1; print}') || return 1
  [ -n "$identity" ] || return 1
  printf '%s\n' "$identity"
}

codelaunch_t3_command() {
  local pid=$1 args
  case "$pid" in ''|*[!0-9]*) return 1 ;; esac
  args=$(ps -ww -p "$pid" -o args= 2>/dev/null) || return 1
  codelaunch_trim "$args"
  [ -n "$CODELAUNCH_VALUE" ] || return 1
  printf '%s\n' "$CODELAUNCH_VALUE"
}

# Every descendant of $1. Collect them before signalling, since each one is
# reparented to launchd once its parent exits and can no longer be found by parent.
# Skips CodeWarp's PTY daemon and its shells, which t3-stop.sh stops on its
# own after the servers.
codelaunch_t3_descendant_pids() {
  local parent=$1 pid
  case "$parent" in ''|*[!0-9]*) return 0 ;; esac
  for pid in $(pgrep -P "$parent" 2>/dev/null || true); do
    case "$(ps -ww -p "$pid" -o args= 2>/dev/null)" in
      */panelwarp/daemon.js) continue ;;
    esac
    printf '%s\n' "$pid"
    codelaunch_t3_descendant_pids "$pid"
  done
}

# Find the Warp PTY daemons started by $1. Pass '' to find orphans listed in
# the T3 home's panelwarp state. Packaged orphans must run from that home's runtime
codelaunch_t3_warp_daemon_pids() {
  local server=$1 t3_home versions listed='' pid parent uid args runtime
  if [ -z "$server" ]; then
    codelaunch_trim "${T3CODE_HOME:-}"
    t3_home=${CODELAUNCH_VALUE:-$HOME/.t3}
    case "$t3_home" in
      '~') t3_home=$HOME ;;
      '~/'*|'~\'*) t3_home="$HOME/${t3_home:2}" ;;
      /*) ;;
      *) t3_home="$(pwd -P)/$t3_home" ;;
    esac
    t3_home=$(cd -L -- "$t3_home" 2>/dev/null && pwd -L || printf '%s\n' "$t3_home")
    versions="${t3_home%/}/runtime/versions"
    listed=$(grep -oE '"pid": *[0-9]+' "${t3_home%/}/userdata/warp/daemon/pty-host.json" 2>/dev/null |
      grep -oE '[0-9]+$' || true)
    [ -n "$listed" ] || return 0
  fi
  for pid in $(pgrep -f '/panelwarp/daemon\.js' 2>/dev/null || true); do
    read -r parent uid args < <(ps -ww -p "$pid" -o ppid=,uid=,args= 2>/dev/null) || continue
    [ "$uid" = "$EUID" ] && [ "$parent" = "${server:-1}" ] || continue
    if [ -z "$server" ]; then
      printf '%s\n' $listed | grep -qx "$pid" || continue
    fi
    case "$args" in
      *"/t3 __warp-daemon "*)
        runtime=${args%%"/t3 __warp-daemon "*}
        case "$runtime" in /*) ;; *) continue ;; esac
        case "${runtime##*/runtime/versions/}" in ''|*/*) continue ;; esac
        [ "$args" = "$runtime/t3 __warp-daemon $runtime/panelwarp/daemon.js" ] || continue
        if [ -z "$server" ]; then
          case "${runtime#"$versions/"}" in ''|*/*) continue ;; esac
        fi
        ;;
      */panelwarp/daemon.js)
        case "${args%% *}" in node|*/node) ;; *) continue ;; esac
        ;;
      *) continue ;;
    esac
    printf '%s\n' "$pid"
  done
}

codelaunch_t3_is_serve() {
  local args
  args=$(ps -ww -p "$1" -o args= 2>/dev/null) || return 1
  case "$args" in
    *.app/Contents/*) return 1 ;;
    *"t3 serve"*|*"/t3code/apps/server/src/bin.ts serve"*|*"/t3code/scripts/warp-cli.ts serve"*) return 0 ;;
  esac
  return 1
}

# The deepest `t3 serve` process is the real server. Since 0.1.0, `npx t3` runs
# a node launcher that spawnSyncs the native binary without forwarding signals,
# so npx, sh, and that launcher all match `t3 serve` above it.
codelaunch_t3_is_server() {
  local pid=$1 child
  codelaunch_t3_is_serve "$pid" || return 1
  for child in $(pgrep -P "$pid" 2>/dev/null || true); do
    if codelaunch_t3_is_serve "$child"; then return 1; fi
  done
  return 0
}

# Include $1 in case it is already the server
codelaunch_t3_server_pid() {
  local pid
  for pid in "$1" $(codelaunch_t3_descendant_pids "$1"); do
    if codelaunch_t3_is_server "$pid"; then printf '%s\n' "$pid"; return 0; fi
  done
  return 1
}

codelaunch_t3_read_state() {
  local file pid identity command mode extra
  CODELAUNCH_T3_PID=''
  CODELAUNCH_T3_START_IDENTITY=''
  CODELAUNCH_T3_COMMAND=''
  CODELAUNCH_T3_MODE=''
  file=$(codelaunch_t3_state_file) || return 2
  [ -e "$file" ] || return 1
  [ ! -L "$file" ] || return 2
  [ -f "$file" ] || return 2
  [ -s "$file" ] || return 1
  extra=''
  { IFS= read -r pid; IFS= read -r identity; IFS= read -r command; IFS= read -r mode; IFS= read -r extra; } < "$file" || true
  case "$pid" in ''|0|*[!0-9]*) return 2 ;; esac
  [ -n "$identity" ] && [ -n "$command" ] && [ -z "$extra" ] || return 2
  case "$mode" in connect|custom-direct|custom-full) ;; *) return 2 ;; esac
  CODELAUNCH_T3_PID=$pid
  CODELAUNCH_T3_START_IDENTITY=$identity
  CODELAUNCH_T3_COMMAND=$command
  CODELAUNCH_T3_MODE=$mode
}

codelaunch_t3_write_state() {
  local pid=$1 mode=$2 file identity command
  codelaunch_prepare_runtime || return 2
  file=$(codelaunch_t3_state_file) || return 2
  [ ! -L "$file" ] || { echo "REFUSING: T3 state path is a symlink: $file" >&2; return 1; }
  identity=$(codelaunch_t3_start_identity "$pid") || return 1
  command=$(codelaunch_t3_command "$pid") || return 1
  printf '%s\n%s\n%s\n%s\n' "$pid" "$identity" "$command" "$mode" > "$file" || return 1
  chmod 600 "$file"
}

codelaunch_t3_clear_state() {
  local file
  file=$(codelaunch_t3_state_file) || return 2
  [ ! -L "$file" ] || { echo "REFUSING: T3 state path is a symlink: $file" >&2; return 1; }
  [ ! -e "$file" ] || : > "$file" || return 1
  [ ! -e "$file" ] || chmod 600 "$file"
}

# True when $1 is still the exact server recorded in the state file.
codelaunch_t3_state_matches() {
  local pid=$1
  case "$pid" in ''|*[!0-9]*) return 1 ;; esac
  codelaunch_t3_read_state || return 1
  [ "$CODELAUNCH_T3_PID" = "$pid" ] || return 1
  kill -0 "$pid" 2>/dev/null || return 1
  [ "$(codelaunch_t3_command "$pid" 2>/dev/null)" = "$CODELAUNCH_T3_COMMAND" ] || return 1
  [ "$(codelaunch_t3_start_identity "$pid" 2>/dev/null)" = "$CODELAUNCH_T3_START_IDENTITY" ]
}

# Prints the owned PID and leaves CODELAUNCH_T3_PID/CODELAUNCH_T3_MODE set, so
# call it directly - through $( ) the record stays in the subshell. Returns 1
# when nothing is owned, 2 when the record exists but cannot be trusted.
codelaunch_t3_owned_pid() {
  local pid rc
  codelaunch_t3_read_state
  rc=$?
  case "$rc" in
    1) return 1 ;;
    2) return 2 ;;
  esac
  pid=$CODELAUNCH_T3_PID
  if codelaunch_t3_state_matches "$pid"; then
    printf '%s\n' "$pid"
    return 0
  fi
  # Provably not the recorded server any more (dead or recycled PID), so the
  # record is stale rather than untrustworthy - drop it instead of wedging start.
  codelaunch_t3_clear_state || return 2
  return 1
}

# Headless T3 servers that CodeLaunch did not start, minus any PID passed in.
# Reported, never signalled.
codelaunch_t3_unowned_pids() {
  local excluded=" $* " pid
  for pid in $(pgrep -f 't3 serve|/t3code/apps/server/src/bin\.ts serve|/t3code/scripts/warp-cli\.ts serve' 2>/dev/null || true); do
    case "$excluded" in *" $pid "*) continue ;; esac
    if codelaunch_t3_is_server "$pid"; then printf '%s\n' "$pid"; fi
  done
}

# Bare t3 commands and desktop backends can listen without a serve argument
codelaunch_t3_backend_listening() {
  local pid args executable
  for pid in $(lsof -nP -iTCP -sTCP:LISTEN -t 2>/dev/null | sort -u); do
    args=$(codelaunch_t3_command "$pid") || continue
    case "$args" in *"/t3 __warp-daemon "*) continue ;; esac
    # The executable itself, even in a path with spaces, but not an argument naming t3
    executable=$(ps -p "$pid" -o comm= 2>/dev/null) || executable=''
    [ "${executable##*/}" = t3 ] && return 0
    # Source servers however they were started. A false match only skips cleanup
    case "$args" in
      *.app/Contents/MacOS/T3\ Code*|*warp-cli.ts*|*src/bin.ts*) return 0 ;;
    esac
  done
  return 1
}

# Unowned servers an earlier CodeLaunch run started and lost track of, like the
# native server that stops before 0.1.0 support left running. Their stdout is
# still the CodeLaunch log, which proves who started them.
codelaunch_t3_stray_pids() {
  local log="$HOME/.codelaunch/run/t3-serve.log" pid out
  for pid in $(codelaunch_t3_unowned_pids "$@"); do
    out=$(lsof -a -p "$pid" -d 1 -Fn 2>/dev/null | sed -n 's/^n//p')
    [ "$out" = "$log" ] && printf '%s\n' "$pid"
  done
  return 0
}

# SIGTERM the process and everything under it, escalating once after a grace period.
codelaunch_t3_stop_pid() {
  local pid=$1 pids p alive _
  pids="$pid $(codelaunch_t3_descendant_pids "$pid" | tr '\n' ' ')"
  for p in $pids; do kill "$p" 2>/dev/null || true; done
  for _ in $(seq 1 20); do
    alive=0
    for p in $pids; do
      if kill -0 "$p" 2>/dev/null; then alive=1; fi
    done
    [ "$alive" = 0 ] && return 0
    sleep 1
  done
  for p in $pids; do kill -9 "$p" 2>/dev/null || true; done
  sleep 1
  for p in $pids; do
    if kill -0 "$p" 2>/dev/null; then return 1; fi
  done
  return 0
}

# Starts `t3 serve` fully detached from the calling shell, verifies the server
# actually came up, and records ownership of the server itself, since the npx
# chain above it can die without taking it down. Extra arguments go to the CLI.
# Needs codelaunch_t3_cli_init first.
# The T3 CLI's only background lifecycle is `t3 service install`, which registers
# a launchd agent that also starts at login - too much persistent state for a
# start/stop pair, so CodeLaunch supervises the process itself.
codelaunch_t3_serve_start() {
  local mode=$1 log=$2
  shift 2
  local pid='' server='' ready=0 _
  codelaunch_reset_private_log "$log" || return 1
  nohup "${CODELAUNCH_T3_CLI[@]}" serve "$@" </dev/null >"$log" 2>&1 &
  pid=$!
  for _ in $(seq 1 90); do
    if grep -qF "$CODELAUNCH_T3_READY" "$log" 2>/dev/null; then ready=1; break; fi
    kill -0 "$pid" 2>/dev/null || break
    sleep 1
  done
  if [ "$ready" != 1 ]; then
    echo "T3 server did not report ready; last log lines:" >&2
    tail -20 "$log" >&2
    codelaunch_t3_stop_pid "$pid" || true
    return 1
  fi
  server=$(codelaunch_t3_server_pid "$pid" || true)
  if [ -z "$server" ]; then
    echo "T3 server process could not be verified; last log lines:" >&2
    tail -20 "$log" >&2
    codelaunch_t3_stop_pid "$pid" || true
    return 1
  fi
  if ! codelaunch_t3_write_state "$server" "$mode"; then
    echo "T3 server started, but CodeLaunch could not record ownership of PID $server" >&2
    echo "  ./t3-stop.sh will still find it through its log. Or stop it with: kill $server" >&2
    return 1
  fi
  printf '%s\n' "$server"
}

codelaunch_t3_tunnel_state_file() {
  local root="$HOME/.codelaunch"
  [ ! -L "$root" ] || return 2
  [ ! -L "$root/run" ] || return 2
  printf '%s/run/t3-tunnel\n' "$root"
}

# Recorded so shutdown tears down the tunnel that was actually started, even if
# .env has since moved to another mode or another tunnel name.
codelaunch_t3_write_tunnel_state() {
  local name=$1 file
  codelaunch_prepare_runtime || return 2
  file=$(codelaunch_t3_tunnel_state_file) || return 2
  [ ! -L "$file" ] || { echo "REFUSING: T3 tunnel state path is a symlink: $file" >&2; return 1; }
  printf '%s\n' "$name" > "$file" || return 1
  chmod 600 "$file"
}

codelaunch_t3_read_tunnel_state() {
  local file name extra
  CODELAUNCH_T3_TUNNEL=''
  file=$(codelaunch_t3_tunnel_state_file) || return 2
  [ -e "$file" ] || return 1
  [ ! -L "$file" ] || return 2
  [ -f "$file" ] || return 2
  [ -s "$file" ] || return 1
  extra=''
  { IFS= read -r name; IFS= read -r extra; } < "$file" || true
  [ -n "$name" ] && [ -z "$extra" ] || return 2
  case "$name" in *[!A-Za-z0-9._-]*) return 2 ;; esac
  CODELAUNCH_T3_TUNNEL=$name
}

codelaunch_t3_clear_tunnel_state() {
  local file
  file=$(codelaunch_t3_tunnel_state_file) || return 2
  [ ! -L "$file" ] || { echo "REFUSING: T3 tunnel state path is a symlink: $file" >&2; return 1; }
  [ ! -e "$file" ] || : > "$file" || return 1
  [ ! -e "$file" ] || chmod 600 "$file"
}

codelaunch_caffeinate_pid_file() {
  local root="$HOME/.codelaunch"
  [ ! -L "$root" ] || return 2
  [ ! -L "$root/run" ] || return 2
  printf '%s/caffeinate.pid\n' "$root/run"
}

codelaunch_caffeinate_record_pid() {
  local file record pid identity
  file=$(codelaunch_caffeinate_pid_file) || return 2
  [ -e "$file" ] || return 1
  [ ! -L "$file" ] || return 2
  [ -f "$file" ] || return 2
  [ -s "$file" ] || return 1
  record=$(awk 'NR == 1 { pid = $0; next } NR == 2 { identity = $0; next } { bad = 1 } END { if (bad || pid !~ /^[0-9]+$/ || pid == 0 || identity == "") exit 1; print pid; print identity }' "$file") || return 2
  pid=${record%%$'\n'*}
  identity=${record#*$'\n'}
  printf -v CODELAUNCH_CAFFEINATE_PID '%s' "$pid"
  printf -v CODELAUNCH_CAFFEINATE_START_IDENTITY '%s' "$identity"
  return 0
}

codelaunch_caffeinate_clear_record() {
  local file
  file=$(codelaunch_caffeinate_pid_file) || return 2
  [ ! -L "$file" ] || { echo "REFUSING: caffeinate PID path is a symlink: $file" >&2; return 1; }
  [ ! -e "$file" ] || : > "$file" || return 1
  [ ! -e "$file" ] || chmod 600 "$file"
}

codelaunch_caffeinate_start_identity() {
  local pid=$1 identity
  # Pin locale/timezone so the recorded identity compares stably across DST changes
  identity=$(LC_ALL=C TZ=UTC ps -p "$pid" -o lstart= 2>/dev/null | awk '{$1=$1; print}') || return 1
  [ -n "$identity" ] || return 1
  printf '%s\n' "$identity"
}

codelaunch_caffeinate_exact_command() {
  local pid=$1 args
  case "$pid" in ''|*[!0-9]*) return 1 ;; esac
  args=$(ps -ww -p "$pid" -o args= 2>/dev/null) || return 1
  codelaunch_trim "$args"
  args=$CODELAUNCH_VALUE
  case "$args" in
    'caffeinate -dims'|/*/caffeinate\ -dims) return 0 ;;
    *) return 1 ;;
  esac
}

# True when $1 is still the exact caffeinate recorded in the PID file.
# Re-reads the record each call so it can be used again after a signal, when the PID may have been recycled.
codelaunch_caffeinate_record_matches() {
  local pid=$1
  case "$pid" in ''|*[!0-9]*) return 1 ;; esac
  codelaunch_caffeinate_record_pid || return 1
  [ "$CODELAUNCH_CAFFEINATE_PID" = "$pid" ] || return 1
  kill -0 "$pid" 2>/dev/null || return 1
  codelaunch_caffeinate_exact_command "$pid" || return 1
  [ "$(codelaunch_caffeinate_start_identity "$pid")" = "$CODELAUNCH_CAFFEINATE_START_IDENTITY" ]
}

codelaunch_caffeinate_owned_pid() {
  local pid rc
  codelaunch_caffeinate_record_pid
  rc=$?
  case "$rc" in
    1) return 1 ;;
    2) return 2 ;;
  esac
  pid=$CODELAUNCH_CAFFEINATE_PID
  if codelaunch_caffeinate_record_matches "$pid"; then
    printf '%s\n' "$pid"
    return 0
  fi
  codelaunch_caffeinate_clear_record || return 2
  return 1
}

codelaunch_caffeinate_exact_pids() {
  local pid
  for pid in $(pgrep -x caffeinate 2>/dev/null || true); do
    codelaunch_caffeinate_exact_command "$pid" && printf '%s\n' "$pid"
  done
  return 0
}

codelaunch_caffeinate_write_pid() {
  local pid=$1 file identity
  file=$(codelaunch_caffeinate_pid_file) || return 2
  [ ! -L "$file" ] || { echo "REFUSING: caffeinate PID path is a symlink: $file" >&2; return 1; }
  identity=$(codelaunch_caffeinate_start_identity "$pid") || return 1
  printf '%s\n%s\n' "$pid" "$identity" > "$file" || return 1
  chmod 600 "$file"
}
