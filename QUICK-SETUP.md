# Quick Setup

Day-to-day start and stop. Full docs: [SETUP.md](SETUP.md).

## One-time Mac prep

- Plug into power. Required.
- System Settings -> General -> Sharing -> **Remote Login** on.
- System Settings -> Battery -> Options -> **Wake for network access**: "Only on
  power adapter" is fine.
- Check it while plugged in: `pmset -g | grep womp` shows `1`.

Then you can lock the screen and close the lid. On battery it stops.

## Install

```bash
npm install -g @albro3459/codelaunch
codelaunch setup
```

Fill in `~/.codelaunch/.env`. [More](SETUP.md#install).

## Start

```bash
codelaunch start
```

Starts or reuses `caffeinate -dims`, then T3.

**`T3_MODE=connect` (default):** signs in and links this machine if needed, starts
the server, then tells you to sign in at https://app.t3.codes or in the T3 Code
iOS app. No pairing code, tunnel, or hostname is involved.

**`T3_MODE=custom`:** prints a pairing code and numbered URLs. Enter a number to
show that URL's QR code, or press Enter to leave. Pass a TTL like `5m` (default
15m), or `-d` to skip the QR menu. With `T3_CUSTOM_ACCESS=full` the URLs go through
Cloudflare Access at `T3_HOSTNAME`. With `T3_CUSTOM_ACCESS=direct` they point at
this machine, plus Wi-Fi and VPN addresses when `T3_BIND=all`.
**`T3_BIND=all` is not VPN-only: every device that can route to this machine,
including everything else on your Wi-Fi, can reach the port. The pairing code is the
only gate.** [More on modes](SETUP.md#modes).

## Stop and restart

```bash
codelaunch stop         # stop T3 and the tunnel, keep the Mac awake
codelaunch stop --all   # also stop caffeinate
codelaunch restart      # apply config changes or a new release
codelaunch pair -d 5m   # custom mode: new pairing code without the QR menu
```

**Run `stop` and `restart` outside T3**, like in Terminal or over SSH. From a T3
agent or T3's own terminal, restart stops T3 and never brings it back.

## Check on it

```bash
codelaunch status       # what runs, who started it, versions, access URLs
codelaunch logs -f      # follow the T3 server log
codelaunch logs tunnel  # the cloudflared log
```

## Push notifications

```bash
codelaunch publish
codelaunch publish --disable
```

**Connect mode:** turns on publishing right away, no restart needed. On the phone,
sign in to the same T3 Connect account and enable **Device Notifications** and
**Live Activity Updates** in **Settings → Notifications**.

**Custom mode:** optional. It sends thread and project titles to `relay.t3.codes`,
which forwards them to your phone. No code or diffs are sent.
`codelaunch publish` signs you in from any device with a browser and links this
machine for publishing only. Then set `T3_PUBLISH_ACTIVITY=1` and run
`codelaunch restart`. [More](SETUP.md#publishing-agent-activity).

## T3 CLI

```bash
codelaunch -- auth session list        # active device sessions
codelaunch -- auth pairing list        # outstanding pairing tokens
codelaunch -- auth pairing revoke <id>
```
