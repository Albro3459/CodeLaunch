# shellcheck shell=bash
# Mints a one-time pairing token for a custom mode server and shows its URLs.
# The first URL goes through the tunnel in custom/full and to this machine in
# custom/direct. T3_BIND=all adds VPN and Wi-Fi URLs

cmd_mcp_pair() (
  set +x
  local +x code
  if ! code=$(t3_cli auth pairing create --ttl 2m --label 'codelaunch mcp' \
    --scope orchestration:read --json 2>/dev/null |
    jq -ers 'select(length == 1) | .[0].credential | strings | select(test("\\A[!-~]+\\z"))' 2>/dev/null); then
    echo 'could not create a pairing code for MCP' >&2
    return 1
  fi
  printf '%s\n' "$code"
)

# Sets pairing options for pair or for start and restart
pair_args() {
  local command=$1 arg
  shift
  ttl=15m
  detached=0
  for arg in "$@"; do
    case "$command:$arg" in
      start:-y|start:--yes) yes=1 ;;
      start:-yd|start:-dy) yes=1; detached=1 ;;
      *:-d|*:--detached) detached=1 ;;
      *:-h|*:--help) server_usage; exit 0 ;;
      *:-*) echo "unknown option: $arg" >&2; exit 2 ;;
      *) ttl=$arg ;;
    esac
  done
}

# Prints "<label> <address>" for each VPN and Wi-Fi address
lan_addresses() {
  local iface address wifi
  # macOS names VPN interfaces utun*
  for iface in $(ifconfig -l); do
    case "$iface" in utun*) ;; *) continue ;; esac
    for address in $(ifconfig "$iface" | awk '$1 == "inet" { print $2 }'); do
      echo "VPN $address"
    done
  done
  wifi=$(networksetup -listallhardwareports | awk '/^Hardware Port: Wi-Fi$/ { getline; print $2 }')
  if [ -n "$wifi" ] && address=$(ipconfig getifaddr "$wifi" 2>/dev/null); then
    echo "Wi-Fi $address"
  fi
}

check_custom_listener() {
  local listeners
  : "${T3_PORT:?set T3_PORT in $CODELAUNCH_ENV}"
  listeners=$(lsof -nP -iTCP:"$T3_PORT" -sTCP:LISTEN 2>/dev/null | tail -n +2 || true)
  if [ -z "$listeners" ]; then
    echo "nothing listens on :$T3_PORT. Start T3 with codelaunch server start"
    exit 1
  fi
  # A server started with T3_BIND=all keeps its wide bind until it restarts
  if [ "$T3_BIND" = loopback ] && grep -vqE '(127\.0\.0\.1|\[::1\]):' <<< "$listeners"; then
    echo "REFUSING: T3_BIND=loopback, but other devices can reach :$T3_PORT. Run codelaunch server restart"
    exit 1
  fi
}

cmd_pair() {
  local ttl detached
  pair_args pair "$@"
  if [ "$T3_MODE" != custom ]; then
    echo "T3 Connect handles sign-in in connect mode. Sign in at https://app.t3.codes or in the T3 Code iOS app"
    exit 1
  fi
  show_pairing
}

show_pairing() {
  local labels urls base_url token_label json code expires label address i n
  check_custom_listener
  if [ "$T3_CUSTOM_ACCESS" = full ]; then
    : "${T3_HOSTNAME:?set T3_HOSTNAME in $CODELAUNCH_ENV}"
    labels=(Tunnel)
    base_url="https://$T3_HOSTNAME"
    token_label=cloudflare-browser
  else
    labels=(Local)
    base_url="http://127.0.0.1:$T3_PORT"
    token_label=direct-browser
  fi

  echo "minting pairing token (ttl $ttl) ..."
  json=$(t3_cli auth pairing create --ttl "$ttl" --label "$token_label" --base-url "$base_url" --json)
  code=$(jq -r .credential <<< "$json")
  expires=$(jq -r .expiresAt <<< "$json")
  urls=("$(jq -r .pairUrl <<< "$json")")

  if [ "$T3_BIND" = all ]; then
    while read -r label address; do
      labels+=("$label")
      urls+=("http://$address:$T3_PORT/pair#token=$code")
    done < <(lan_addresses)
  fi

  printf '\n============================================================\n'
  printf 'T3 PAIRING\n'
  printf '============================================================\n'
  printf 'CODE:     %s\n' "$code"
  printf 'EXPIRES:  %s\n\n' "$expires"
  for i in "${!urls[@]}"; do
    printf '  %d. %-7s %s\n' "$((i + 1))" "${labels[$i]}" "${urls[$i]}"
  done
  printf '\nThe code and URLs work once. Treat them like a password\n'

  if [ "$detached" = 1 ] || [ ! -t 0 ] || [ ! -t 1 ]; then
    return 0
  fi
  if ! command -v qrencode >/dev/null; then
    echo "Install qrencode for QR codes: brew install qrencode"
    return 0
  fi
  if [ "${#urls[@]}" -eq 1 ]; then
    qrencode -t ANSIUTF8 "${urls[0]}"
    return
  fi
  while read -rp $'\nQR code for URL number (Enter to quit): ' n && [ -n "$n" ]; do
    case "$n" in *[!0-9]*) n=0 ;; esac
    i=$((10#$n - 1))
    if [ "$i" -ge 0 ] && [ "$i" -lt "${#urls[@]}" ]; then
      qrencode -t ANSIUTF8 "${urls[$i]}"
    else
      echo "Pick a number from the list"
    fi
  done
}
