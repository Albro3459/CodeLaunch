#!/usr/bin/env bash
# Turns T3 Connect push notifications and Live Activities on or off for this machine
#
#   ./t3-publish.sh              # turn publishing on
#   ./t3-publish.sh --disable    # turn it off and keep the sign-in
#   ./t3-publish.sh --check-only # custom mode: warn when T3_PUBLISH_ACTIVITY doesn't match this machine
#
# Connect mode only needs the publishing flag. Custom mode signs in and links
# this machine for publishing only, which doesn't touch your tunnel
set -euo pipefail
cd "$(dirname "$0")"
. ./scripts/env.sh

case "${1:-}" in
  ''|--disable|--check-only) ;;
  -h|--help) echo "Usage: ./t3-publish.sh [--disable|--check-only]"; exit 0 ;;
  *) echo "Usage: ./t3-publish.sh [--disable|--check-only]" >&2; exit 2 ;;
esac

if [ "${1:-}" = --check-only ]; then
  [ "$T3_MODE" = custom ] || exit 0
  status=$(t3_cli connect status --json)
  if [ "$T3_PUBLISH_ACTIVITY" = 1 ]; then
    jq -e '.publishAgentActivity and .authenticated and .desired and (.revoked | not) and .linkMode == "publish_only"' \
      <<< "$status" >/dev/null ||
      echo "WARNING: T3_PUBLISH_ACTIVITY=1, but this machine isn't set up to publish. Run ./t3-publish.sh"
  elif [ "$(jq -r .publishAgentActivity <<< "$status")" = true ]; then
    echo "WARNING: T3_PUBLISH_ACTIVITY=0, but this machine sends thread and project titles to relay.t3.codes"
    echo "  Turn it off with ./t3-publish.sh --disable, or set T3_PUBLISH_ACTIVITY=1 in .env"
  fi
  exit 0
fi

codelaunch_channel_guard

if [ "${1:-}" = --disable ]; then
  t3_cli connect publish --disable
  echo "Publishing is off. The sign-in and link stay in place"
  if [ "$T3_MODE" = custom ] && [ "$T3_PUBLISH_ACTIVITY" = 1 ]; then
    echo "Set T3_PUBLISH_ACTIVITY=0 in .env so t3-start.sh stops expecting it"
  fi
  exit 0
fi

if [ "$T3_MODE" = connect ]; then
  t3_cli connect publish
  echo "Publishing is on and takes effect right away"
  exit 0
fi

status=$(t3_cli connect status --json)
if jq -e '.desired and .linkMode == "managed"' <<< "$status" >/dev/null; then
  echo "This machine has a full T3 Connect link, which already publishes"
  echo "  Unlink it with ./t3.sh connect unlink before setting up publish-only"
  exit 1
fi

cat <<'EOF'
Publishing sends thread and project titles, phase, a short headline, the model
name, and environment and thread IDs to relay.t3.codes on every thread event,
tied to your T3 account. The relay forwards them to your phone. No code or diffs
are sent, and it doesn't use your tunnel.

EOF
read -rp 'Continue? [y/N] ' answer || answer=''
case "$answer" in
  y|Y|yes) ;;
  *) echo "aborted"; exit 1 ;;
esac

echo "signing in. Open the URL on any device ..."
t3_cli connect login --headless
echo "linking this machine for publishing only ..."
t3_cli connect link --publish-only --headless
echo
echo "Set T3_PUBLISH_ACTIVITY=1 in .env, then run ./t3-restart.sh so the server provisions the link"
