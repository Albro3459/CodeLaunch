# Quick Setup

Day-to-day start and stop. Full docs: [SETUP.md](SETUP.md).

## One-time Mac prep

- Plug into power. Required.
- System Settings -> General -> Sharing -> **Remote Login** on.
- System Settings -> Battery -> Options -> **Wake for network access**: "Only on
  power adapter" is fine.
- Check it while plugged in: `pmset -g | grep womp` shows `1`.

Then you can lock the screen and close the lid. On battery it stops.

## Start

```bash
./start.sh
```

`start.sh` starts or reuses `caffeinate -dims`, then calls `./t3-start.sh`.
A TTL like `5m` (default 15m) and `-d`/`--detached` are passed through.
Pairing options apply in custom mode.

**`T3_MODE=connect` (default):** checks `t3 connect status`, signs in and links this
environment if needed, starts the server, then tells you to sign in from any device.
No pairing code, tunnel, or hostname is involved:

```
https://app.t3.codes
the T3 Code app on iOS
```

**`T3_MODE=custom`:** prints a pairing code and a numbered list of URLs instead. Enter
a number to show that URL's QR code, or press Enter to leave the helper without
stopping anything. With `T3_CUSTOM_ACCESS=full` the URLs go through Cloudflare Access at
`T3_HOSTNAME`. With `T3_CUSTOM_ACCESS=direct` they point at this machine
(`http://127.0.0.1:$T3_PORT`), plus Wi-Fi and VPN addresses when `T3_BIND=all`.
**`T3_BIND=all` is not VPN-only: every device that can route to this machine,
including everything else on your Wi-Fi, can reach the port. The pairing code is the
only gate.** [More on modes](SETUP.md#modes),
[more on direct LAN/VPN pairing](SETUP.md#direct-lanvpn-pairing).

## Stop and restart

```bash
./stop.sh
./stop.sh --all
./t3-restart.sh
```

`./stop.sh` calls `./t3-stop.sh` to stop the server, its Warp shells, and its
tunnel. Use `--all` to also stop the `caffeinate` process `start.sh` started.

Use `./t3-restart.sh` after changing `.env`, to pick up a new release, or to reload
CLI authentication. It runs `./t3-stop.sh` followed by `./t3-start.sh` with the
same options, such as `-d 5m` for a five-minute pairing token without the menu.

## Push notifications

```bash
./t3-publish.sh
```

**Connect mode:** remote access can work while mobile notifications and Live
Activities are off. `./t3-publish.sh` turns on the publishing flag. It takes effect
right away and survives restarts. `T3_PUBLISH_ACTIVITY` is ignored in this mode.

On the phone, sign in to the same T3 Connect account and enable **Device
Notifications** and **Live Activity Updates** in **Settings → Notifications**.
Background the app to check ordinary alerts, which stay quiet while it is open.

**Custom mode:** publishing is optional and off by default. It sends thread and
project titles to `relay.t3.codes`, which forwards them to your phone. No code or
diffs are sent, and it does not use your tunnel.
[More](SETUP.md#publishing-agent-activity).
`./t3-publish.sh` signs you in from any device with a browser, then links this
machine for publishing only. Set `T3_PUBLISH_ACTIVITY=1` in `.env` and run
`./t3-restart.sh`.

`./t3-publish.sh --disable` turns publishing off in either mode and keeps the sign-in.

Setup survives `stop.sh` and reboots. On each start, `t3-start.sh` checks the server
log to see whether T3 Connect accepted this machine's credential, since
`t3 connect status` only reads local files and keeps reporting success after the
credential stops working.

## Useful

```bash
./t3-start.sh                    # start or reuse T3 alone, any mode
./t3-stop.sh                     # stop only the T3 server, its Warp shells, and the tunnel
./t3.sh auth session list        # active device sessions
./t3.sh auth pairing list        # outstanding pairing tokens
./t3.sh auth pairing revoke <id>
```

Logs saved in `$HOME/.codelaunch/run/`.
