# Quick Setup

Server setup on macOS and MCP client setup on macOS or Linux. See the [full guide](SETUP.md).

## One-time Mac prep

- Plug into power. Required.
- System Settings -> General -> Sharing -> **Remote Login** on.
- System Settings -> Battery -> Options -> **Wake for network access**: "Only on
  power adapter" is fine.
- Check it while plugged in: `pmset -g | grep womp` shows `1`.

Then you can lock the screen and close the lid. On battery it stops.

## Install

Install Node 22 or newer and `jq` on the Mac.

```bash
npm install -g @albro3459/codelaunch
codelaunch server setup
```

Fill in `~/.codelaunch/.env`. [More](SETUP.md#install).

## Start

```bash
codelaunch server start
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
codelaunch server stop         # stop T3 and the tunnel, keep the Mac awake
codelaunch server stop --all   # also stop caffeinate
codelaunch server restart      # apply config changes or a new release
codelaunch server pair -d 5m   # custom mode: new pairing code without the QR menu
```

**Run `stop` and `restart` outside T3**, like in Terminal or over SSH. From a T3
agent or T3's own terminal, restart stops T3 and never brings it back.

## Check on it

```bash
codelaunch server status       # what runs, who started it, versions, access URLs
codelaunch server logs -f      # follow the T3 server log
codelaunch server logs tunnel  # the cloudflared log
```

## Push notifications

```bash
codelaunch server publish
codelaunch server publish --disable
```

**Connect mode:** turns on publishing right away, no restart needed. On the phone,
sign in to the same T3 Connect account and enable **Device Notifications** and
**Live Activity Updates** in **Settings → Notifications**.

**Custom mode:** optional. It sends thread and project titles to `relay.t3.codes`,
which forwards them to your phone. No code or diffs are sent.
`codelaunch server publish` signs you in from any device with a browser and links this
machine for publishing only. Then set `T3_PUBLISH_ACTIVITY=1` and run
`codelaunch server restart`. [More](SETUP.md#publishing-agent-activity).

## T3 CLI

```bash
codelaunch server -- auth session list        # active device sessions
codelaunch server -- auth pairing list        # outstanding pairing tokens
codelaunch server -- auth pairing revoke <id>
```

## MCP client

On the client, install `@albro3459/codelaunch` with the same npm command above.
See [Linux dependencies](SETUP.md#linux-client) if the client runs on Ubuntu.

1. On the server Mac, run `codelaunch server mcp pair` for a one-use, two-minute
   read-only code.
2. On the client, run `codelaunch mcp token --url URL` and enter the code at the
   hidden prompt. See [MCP tokens](SETUP.md#mcp-tokens) for Cloudflare Access
   credentials and `--direct` connections.
3. On the client, run `codelaunch mcp skill install --agents` for Claude Code
   and Codex, or use `--claude` or `--codex` for one of them. Open a fresh agent
   session. Add `--manual-only` if you want to invoke the skill yourself.
