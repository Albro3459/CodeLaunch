#!/usr/bin/env bash
# Mints a one-time pairing token for a custom-mode server and shows its URLs
#
#   ./t3-pair.sh            # 15m token
#   ./t3-pair.sh 5m         # any t3 --ttl value, like 5m, 1h or 30d
#   ./t3-pair.sh --detached # print the summary without the QR menu
#
# The first URL goes through the tunnel in custom/full and to this machine in
# custom/direct. T3_BIND=all adds VPN and Wi-Fi URLs
set -euo pipefail
cd "$(dirname "$0")"
. ./scripts/env.sh

ttl=15m
detached=0
for arg in "$@"; do
  case "$arg" in
    -d|--detached) detached=1 ;;
    -h|--help) echo "Usage: ./t3-pair.sh [-d|--detached] [TTL]"; exit 0 ;;
    -*) echo "unknown option: $arg" >&2; exit 2 ;;
    *) ttl=$arg ;;
  esac
done

if [ "$T3_MODE" != custom ]; then
  echo "T3 Connect handles sign-in in connect mode. Sign in at https://app.t3.codes or in the T3 Code iOS app"
  exit 1
fi
: "${T3_PORT:?set T3_PORT in .env}"

listeners=$(lsof -nP -iTCP:"$T3_PORT" -sTCP:LISTEN 2>/dev/null | tail -n +2 || true)
if [ -z "$listeners" ]; then
  echo "nothing listens on :$T3_PORT. Start T3 with ./t3-start.sh"
  exit 1
fi
# A server started with T3_BIND=all keeps its wide bind until it restarts
if [ "$T3_BIND" = loopback ] && grep -vqE '(127\.0\.0\.1|\[::1\]):' <<< "$listeners"; then
  echo "REFUSING: T3_BIND=loopback, but other devices can reach :$T3_PORT. Run ./t3-restart.sh"
  exit 1
fi

if [ "$T3_CUSTOM_ACCESS" = full ]; then
  : "${T3_HOSTNAME:?set T3_HOSTNAME in .env}"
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
  # macOS names VPN interfaces utun*
  for iface in $(ifconfig -l); do
    case "$iface" in utun*) ;; *) continue ;; esac
    for address in $(ifconfig "$iface" | awk '$1 == "inet" { print $2 }'); do
      labels+=(VPN)
      urls+=("http://$address:$T3_PORT/pair#token=$code")
    done
  done
  wifi=$(networksetup -listallhardwareports | awk '/^Hardware Port: Wi-Fi$/ { getline; print $2 }')
  if [ -n "$wifi" ] && address=$(ipconfig getifaddr "$wifi" 2>/dev/null); then
    labels+=(Wi-Fi)
    urls+=("http://$address:$T3_PORT/pair#token=$code")
  fi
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
  exit 0
fi
if ! command -v qrencode >/dev/null; then
  echo "Install qrencode for QR codes: brew install qrencode"
  exit 0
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
