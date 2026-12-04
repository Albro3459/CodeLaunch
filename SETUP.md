# Setup

Setup and command reference for this project.

## Day-to-day

Use `./start.sh` to start T3 Code or CodeWarp and keep the Mac awake.
Use `./stop.sh` to stop the backend. See the [quick guide](QUICK-SETUP.md)
or [Start and stop](#start-and-stop). Always-on requires
power, `caffeinate -dims`, Remote Login, and Wake for network access. `start.sh`
starts `caffeinate` for you but cannot flip Wake for network access - enable it
once in System Settings and verify `pmset -g | grep womp` shows `1`. With those
set, locking the screen and closing the lid survive as long as the Mac stays on power.

## Upgrading from the legacy stack

If you used Claudex, CLIProxyAPI, or Codex Web GPT, run plain `./stop.sh` from the
previous revision (`b9015d3`) with your existing configuration before upgrading.
If you used the proxy, verify that its container was removed. If you used Codex
Web GPT, confirm its route is inactive in the launcher so Codex uses native
routing. If you've already upgraded, use the old setup for this one-time teardown.

If you installed the old T3 template, disable or remove the Claudex provider
in **Settings → Providers**.

An existing `T3_ENABLED=0` keeps `./start.sh` disabled. Remove the setting when
you want the wrapper to start T3 again. `./t3-start.sh` is an explicit start.

## Modes

Set the access mode in `.env`. T3 Connect is the default.

```dotenv
T3_MODE=connect
T3_CUSTOM_ACCESS=direct
```

| Configuration | Direct access | T3 Connect remote access | Cloudflare tunnel | Activity publishing |
| --- | --- | --- | --- | --- |
| `T3_MODE=connect` | managed by T3 | on | off | managed by T3 Connect |
| `custom` + `direct` | localhost, plus LAN/Wi-Fi and VPN with `T3_BIND=all` | off | off | optional |
| `custom` + `full` | localhost, plus LAN/Wi-Fi and VPN with `T3_BIND=all` | off | on | optional |

**connect.** T3 Connect owns remote access. `t3-start.sh` reads
`t3 connect status`, signs in and links this environment when either is missing,
replaces a link it can explicitly identify as publish-only with a full Connect
link, starts the server detached, and then reads this boot's link reconcile
result out of the log. You reach the machine by signing in at `app.t3.codes` or
in the T3 Code iOS app - there is no pairing code. None of the custom networking
configuration is read, validated, or exported in this mode: no hostname, port,
bind, tunnel name, Access email, or Cloudflare team, no `cloudflared`, and no
CodeLaunch pairing QR codes. `T3_PUBLISH_ACTIVITY` is ignored too. Mobile
notifications and Live Activities still require the separate activity publishing
flag, which can be enabled from the CLI without a restart. See
[Publishing agent activity](#publishing-agent-activity).

Sign-in and linking prompt for an out-of-band authorization code, so the first
run needs a TTY. Over SSH that is fine - the CLI prints a URL to open on any
device. Without a TTY, `t3-start.sh` prints the two commands to run by hand.

**custom/direct.** The server runs with no managed T3 link and no tunnel.
`T3_PORT` and `T3_BIND` still apply, and the pairing token points at this machine
rather than at a tunnel hostname. Cloudflare-only variables are ignored.

`T3_BIND=all` is **not** VPN-only exposure. It binds `0.0.0.0`, so anything that
can route to this machine can reach the port - on a home or office network that
means every other device on the same Wi-Fi. The pairing code is the only gate.
`t3-start.sh` warns about this on every start. With the default
`T3_BIND=loopback`, direct mode only serves this machine.

**custom/full.** The server also runs behind [Cloudflare Tunnel + Access](#cloudflare-tunnel--access).
Because the server is bound for direct access, it stays reachable over LAN/Wi-Fi
or a VPN whenever `T3_BIND=all` and those routes exist.

## T3 Code

Install the desktop app and confirm the CLI entrypoint:

```bash
brew install --cask t3-code             # stable; nightly channel: t3-code@nightly
npx --yes t3@$T3_CHANNEL --version      # channel must match the cask you installed
```

The app keeps the old `T3 Code (Alpha)` name internally as
`legacyUserDataDirName`, so it still shows up as a userdata directory under that
name. The cask has `auto_updates` on, so re-check the version and backend port
after each update.

**`T3_CHANNEL` must match the installed desktop app.** The CLI and desktop
app share the `~/.t3` store.
A mismatch can migrate the store to a schema the other side cannot read.

`t3-pair.sh` reads `T3_CHANNEL` from `.env` (`latest` | `nightly`, default
`latest`) and refuses to run on a mismatch. The upstream CLI follows this tag
when `T3_VERSION` is empty.

```
REFUSING: T3_CHANNEL=latest but the desktop app is 'nightly'.
  app:  /Applications/T3 Code (Nightly).app
  Fix: set T3_CHANNEL=nightly in .env, or install the latest cask.
```

The channel is read from the app's `CFBundleShortVersionString`
(`0.0.29-nightly.*` -> nightly), not its bundle name, so a renamed `.app` is
still classified correctly. Detection prefers the app currently listening on
`T3_PORT` - the backend the CLI will actually migrate against - and falls back
to scanning `/Applications` and `~/Applications` when nothing is up. With no
desktop app installed there is nothing to match, and `T3_CHANNEL` simply selects
the headless backend's channel. Escape hatch, which warns loudly:
`T3_CHANNEL_SKIP_CHECK=1`.

`t3-start.sh` checks the channel before launching the backend. In custom mode,
it delegates to `./t3-pair.sh --check-only`, which checks configuration without
starting the backend or minting a token.

`stop.sh` does not check the channel. Teardown has to work even when the config
is wrong, and since it never invokes the CLI there are no migrations to guard.
It reads the desktop app's bundle name back out of the running process and is
correct regardless of `T3_CHANNEL`.

The example config uses `latest`. Set `T3_CHANNEL=nightly` in `.env` if you're
running the nightly cask (`t3-code@nightly`). Leave `T3_VERSION` empty to follow
the channel or set an exact version to pin it.

### Native providers

The example settings enable native Codex and Claude Code using `codex` and `claude`
from your PATH. Configure them in T3 Desktop or install the templates below.

If Codex reports `already has an active writer`, another app-server using the same
Codex home still has that thread loaded. Close the thread in the other client and
retry after it releases the thread. If the other client keeps it loaded, quit that
client and retry.

### Install the templates instead of clicking through the GUI

The `.t3/` directory contains example provider settings and picker preferences.
Quit T3 before copying the files so the app has a chance to save its settings.

From the repo root:

```bash
mkdir -p ~/.t3/userdata
cp .t3/example.settings.json        ~/.t3/userdata/settings.json
cp .t3/example.client-settings.json ~/.t3/userdata/client-settings.json
```

**This overwrites the existing T3 settings**, including every other configured
provider and all favorites. Back both files up first if there is a T3 setup
worth keeping.

Confirm the backend port and that it is loopback-only:

```bash
lsof -nP -iTCP -sTCP:LISTEN | grep -i t3
```

Expect `127.0.0.1:3773`, matching the documented default, with Desktop
Network access off. Re-check after a cask auto-update. If this ever shows
`0.0.0.0`, stop and turn Network access back off before running the tunnel.

Headless fallback, if Desktop's managed backend does not work out:

```bash
npx --yes t3@$T3_CHANNEL serve --host 127.0.0.1
```

Run only one backend at a time. Pairing tokens and sessions are managed with
`t3 auth pairing` and `t3 auth session`. Treat a pairing URL as a password.

### CodeWarp

#### npm package

Set these values in `.env` to run CodeWarp from npm with its bundled frontend and
Warp PTY daemon.

```dotenv
T3_PACKAGE=@albro3459/codewarp
T3_CHANNEL=latest
T3_VERSION=0.1.11-warp.1
```

`T3_PACKAGE` defaults to `t3`. CodeWarp is based on stable T3 and
publishes only to `latest`. Use `T3_CHANNEL=latest` with the stable desktop
app, and leave `T3_VERSION` empty to follow new CodeWarp releases. CodeLaunch
refuses another `T3_CHANNEL` for an alternate npm package, unless a pinned
`T3_VERSION` and `T3_CHANNEL_SKIP_CHECK=1` say the mismatch is deliberate.
The release you pin must be compatible with the T3 state it opens.

## Cloudflare Tunnel + Access

Use this section with `T3_MODE=custom` and `T3_CUSTOM_ACCESS=full`.
[Pairing](#t3-pairing) and [LAN/VPN access](#direct-lanvpn-pairing) also apply to
custom/direct, where the pairing URL points at this machine.

The Access app + policy, tunnel, and proxied CNAME can all be created through the
Cloudflare REST API with a scoped token instead of `cloudflared tunnel login`.
That means **no `~/.cloudflared/cert.pem` needs to exist** - the account-wide,
~10-year "manage all tunnels" credential is never written. The tunnel is
locally-managed (`config_src: local`), so `cloudflared tunnel run` works from
`config.yml` and the `<UUID>.json` credentials file alone. Unauthenticated
requests get a 302 to the Access login with the app's `aud`. Real IDs and
secrets live only on the host and in Cloudflare, never in git.

The API path, for reference (token was a scoped, short-lived custom token with
`Access: Apps and Policies` edit, `Access: Organizations, IdPs, and Groups` edit,
`Cloudflare Tunnel` edit, and zone `DNS` edit):

```bash
. ./scripts/env.sh
codelaunch_load_env T3_HOSTNAME T3_PORT TUNNEL_NAME ACCESS_EMAIL CLOUDFLARE_TEAM
CF=$(tr -d '[:space:]' < ~/.ssh/CloudFlare_API_KEY/cloudflare-tunnel-api.key)
H="Authorization: Bearer $CF"

# account_id from the zone, plus an org + IdP sanity check
curl -s "https://api.cloudflare.com/client/v4/zones?name=$(echo $T3_HOSTNAME | cut -d. -f2-)" -H "$H"
curl -s "https://api.cloudflare.com/client/v4/accounts/$ACCT/access/organizations" -H "$H"

# Access first: reusable policy, then app (auto_redirect to the one IdP)
curl -s -X POST ".../accounts/$ACCT/access/policies" -H "$H" \
  --data '{"name":"...","decision":"allow","include":[{"email":{"email":"'$ACCESS_EMAIL'"}}],"session_duration":"1h"}'
curl -s -X POST ".../accounts/$ACCT/access/apps" -H "$H" \
  --data '{"name":"T3 Code","type":"self_hosted","domain":"'$T3_HOSTNAME'","session_duration":"1h","auto_redirect_to_identity":true,"allowed_idps":["<idp>"],"policies":[{"id":"<policy>","precedence":1}]}'

# Tunnel: generate secret, create local tunnel, hand-write credentials JSON
SECRET=$(openssl rand -base64 32)
curl -s -X POST ".../accounts/$ACCT/cfd_tunnel" -H "$H" \
  --data '{"name":"'$TUNNEL_NAME'","config_src":"local","tunnel_secret":"'$SECRET'"}'
#  -> ~/.cloudflared/<UUID>.json = {"AccountTag","TunnelSecret":SECRET,"TunnelID"}

# DNS last (equivalent to `route dns`, no cert.pem needed)
curl -s -X POST ".../zones/$ZONE/dns_records" -H "$H" \
  --data '{"type":"CNAME","name":"code","content":"<UUID>.cfargotunnel.com","proxied":true,"ttl":1}'
```

Real values live in `.env` (gitignored), not in this file:

```bash
umask 077
cp .env.example .env      # then fill in, and load for the commands below
chmod 600 .env
```

Order is load-bearing: **Access first, DNS and tunnel second.** Creating the DNS
route before the Access policy exists publishes an unauthenticated agent backend
for however long the gap lasts. New hostnames show up in Certificate
Transparency logs within minutes, so that window is real. Do not reorder for
convenience.

### Prerequisites

Everything below assumes these hold. Each one fails late and unhelpfully if it
does not.

**Domain is an active zone in Cloudflare.** The registrar's nameservers have to
be delegated to Cloudflare and the change has to have propagated. Check before
anything else:

```bash
dig +short NS <your-domain> @1.1.1.1
```

Query a public resolver explicitly - a local or ISP resolver can still be serving
a cached pre-delegation answer. Expect Cloudflare nameservers
(`*.ns.cloudflare.com`). If the registrar's own nameservers come back, delegation
has not landed yet and `cloudflared tunnel login` will likely not offer the zone
at all. Expect an absence from the zone list rather than an outright error.

**A Cloudflare Zero Trust organization exists.** One-time setup in the
dashboard, producing a team domain `<team>.cloudflareaccess.com`. The Access
application cannot be created without it. The free tier covers this
setup.

**`cloudflared` is on PATH.**

```bash
cloudflared --version
```

**`cloudflared tunnel login` is the auth boundary.** It opens a browser, asks
which zone to authorize, and writes `~/.cloudflared/cert.pem` - the certificate
every later `tunnel create`/`route dns` call uses. Pick the zone verified above.
Run it during [tunnel setup](#tunnel).

**Export the `.env` values into the current shell.** The commands below use
`$T3_HOSTNAME`, `$T3_PORT`, `$TUNNEL_NAME` and `$ACCESS_EMAIL` throughout, but
`cp .env.example .env` only creates the file - it exports nothing, so those
commands would run with empty strings substituted in. Load it explicitly, from
the repo root, in every shell you use for tunnel setup:

```bash
. ./scripts/env.sh
codelaunch_load_env T3_HOSTNAME T3_PORT TUNNEL_NAME ACCESS_EMAIL CLOUDFLARE_TEAM
```

**T3 must already be serving on `$T3_PORT`.** `cloudflared tunnel run` connects
to the edge whether or not anything is listening at the origin, so a missing
backend is not a tunnel failure. Access sits in front, so the failure only shows
up after authenticating: expect Cloudflare error 1033 when no tunnel is running
or the hostname is misrouted, and a 502 only once the tunnel is up but the origin
port is dead. Start Desktop (or the headless backend) first and confirm with
`lsof` as described in [T3 Code](#t3-code). The headless entrypoint is
`npx --yes t3@$T3_CHANNEL serve --host 127.0.0.1`. Test that command on its own before
relying on it.

### Access policy

In Cloudflare Zero Trust: configure an IdP with MFA, then create a self-hosted
Access application for `$T3_HOSTNAME` with exactly one policy:

```text
Action: Allow
Include: Emails -> $ACCESS_EMAIL
Session duration: 1 hour
Independent MFA: required, 1 hour
```

No `Include: Everyone`. No `Bypass` policy. No service tokens. Email OTP alone
allows any valid address - if used, still pin the policy to the exact email.
Test with the intended email and a different email before continuing.

**Turn on 2FA for the Cloudflare account.** With the built-in **Cloudflare**
identity provider as the org's only IdP, account 2FA is the MFA layer - there is
no separate "Independent MFA" toggle doing it for you. The AMR-based MFA policy
rule only supports Okta/Entra/OIDC/SAML, not the Cloudflare IdP, Google, or OTP,
and free-tier Independent MFA availability is unconfirmed. The app pins
`allowed_idps` to that one IdP with `auto_redirect_to_identity: true`, so there
is no IdP chooser to leak other login methods. From off-network/VPN, a
Google-account login is refused since the policy pins the exact email, and only
the pinned Cloudflare account with 2FA passes.

The Cloudflare-IdP consent screen ("... wants to connect to Cloudflare") took its
label from the IdP `name`, which was empty and showed as "Unknown app". Setting
the IdP `name` to `T3 Code` (`PUT .../access/identity_providers/<id>`, preserving
`type: cloudflare` and `config.restrict_to_account_members: true`) is the lever.
The Access app `name` and org name do not drive it. Undocumented, so re-verify
after Cloudflare changes.

### Tunnel

```bash
cloudflared tunnel login
cloudflared tunnel create "$TUNNEL_NAME"
cloudflared tunnel list                   # note the UUID
```

Write `~/.cloudflared/config.yml` (outside the repo, credentials JSON stays
local and is never committed):

```yaml
tunnel: <TUNNEL_UUID>
credentials-file: /Users/<username>/.cloudflared/<TUNNEL_UUID>.json

ingress:
  - hostname: code.example.com          # $T3_HOSTNAME
    service: http://127.0.0.1:3773      # $T3_PORT
  - service: http_status:404
```

The catch-all `http_status:404` is required - without it the tunnel refuses to
start, and it stops any other hostname from reaching the origin.

```bash
cloudflared tunnel ingress validate
cloudflared tunnel ingress rule "https://$T3_HOSTNAME"
cloudflared tunnel route dns "$TUNNEL_NAME" "$T3_HOSTNAME"
```

Confirm the CNAME is proxied and points at `<TUNNEL_UUID>.cfargotunnel.com`.

### Run and verify

Start the T3 backend before running the tunnel.

```bash
cloudflared tunnel run "$TUNNEL_NAME"
```

Do not run `brew services start cloudflared`. That starts it at login, which
conflicts with the on-demand orchestration this setup uses and would leave
ingress up whenever the Mac is awake.

Verify in this order, from a private window:

- `https://$T3_HOSTNAME` is blocked by Access until the exact email plus MFA.
- A different email is refused.
- After Access passes, a browser with no T3 device session still cannot use the
  backend. This is the layer that matters if Access is ever misconfigured.
- A live agent response streams end to end (WebSocket through the tunnel).
- `lsof -nP -iTCP -sTCP:LISTEN` shows T3 on loopback only. With the default
  `T3_BIND=loopback` a `0.0.0.0` listener means something is wrong; under
  `T3_BIND=all` the wildcard bind is expected and `t3-pair.sh` asserts it ([LAN/VPN pairing](#direct-lanvpn-pairing)).

Revoke the test session afterward with `t3 auth session`.

### T3 pairing

Passing Cloudflare Access is not enough: T3 requires its own one-time pairing
credential before a browser can drive the backend, so a remote browser lands on
"Pair with this environment". This is a second, independent layer - even a
misconfigured Access policy leaves the backend unusable without a T3 session.
Leave Desktop's **Network access** on "Limited to this machine." The tunnel never
needs it (it connects over loopback), and CodeLaunch cannot guard that toggle -
it belongs to the app, not to the backend the scripts manage. When you do want
LAN or VPN reach, use [`T3_BIND=all`](#direct-lanvpn-pairing): it applies to the headless
backend, and `t3-pair.sh` verifies the resulting bind on every run.

The desktop `.app` is only a GUI - the backend is the same `t3` server it spawns,
runnable headless with `t3 serve`. Pairing tokens are issued by the CLI against
the shared `~/.t3` auth store (default `T3CODE_HOME`), so they validate whichever
single backend is listening. `./t3-pair.sh` reuses or starts that backend, verifies
its bind matches `T3_BIND`, and presents the code, expiration, and numbered URLs.
The first URL is **Tunnel**. With `T3_BIND=all`, active VPN and Wi-Fi interfaces
add direct URLs; inactive interfaces are omitted. `jq` is required for the
structured output; install it with `brew install jq`. `qrencode` is optional
(`brew install qrencode`). Newly started headless backends write to the private
`$HOME/.codelaunch/run/t3-serve.log` file; an already-running process keeps its
current log until it is restarted.

```bash
./t3-pair.sh            # 15m token; interactive pairing helper
./t3-pair.sh 5m         # custom TTL
./t3-pair.sh --detached # print code and all URLs, then exit
./t3-pair.sh -d 5m      # TTL and detached mode may appear in either order
```

In normal mode the helper stays open. Press `c`, enter a URL number, and it
prints the code and renders that URL's QR; no QR is rendered before `c`. Press
`q` to exit only the helper; services remain running. Invalid input redraws the
menu without minting another token. `-d`/`--detached` prints the code and all
URLs without rendering a QR or reading input. Non-TTY execution automatically
uses detached behavior. The one-time code and URLs are passwords.

The helper and QR use the full explicit `http://<address>:<port>/pair#token=...`
URL. For manual **Add Environment**, enter only the origin shown at the front of
that URL, such as `http://10.0.0.7:3773`, plus the printed code. Direct
connections bypass Cloudflare Access, so use them only on a trusted network.
`t3 auth pairing list|revoke` and `t3 auth session list|revoke` manage outstanding
tokens and sessions. The headless-start path has not been tested while the
desktop app owns the port, so test it with the app closed.

### Direct LAN/VPN pairing

Custom mode only, in both access modes. The mobile app cannot complete
Cloudflare Access, so under custom/full it must connect directly over a trusted
LAN or VPN; under custom/direct that is the only way in. (In connect mode the app
signs in to your T3 account instead and none of this applies.) In `.env`:

```bash
T3_BIND=all
T3_CHANNEL=latest
```

`T3_BIND=all` starts the backend on `0.0.0.0`. The Cloudflare tunnel still uses
loopback. The pairing helper adds direct URLs only for active VPN (`utun*`) and
Wi-Fi interfaces; Ethernet, inactive interfaces, and link-local addresses are
not presented - but the bind itself is wider than what is printed.

In the app, choose **Add Environment** and enter only the origin at the front
of the printed full pair URL, with its explicit `http://` scheme; for example,
enter `http://10.0.0.7:3773` plus the printed code, not `/pair#token=...`. Do not
omit the scheme: a bare host may be rewritten to `https://`.

Direct connections bypass Cloudflare Access. This is **not** VPN-only exposure:
`0.0.0.0` is reachable from anything that can route to this machine, which on a
home or office network means every other device on the same Wi-Fi, whether or
not its address was printed. The pairing code is the only gate, so enable this
only on a network you trust. `t3-start.sh` warns about it on every start, and
`t3-pair.sh` verifies the live bind matches `T3_BIND` and asks you to restart a
backend started with the other mode.

### Publishing agent activity

**Enable notifications on an existing Connect link.** A working T3 Connect
connection does not guarantee activity publishing is enabled. If mobile
notifications and Live Activities are missing, run this on the Mac:

```bash
. ./scripts/env.sh
codelaunch_load_env T3_CHANNEL T3_CHANNEL_SKIP_CHECK T3_PACKAGE T3_VERSION &&
  codelaunch_t3_cli_init "${T3_PACKAGE:-t3}@${T3_VERSION:-${T3_CHANNEL:-latest}}" &&
  codelaunch_t3_cli connect publish &&
  codelaunch_t3_cli connect status
```

The helper uses the CLI configured in `.env`. On an already linked machine,
the server reads the flag on each publish, so this takes effect immediately
and persists across restarts. There is no need to stop the CLI server, open the
desktop app, or get a localhost pairing token. This resolved missing
notifications with server 0.1.2 and mobile app 2.1.0.

Sign in to the same T3 Connect account on the phone. Enable **Device
Notifications** and **Live Activity Updates** in **Settings -> Notifications**,
and allow notifications in the phone's system settings. Check ordinary alerts
with the app in the background, since they stay quiet while it is open.

`T3_MODE=connect` ignores `T3_PUBLISH_ACTIVITY`. CodeLaunch's startup checks
verify the Connect link, but do not verify that activity publishing is enabled.
`t3-publish.sh` setup and `--check-only` assume the full Connect link handles
publishing; use `connect publish` to enable the flag directly. To disable it
without signing out, use `connect publish --disable` with the same CLI version.

After enabling, check `~/.codelaunch/run/t3-serve.log` for `agent activity publish
completed`, `ok: true`, and the delivery counts. A queued delivery means the relay
accepted it for delivery; confirm receipt on the phone too.

**Set up publishing in custom mode.** This is optional, off by default, and
independent of your tunnel. T3 Connect can send push notifications and Live
Activities without a managed tunnel - the mode the app describes as "Works
without a T3 Connect tunnel." This applies to custom/direct and custom/full alike.

**Understand the trade first.** Push does not travel over your tunnel. This machine
POSTs to `relay.t3.codes`, which fans out to APNs. On every meaningful thread event it
sends the project title, thread title, phase, a short headline, up to 160 characters of
detail, the model name, and environment/thread IDs, tied to your T3 cloud account. Link
provisioning also registers this machine's local endpoint (`0.0.0.0:$T3_PORT`) with the
relay as `providerKind: "manual"`. No code or diffs are sent. It is metadata, it is
continuous, and it is the one part of this stack that leaves infrastructure you control.

```bash
./t3-publish.sh
```

It prints the same summary, asks for confirmation, then runs `connect login --headless`
and `connect link --publish-only --headless`. Headless is deliberate: it prints a URL to
open on any device and reads back a code, so this works over SSH with no browser on the
Mac. `--publish-only` skips the managed-tunnel path entirely - the `cloudflared`
install/confirm block is gated behind it - so it will not touch or compete with your
`$TUNNEL_NAME` tunnel.

Then set `T3_PUBLISH_ACTIVITY=1` in `.env` and restart T3. The link is only
provisioned when the backend starts, and a live backend is reused, so enabling
this against a running stack does nothing until `./t3-stop.sh && ./t3-start.sh`.

Fan-out is account-scoped, not pairing-scoped: the relay resolves the environment to the
cloud accounts linked to it and pushes to those accounts' registered devices. The phone
does not re-pair - it needs to be signed into the same T3 account, which registers its
APNs token automatically. Notification deep links are relative (`/threads/<env>/<thread>`),
so no tunnel hostname is embedded and taps resolve against the environment the app
already knows.

Setup state is not `.env` config. It is a set of mode-0600 files under
`~/.t3/userdata/secrets` (`cloud-publish-agent-activity.bin`, `cloud-cli-oauth-token.bin`,
`cloud-relay-*.bin`, `cloud-linked-user-id.bin`, `cloud-cli-desired-link.bin`). They
survive `stop.sh`, `stop.sh --all`, and reboots, so there is nothing to re-run per boot.
Only `./t3-publish.sh --disable` (stops publishing, keeps the sign-in), `connect unlink`,
or `connect logout` undo it.

**Why `t3-start.sh` checks this twice.** `connect status` only reads those local files - it
never contacts the relay - so `Authorization: stored credential` means a token file
exists, not that it still refreshes. Meanwhile the backend re-mints the environment
credential from the relay on *every* start. If that fails - revoked grant, logout from
another machine, relay unreachable - the previously persisted secrets stay on disk and
`connect status` keeps reporting `provisioned` while nothing is being delivered. So
`--check-only` catches "never set up" or "flag drifted," and `--verify-only` reads
`t3-serve.log` for the one line that proves the credential worked on this boot. The
reconcile is forked behind a retry, so it lands seconds after the server reports ready;
`--verify-only` waits up to 45s (`T3_PUBLISH_VERIFY_TIMEOUT` to change it) and treats a
timeout as unknown rather than broken. It is skipped when the desktop app owns the port,
since `t3-serve.log` then describes a process that is no longer listening. Connect
mode does the same read inline, since it depends on the same reconcile.

## Start and stop

`start.sh` starts or reuses `caffeinate -dims`, then calls `t3-start.sh`.
It warns when the Mac is on battery. If an exact `caffeinate -dims` process is
already running, it reuses it and keeps the existing ownership. Otherwise it
starts a process and records its identity for `stop.sh --all`.

`./start.sh [--detached] [TTL]` passes optional pairing arguments to `t3-start.sh`.
In custom mode, detached or non-interactive runs print the pairing summary and exit.
Interactive runs also show a menu. The T3 scripts can run on their own.

### t3-start.sh

Requires `npx` and `jq`. It reads only the mode-selection variables first, so
connect mode never loads or exports the custom networking configuration. An
already-running CodeLaunch-owned server is reused as-is; its log still holds this
boot's reconcile result and must not be truncated by a second start. A server
started in a different mode is refused rather than adopted, and a headless server
CodeLaunch did not start is reused rather than duplicated.

In **connect** mode: the `T3_CHANNEL` guard, then the T3 Connect reconciliation
described in [Modes](#modes), then the detached server, then the link-health
read, then the sign-in summary. The link mode is not exposed by
`connect status`, so the publish-only check reads the one secret that records it
(`~/.t3/userdata/secrets/cloud-cli-desired-link.bin`). A missing or unreadable
file is never treated as publish-only - a failed read can never cause an unlink.

In **custom** modes: `./t3-pair.sh --check-only` for the channel guard,
`./t3-publish.sh --check-only` for declared-vs-persisted publishing intent, the
detached backend on `$BIND_HOST:$T3_PORT`, `./t3-pair.sh --ensure-only` to verify
the live bind matches `T3_BIND`, the `$TUNNEL_NAME` tunnel in `full`,
`./t3-publish.sh --verify-only`, and finally the one-time pairing token. The
publish check only warns, since a notification setting should not block the stack.
The tunnel is reused if it is already up, else launched to
`$HOME/.codelaunch/run/cloudflared-t3.log` and polled for `Registered tunnel
connection` (up to 30s, printing `tail -20` on timeout).

**Detachment.** The server is started under `nohup` with stdin, stdout, and
stderr detached from the invoking terminal, so it survives the SSH session
closing. The T3 CLI's only background lifecycle is `t3 service install`, which
registers a launchd agent that also starts at login - more persistent state than
a start/stop pair should own - so CodeLaunch supervises the process itself.
Since 0.1.0, `npx t3` runs a node launcher that starts the native `t3` binary and
does not forward signals to it, so the real server sits a few processes below
`npx`. Startup is not called successful until that server exists and the log has
printed `T3 Code server is ready.`; a start that never gets there is torn down and
reported with the tail of its log. Logs go to
`$HOME/.codelaunch/run/t3-serve.log`, mode 0600.

**Ownership.** `$HOME/.codelaunch/run/t3-serve.pid` records the server PID (the
deepest `t3 serve` process), its start time, its exact command line, and the mode
it was started in.
`t3-tunnel` records the tunnel name in `custom`/`full`. A record that is provably
dead or recycled is dropped so it cannot wedge a later start; a malformed one
stops both scripts rather than being guessed at.

### t3-stop.sh

Server and tunnel shutdown uses the ownership records, so a stack started in
one mode still tears down after the configuration changes.
It SIGTERMs the recorded server and every process under it (collected before
signalling, since each one is reparented once its parent exits), escalates to
SIGKILL after 20s, then clears the record. The
recorded tunnel gets the same 35s grace and second signal as before.

A headless server whose stdout is still `$HOME/.codelaunch/run/t3-serve.log`
was started by an earlier CodeLaunch run that lost its record, like the native
server older stops left behind after the 0.1.0 update. It gets stopped the same
way. A T3 Desktop app, and any headless server CodeLaunch did not start, are
reported and left running. T3 account authentication and the T3 Connect link are never
touched: stopping the server is not a reason to unlink the environment.

It also stops the Warp PTY daemons those servers started and their shells.
To clean up an orphaned daemon, it checks that the daemon belongs to your
user and is listed in the panelwarp state under `T3CODE_HOME` (default
`~/.t3`). Packaged daemons must also run from that home's runtime. A leading
`~` expands to your home directory. If a T3 server is still running, CodeLaunch
warns and skips orphan cleanup because that server may still use the daemon.

### stop.sh

`./stop.sh` calls `./t3-stop.sh` and keeps the Mac awake for a later remote start.
`./stop.sh --all` also releases the sleep assertion held by CodeLaunch's own
`caffeinate` process. It checks the recorded PID, start time, and exact command
before signaling. A pre-existing `caffeinate` stays running. `./stop.sh t3` is a
shortcut for `./t3-stop.sh`.

### t3-restart.sh

Run `./t3-restart.sh` after a package update or after refreshing Claude Code or
Codex CLI authentication. After a successful stop, it starts T3 with the configured
npm package and version. Without a version pin, the package follows the configured
channel. Pairing options go to `t3-start.sh`, so `./t3-restart.sh -d 5m` issues a
five-minute token in custom mode and prints the summary.
