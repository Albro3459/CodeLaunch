#!/usr/bin/env bash
# Stops the T3 server and tunnel that t3-start.sh started, plus everything the
# server spawned, like CodeWarp's terminal daemon and its shells. T3 sign-in and
# the T3 Connect link stay in place
set -euo pipefail
cd "$(dirname "$0")"
. ./scripts/env.sh

if codelaunch_stop t3-serve serve; then
  echo "T3 server stopped"
else
  echo "no T3 server started by CodeLaunch is running"
fi

if codelaunch_stop cloudflared 'cloudflared tunnel run'; then
  echo "tunnel stopped"
fi
