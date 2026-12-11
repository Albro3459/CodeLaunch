# Setup

Setup and command reference for this project.

## Day-to-day

Use `codelaunch server start` to start T3 Code or CodeWarp and keep the Mac awake.
Use `codelaunch server stop` to stop the backend. See the [quick guide](QUICK-SETUP.md)
or [Commands](#commands). Always-on requires power, `caffeinate -dims`, Remote
Login, and Wake for network access. `codelaunch server start` starts `caffeinate` for you
but cannot flip Wake for network access - enable it once in System Settings and
verify `pmset -g | grep womp` shows `1`. With those set, locking the screen and
closing the lid survive as long as the Mac stays on power.

## Install

On the server Mac, install Node 22 or newer with npm and `jq` (`brew install jq`).

```bash
npm install -g @albro3459/codelaunch
codelaunch server setup
```

`codelaunch server setup` creates the config at `~/.codelaunch/.env` from
`.env.example` and never overwrites an existing one. Coming from the old scripts,
move the repo config instead of running setup: `mv .env ~/.codelaunch/.env`.

Update with `npm install -g @albro3459/codelaunch@latest`. The global install
belongs to the current Node version, so install again after switching the default
Node version. `codelaunch version` shows the installed version.

### Linux client

The same package provides the MCP client on Linux. Install Bash, `curl`, `jq`,
`openssl`, and Node 22 or newer. Ubuntu 24.04 provides Node 18 in its default
package repository. Use a newer Node from NodeSource or nvm.

```sh
npm install -g @albro3459/codelaunch
codelaunch mcp --help
```

With a system Node, use a user-owned npm prefix or install with `sudo`. For a
user prefix, run `npm install -g --prefix "$HOME/.local" @albro3459/codelaunch`
and add `$HOME/.local/bin` to `PATH`. MCP ignores proxy settings and needs a
direct network connection to the selected origin, including for Cloudflare
HTTPS. Server commands require macOS. See [MCP tokens](#mcp-tokens) to pair.

The Linux verification target is Ubuntu 24.04 arm64. Ubuntu 26.04 and amd64
remain untested.

## Modes

Set the access mode in `~/.codelaunch/.env`. T3 Connect is the default.

```dotenv
T3_MODE=connect
T3_CUSTOM_ACCESS=direct
```

| Configuration | Direct access | T3 Connect remote access | Cloudflare tunnel | Activity publishing |
| --- | --- | --- | --- | --- |
| `T3_MODE=connect` | managed by T3 | on | off | managed by T3 Connect |
| `custom` + `direct` | localhost, plus LAN/Wi-Fi and VPN with `T3_BIND=all` | off | off | optional |
| `custom` + `full` | localhost, plus LAN/Wi-Fi and VPN with `T3_BIND=all` | off | on | optional |

**connect.** T3 Connect owns remote access. `codelaunch server start` reads
`t3 connect status`, signs in and links this environment when either is missing,
replaces a publish-only link with a full Connect link, starts the server, and then
reads this boot's link result out of the log. You reach the machine by signing in
at `app.t3.codes` or in the T3 Code iOS app. There is no pairing code, and the
custom-mode settings are ignored. Mobile notifications and Live Activities still
need the publishing flag. See [Publishing agent activity](#publishing-agent-activity).

Sign-in and linking prompt for an out-of-band authorization code, so the first
run needs a terminal. Over SSH, the CLI prints a URL to open on any device.

**custom/direct.** The server runs with no managed T3 link and no tunnel.
`T3_PORT` and `T3_BIND` apply, and the pairing token points at this machine
rather than at a tunnel hostname. Cloudflare-only variables are ignored.

`T3_BIND=all` is **not** VPN-only exposure. It binds `0.0.0.0`, so anything that
can route to this machine can reach the port. On a home or office network, that
means every other device on the same Wi-Fi. The pairing code is the only gate.
`codelaunch server start` warns about this on every start. With the default
`T3_BIND=loopback`, direct mode only serves this machine.

**custom/full.** The server also runs behind [Cloudflare Tunnel + Access](#cloudflare-tunnel--access).
With `T3_BIND=all`, it stays reachable over LAN/Wi-Fi or a VPN too.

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

`T3_CHANNEL` is `latest` or `nightly` and defaults to `latest`. The CLI follows
that tag when `T3_VERSION` is empty. `codelaunch server start`, `restart` and `publish`
refuse to run on a mismatch:

```
REFUSING: /Applications/T3 Code (Nightly).app is on nightly, but t3@latest runs on latest
  Fix T3_CHANNEL in /Users/<you>/.codelaunch/.env, or set T3_CHANNEL_SKIP_CHECK=1 if the mismatch is on purpose
```

The channel comes from the app's `CFBundleShortVersionString`
(`0.0.29-nightly.*` -> nightly), so a renamed `.app` is still classified
correctly. The check looks for one `T3 Code*.app` in `/Applications` and
`~/Applications`. With none installed, `T3_CHANNEL` only selects the headless
backend's channel. With several installed, the check is skipped with a note.
`T3_CHANNEL_SKIP_CHECK=1` skips it and warns.

Set `T3_CHANNEL=nightly` in the config if you're running the nightly cask
(`t3-code@nightly`). Leave `T3_VERSION` empty to follow the channel or set an
exact version to pin it.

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
`codelaunch server -- auth pairing` and `codelaunch server -- auth session`. Treat a pairing URL
as a password.

### CodeWarp

#### npm package

Set these values in the config to run CodeWarp from npm with its bundled frontend and
Warp PTY daemon.

```dotenv
T3_PACKAGE=@albro3459/codewarp
T3_CHANNEL=latest
T3_VERSION=0.1.11-warp.1
```

`T3_PACKAGE` defaults to `t3`. CodeWarp is based on stable T3 and
publishes only to `latest`. Use `T3_CHANNEL=latest` with the stable desktop
app, and leave `T3_VERSION` empty to follow new CodeWarp releases. The channel
check compares the desktop app against `latest` for CodeWarp. Set
`T3_CHANNEL_SKIP_CHECK=1` only to run a pinned release against nightly data on
purpose. The release you pin must be compatible with the T3 state it opens.

## MCP tokens

| Role | Where | What it does |
| --- | --- | --- |
| Server | Mac running CodeWarp or a T3 Code build with MCP support | Issues pairing codes and revokes T3 MCP sessions |
| Client | Mac or Linux machine running the agent and CodeLaunch | Redeems a code, installs the skill, and calls MCP tools |

Both roles can run on the same Mac. Start the backend with `codelaunch server start`
if it is down. If it uses a custom data directory, set `T3CODE_HOME` for the
server-side commands.

### Pair the client

1. On the server, run `codelaunch server mcp pair`. It prints only the one-use code.
   The code grants `orchestration:read` and expires in two minutes.
2. On the client, run `codelaunch mcp token --url URL [--direct]` with the
   server's base URL. Enter the code at the hidden prompt. When stdin is
   redirected, the command reads the code from stdin.

For the public HTTPS connection, run `codelaunch server mcp pair` on the server and
the following on the client. You can also use this URL from the server Mac.
First authorize the client's service token in the [Access policy](#access-policy).

```sh
codelaunch mcp token --url https://code.gocloudlaunch.com
codelaunch mcp skill install --agents
codelaunch mcp call --url https://code.gocloudlaunch.com tools/list
```

On the same Mac, use the loopback address and port shown by `codelaunch server status`.
For example, if the server listens on port 3773, pipe the code directly.

```sh
codelaunch server mcp pair | codelaunch mcp token --url http://127.0.0.1:3773
codelaunch mcp call --url http://127.0.0.1:3773 tools/list
```

Use the same base URL each time. An origin includes the scheme, hostname, and
port. Aliases such as `localhost` and `127.0.0.1`, or a public hostname and
its IP, have separate credentials. Pair each origin separately. Use the origin
printed by `mcp token` for subsequent calls. `0.0.0.0` is a bind address.

| Example URL | Flag for `mcp token` | Cloudflare credentials |
| --- | --- | --- |
| `http://127.0.0.1:3773` | None | None |
| `https://code.gocloudlaunch.com` | None | Required |
| `https://mac.tailnet.ts.net` (Tailscale Serve) | `--direct` | None |
| `http://10.0.1.3:3773` (LAN or VPN) | `--direct` | None |

Only `mcp token` takes `--direct`. HTTPS uses Cloudflare Access by default.
`--direct` skips Access and sends no Cloudflare headers. Plain HTTP outside
`127.0.0.1` or `localhost` requires `--direct` and sends credentials
unencrypted. Use direct connections only on a trusted network. Direct LAN or
VPN access to the server's listening port requires `T3_BIND=all`.

### Use the connection

`codelaunch mcp call --url URL METHOD [JSON]` loads the private credential
record for the origin and opens an MCP session for the call. The server sets
the T3 bearer's lifetime. The bearer grants read-only access over every
connection, including loopback.

`codelaunch mcp skill install` takes exactly one target. `--agents` means both
Claude Code and Codex. Claude Code reads only its own skills folder, in
`$CLAUDE_CONFIG_DIR` or `~/.claude`. Codex reads `~/.agents/skills` and its
legacy skills folder in `$CODEX_HOME` or `~/.codex`, and lists the skill twice
when both have it.

| Target | Installs | Removes if present |
| --- | --- | --- |
| `--agents` | `~/.agents/skills/codelaunch-mcp`, plus a link to it from Claude Code's skills folder | The legacy Codex copy |
| `--claude` | `codelaunch-mcp` in Claude Code's skills folder | The `~/.agents` and legacy Codex copies |
| `--codex` | `~/.agents/skills/codelaunch-mcp`, with no Claude Code link | The Claude Code and legacy Codex copies |

The install replaces an existing `codelaunch-mcp` folder or link in place,
without a backup, and leaves other skills alone. It never creates the Claude
Code or Codex home. `--claude` fails without a Claude Code home, and `--agents`
skips the Claude Code link. If Claude Code's skills folder and Codex's legacy
one are the same folder, `--agents` keeps the Claude Code link there and Codex
lists the skill twice. Use `--claude` for one copy that both agents read. Use
`--manual-only` with any target to keep the skill available only through
`/codelaunch-mcp` in Claude Code or `$codelaunch-mcp` in Codex. Open a fresh
agent session after installing.

The installed skill links into the CodeLaunch package. With fnm, when you run
CodeLaunch from the default Node version, the link goes through fnm's
`aliases/default` and follows the default to a new Node version once CodeLaunch
is installed there. Otherwise, run the install again after switching Node
versions or reinstalling CodeLaunch if the link breaks.

Tell the agent which origin you paired. It can discover tools, list and read
threads, and give you a draft link for a new prompt or follow-up. Open the link
on that server, review the draft, choose Auto, and send it.

### Renew or revoke access

For a missing saved connection or a 401 with a `WWW-Authenticate: Bearer`
challenge, create a new code on the server and redeem it from the client.
Successful renewal replaces that origin's saved connection. Previous T3
bearers remain valid until they expire or you revoke them.

When pairing through Cloudflare, `mcp token` prompts for the service token's
client ID and secret. Renewal uses the saved Cloudflare credentials while
Access accepts them. The CLI asks for credentials if none are saved or Access
refuses them. For noninteractive pairing, point
`CODELAUNCH_MCP_CLOUDFLARE_CREDENTIALS_FILE` at a private JSON file owned and
readable only by the client user (mode `0600`) with string fields `clientId`
and `clientSecret`. Set only the path in the environment. Keep values out of
environment variables, command arguments, logs, and agent context.

An Access redirect or an Access 401/403 without the Bearer challenge points to
the Cloudflare service token or its Service Auth policy. Refreshing the service
token in Cloudflare extends its expiry and preserves its ID and secret. If you
replace it, redeem a new pairing code with the replacement credentials.

To revoke a T3 bearer, open **Settings → Sharing & access → Authorized
clients** on the server and revoke the matching `codelaunch` client. From the
server terminal, find it with `codelaunch server -- auth session list`, then run
`codelaunch server -- auth session revoke SESSION_ID`. If several clients share the
label, use the issue and expiry times to find the right session. To revoke
Cloudflare access, revoke the service token in Zero Trust or remove it from
the app's Service Auth policy.

If you used the old local Auto token, revoke its `codelaunch` session on the
server and delete `~/.ssh/codelaunch-mcp/local.json` on the client. Pair again
to create a read-only connection. CodeLaunch ignores the old file.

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
set -a; . ~/.codelaunch/.env; set +a
CF=$(tr -d '[:space:]' < ~/.ssh/CloudFlare/cloudflare-tunnel-api.key)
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

Real values live in `~/.codelaunch/.env`, outside the repo and readable only by
you. `codelaunch server setup` creates it. Fill it in, then load it for the commands below.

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

**Export the config into the current shell.** The commands below use
`$T3_HOSTNAME`, `$T3_PORT`, `$TUNNEL_NAME` and `$ACCESS_EMAIL` throughout. Load
it in every shell you use for tunnel setup:

```bash
set -a; . ~/.codelaunch/.env; set +a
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

In Cloudflare Zero Trust, configure an IdP with MFA and create a self-hosted
Access application for `$T3_HOSTNAME` with this browser policy.

```text
Action: Allow
Include: Emails -> $ACCESS_EMAIL
Session duration: 1 hour
Independent MFA: required, 1 hour
```

Skip `Include: Everyone` and `Bypass` policies. Email OTP alone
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

For [MCP clients](#mcp-tokens), use the existing Access app and Tunnel route.
Add a **Service Auth** policy that includes the client's service token. If
the client needs a service token, create one in Zero Trust with a 30-day
expiry and enable the **Expiring Access Service Token** alert.
CodeLaunch sends `CF-Access-Client-Id` and `CF-Access-Client-Secret` to Access.
Leave `read_service_tokens_from_header: Authorization` unset so
`Authorization` stays available for the separate T3 MCP bearer.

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
  `T3_BIND=loopback`, a `0.0.0.0` listener means something is wrong. Under
  `T3_BIND=all`, the wildcard bind is expected ([LAN/VPN pairing](#direct-lanvpn-pairing)).

Revoke the test session afterward with `codelaunch server -- auth session`.

### T3 pairing

Passing Cloudflare Access is not enough: T3 requires its own one-time pairing
credential before a browser can drive the backend, so a remote browser lands on
"Pair with this environment". This is a second, independent layer - even a
misconfigured Access policy leaves the backend unusable without a T3 session.
Leave Desktop's **Network access** on "Limited to this machine." The tunnel never
needs it (it connects over loopback), and CodeLaunch cannot guard that toggle -
it belongs to the app, not to the backend CodeLaunch manages. When you do want
LAN or VPN reach, use [`T3_BIND=all`](#direct-lanvpn-pairing).

The desktop `.app` is only a GUI - the backend is the same `t3` server it spawns,
runnable headless with `t3 serve`. Pairing tokens are issued by the CLI against
the shared `~/.t3` auth store (default `T3CODE_HOME`), so they validate whichever
single backend is listening. `codelaunch server pair` needs a server listening on
`T3_PORT`. It mints the token and prints the code, expiration, and numbered URLs.
The first URL is **Tunnel** in custom/full and **Local** in custom/direct. With
`T3_BIND=all`, active VPN and Wi-Fi interfaces add direct URLs. `qrencode` is
optional (`brew install qrencode`).

```bash
codelaunch server pair            # 15m token, then a QR code or chooser
codelaunch server pair 5m         # custom TTL
codelaunch server pair --detached # print the code and URLs, then exit
codelaunch server pair -d 5m      # TTL and -d may appear in either order
```

In a terminal, `codelaunch server pair` shows the QR code automatically when there is
one URL. With several URLs, pick a URL number or press Enter to leave. With
`-d` or `--detached`, or when stdin or stdout is redirected, it prints the code
and URLs and exits. The one-time code and URLs are passwords.

The printed URLs and QR codes use the full explicit `http://<address>:<port>/pair#token=...`
URL. For manual **Add Environment**, enter only the origin shown at the front of
that URL, such as `http://10.0.0.7:3773`, plus the printed code. Direct
connections bypass Cloudflare Access, so use them only on a trusted network.
`codelaunch server -- auth pairing list|revoke` and `codelaunch server -- auth session list|revoke`
manage outstanding tokens and sessions.

### Direct LAN/VPN pairing

Custom mode only, in both access modes. The mobile app cannot complete
Cloudflare Access, so under custom/full it must connect directly over a trusted
LAN or VPN. Under custom/direct, that is the only way in. In connect mode, the app
signs in to your T3 account instead and none of this applies. In the config:

```bash
T3_BIND=all
T3_CHANNEL=latest
```

`T3_BIND=all` starts the backend on `0.0.0.0`. The Cloudflare tunnel still uses
loopback. `codelaunch server pair` adds direct URLs for VPN (`utun*`) and Wi-Fi
addresses. Other interfaces, like Ethernet, aren't listed, but the bind still
reaches them.

In the app, choose **Add Environment** and enter only the origin at the front
of the printed full pair URL, with its explicit `http://` scheme. For example,
enter `http://10.0.0.7:3773` plus the printed code, not `/pair#token=...`. Do not
omit the scheme: a bare host may be rewritten to `https://`.

Direct connections bypass Cloudflare Access. This is **not** VPN-only exposure:
`0.0.0.0` is reachable from anything that can route to this machine, which on a
home or office network means every other device on the same Wi-Fi, whether or
not its address was printed. The pairing code is the only gate, so enable this
only on a network you trust. `codelaunch server start` warns about it on every start.
A server started with `T3_BIND=all` keeps that bind until it restarts. With
`T3_BIND=loopback`, `codelaunch server start` and `codelaunch server pair` report an error
if the server listens more widely. Run `codelaunch server restart` to apply the new bind.

### Publishing agent activity

T3 Connect sends push notifications and Live Activities to your phone in both
modes. `codelaunch server publish` turns publishing on, and `codelaunch server publish --disable`
turns it off and keeps the sign-in. `codelaunch server status` shows whether it's on.

**Connect mode.** A working Connect link doesn't turn on publishing by itself. If
notifications are missing, run `codelaunch server publish` on the Mac. It turns on the
publishing flag with the configured CLI. The server reads the flag on each
publish, so this takes effect right away and persists across restarts. There is
no need to restart the server, open the desktop app, or get a pairing token.
`T3_PUBLISH_ACTIVITY` is ignored in connect mode.

After enabling, check `codelaunch server logs` for `agent activity publish
completed`, `ok: true`, and the delivery counts. A queued delivery means the relay
accepted it for delivery. Confirm receipt on the phone too.

Sign in to the same T3 Connect account on the phone. Enable **Device
Notifications** and **Live Activity Updates** in **Settings -> Notifications**,
and allow notifications in the phone's system settings. Check ordinary alerts
with the app in the background, since they stay quiet while it is open.

**Custom mode.** Publishing is optional, off by default, and independent of your
tunnel. T3 Connect can send push notifications and Live Activities without a
managed tunnel, which the app describes as "Works without a T3 Connect tunnel."
This applies to custom/direct and custom/full alike.

**Understand the trade first.** Push does not travel over your tunnel. This machine
POSTs to `relay.t3.codes`, which fans out to APNs. On every meaningful thread event it
sends the project title, thread title, phase, a short headline, up to 160 characters of
detail, the model name, and environment/thread IDs, tied to your T3 cloud account. Link
provisioning also registers this machine's local endpoint (`0.0.0.0:$T3_PORT`) with the
relay as `providerKind: "manual"`. No code or diffs are sent. It is metadata, it is
continuous, and it is the one part of this stack that leaves infrastructure you control.

```bash
codelaunch server publish
```

It prints a summary, asks for confirmation, then runs `connect login --headless`
and `connect link --publish-only --headless`. Headless prints a URL to open on any
device and reads back a code, so this works over SSH with no browser on the Mac.
`--publish-only` skips the managed-tunnel path, so it won't touch or compete with
your `$TUNNEL_NAME` tunnel. It refuses to run when this machine already has a full
Connect link.

Then set `T3_PUBLISH_ACTIVITY=1` in the config and run `codelaunch server restart`. The server
provisions the link when it starts, and a running server is reused, so the link
does nothing until a restart.

Fan-out is account-scoped, not pairing-scoped: the relay resolves the environment to the
cloud accounts linked to it and pushes to those accounts' registered devices. The phone
does not re-pair - it needs to be signed into the same T3 account, which registers its
APNs token automatically. Notification deep links are relative (`/threads/<env>/<thread>`),
so no tunnel hostname is embedded and taps resolve against the environment the app
already knows.

Setup state isn't in the config. It is a set of mode-0600 files under
`~/.t3/userdata/secrets` (`cloud-publish-agent-activity.bin`, `cloud-cli-oauth-token.bin`,
`cloud-relay-*.bin`, `cloud-linked-user-id.bin`, `cloud-cli-desired-link.bin`). They
survive `codelaunch server stop`, `codelaunch server stop --all`, and reboots, so there is nothing
to re-run per boot. Only `codelaunch server publish --disable` (stops publishing, keeps the
sign-in), `codelaunch server -- connect unlink`, or `codelaunch server -- connect logout` undo it.

**How `codelaunch server start` checks it.** Before starting the server, custom mode
compares `T3_PUBLISH_ACTIVITY` with `connect status` and warns when publishing is
expected but not set up, or set up but not expected. `codelaunch server status` shows the
same warnings. `connect status` only reads local files and never contacts the
relay, so it keeps reporting `provisioned` after the credential stops working. The
server re-mints its credential from the relay on every start and logs the result.
After startup, `codelaunch server start` waits up to 45s for that line in `t3-serve.log`
and warns when the link failed this boot. Connect mode runs the same check. It
only runs for a server CodeLaunch started, since any other server logs elsewhere.

## Commands

Run `codelaunch server --help` for the command list on macOS. Logs and PID files live in
`~/.codelaunch/run/`.

**Run `codelaunch server stop` and `codelaunch server restart` outside T3**, like in Terminal or
over SSH. A T3 agent or T3's own terminal runs under the server, so it stops along
with T3, and restart never brings T3 back.

### start

`codelaunch server start [TTL] [-y|--yes] [-d|--detached]` checks the mode settings and
the channel, warns when the Mac is on battery, and starts or reuses
`caffeinate -dims`.

In **connect** mode, it handles [T3 Connect sign-in and linking](#modes),
starts the server, checks the link, and prints the sign-in summary.

In **custom** modes, it checks [activity publishing](#publishing-agent-activity),
starts the server on `T3_PORT` with the `T3_BIND` address, and checks the link
when `T3_PUBLISH_ACTIVITY=1`. In `full`, it also starts the `$TUNNEL_NAME` tunnel
and waits up to 30s for `Registered tunnel connection` in
`~/.codelaunch/run/cloudflared.log`.

After startup in custom mode, `start` and `restart` handle [pairing](#t3-pairing)
the same way.

| Flags | Pairing behavior |
| --- | --- |
| None | In a terminal, answer `y` or `Y` to `Mint a pairing token? [y/N]`. Enter or any other answer skips pairing. |
| `-y` or `--yes` | Mint immediately and show QR codes as usual. |
| `-d` or `--detached` | Finish without a prompt or a token. |
| Both | Mint and print the code and URLs, then exit without a QR code. |

Flags can appear in either order. `-yd` and `-dy` both work. When stdin or stdout
is redirected, pairing prompts and QR codes are skipped. A token is minted only
with `-y` or `--yes`. Scripts that used `start -d` or `restart -d` to get a
fresh link should use `-yd`.

A server CodeLaunch already started is reused as-is. In custom mode, a server
something else started on `T3_PORT` is reused too. Run `codelaunch server restart` after
changing the config.

The server, tunnel, and `caffeinate` run under `nohup` from `$HOME`, each in its
own process group, with stdin, stdout, and stderr detached from the terminal. So
Ctrl-C at the pairing menu and the SSH session closing don't reach them. The T3
CLI's only background lifecycle is `t3 service install`, which registers a launchd
agent that also starts at login, so CodeLaunch runs the process itself. Startup
waits until the log prints `T3 Code server is ready.`, and a start that never gets
there is stopped and reported with the tail of its log.

### stop

`codelaunch server stop` stops the server and tunnel whose PIDs `start` recorded, plus
every process under them, like CodeWarp's terminal daemon, its shells, and the
agents T3 started. It sends SIGTERM, then SIGKILL after 20s. It only signals a PID
that still runs the expected command, so a stale PID file never stops another
process. The T3 desktop app and servers you started yourself keep running. T3
sign-in and the T3 Connect link are never touched.

`codelaunch server stop` keeps the Mac awake for a later remote start. `--all` also stops
the `caffeinate` process `start` started.

### restart

Run `codelaunch server restart [TTL] [-y|--yes] [-d|--detached]` after changing the
config, after a package update, or after refreshing Claude Code or Codex CLI
authentication.
Before it stops anything, it checks the mode settings and the channel, and fetches
the package and runtime. A broken mode setting or a bad `T3_VERSION` leaves the
running server alone, and a new release downloads while the old one still runs.
Then it stops T3 and the tunnel, keeps `caffeinate`, and starts again with the
same options. `codelaunch server restart -yd 5m` issues a five-minute token
in custom mode and prints the summary.

### status

`codelaunch server status` shows the CodeLaunch version, whether T3 and `caffeinate` run
and whether CodeLaunch started them, the T3 package and running version, where the
server listens, the access URLs, the T3 Connect state, and whether notifications
are on.

### logs

`codelaunch server logs` shows the end of the T3 server log, and `codelaunch server logs tunnel`
shows the cloudflared log. `-f` follows. Pairing tokens show as `<hidden>`, and the
pairing QR code is left out.

### The T3 CLI

`codelaunch server -- <args>` runs the configured T3 CLI (`T3_PACKAGE` at `T3_VERSION` or
`T3_CHANNEL`), like `codelaunch server -- auth session list`.
