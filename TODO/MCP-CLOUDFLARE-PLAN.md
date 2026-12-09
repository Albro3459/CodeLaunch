# Read-only MCP over Cloudflare

Stack this PR on `mcp-token` (PR #3). A remote agent can list and read CodeWarp
threads over HTTPS. It can propose a new prompt or a follow-up as a draft link.
The user opens the draft on the intended server, reviews it, and sends it in
Auto. Every MCP token CodeLaunch gets is read-only, local or remote. Servers on
a LAN, VPN, or Tailscale work too with `--direct`.

Use `https://code.gocloudlaunch.com`, its existing Cloudflare Access app, and
its existing Tunnel route. Authorize the client's Cloudflare service token in
the app with Service Auth. Send `CF-Access-Client-Id` and
`CF-Access-Client-Secret` on OAuth and MCP requests. CodeWarp issues and checks
the separate MCP bearer. [Cloudflare service tokens]

- Create the service token in the dashboard, or with
  `POST /accounts/$ACCT/access/service_tokens` and `"duration": "720h"` (30
  days). Turn on the "Expiring Access Service Token" alert
- Don't set `read_service_tokens_from_header: Authorization`. It collides with
  the T3 bearer
- `t3_thread_wait` caps at 45 seconds and SSE streams send keepalives every 15,
  both under Cloudflare's reported ~100 second idle cutoff

## Commands

| Command | Role | Behavior |
| --- | --- | --- |
| `codelaunch mcp pair` | Server | Create a one-use pairing code with `orchestration:read` and a two-minute TTL |
| `codelaunch mcp token --url URL [--direct]` | Client | Redeem a code for a read-only MCP bearer and save the connection for that URL |
| `codelaunch mcp call --url URL METHOD [JSON]` | Client | Load credentials for that URL and run the existing MCP handshake and tool call |

Every server uses the same flow, including this Mac. Run `mcp pair` on the
server, then `mcp token --url URL` on the client. `mcp token` reads the code
from a hidden prompt, or from stdin when stdin isn't a terminal, so one Mac can
run `codelaunch mcp pair | codelaunch mcp token --url http://127.0.0.1:3773`.

`mcp pair` wraps `codelaunch -- auth pairing create --scope orchestration:read
--ttl 2m` and prints only the code. `mcp token` always asks for `read-only`
access, so PR #3's `--access` flag and its `auto` default go away. CodeWarp
enforces the pairing code's scope and sets the MCP bearer's lifetime. The
two-minute TTL applies to the pairing code.

Token exchange uses the existing discovery, registration, decision, and PKCE
flow. Check the advertised issuer, endpoints, and resource against the selected
origin. Check the authorization response `iss`. Verify TLS on HTTPS URLs and
reject redirects on credentialed requests.

### Cloudflare and `--direct`

| URL | Flag | Cloudflare credentials |
| --- | --- | --- |
| `http://127.0.0.1:3773` or `http://localhost:3773` | none | none |
| `https://code.gocloudlaunch.com` | none | prompted once and saved |
| `https://mac.tailnet.ts.net` (Tailscale Serve) | `--direct` | none |
| `http://10.0.1.3:3773` (LAN or VPN) | `--direct` | none |

- Without `--direct`, an HTTPS URL sits behind Cloudflare Access, and
  `mcp token` prompts for the service token's ID and secret
- `--direct` means the URL skips Cloudflare. CodeLaunch sends no Access headers
- Plain http to anything but `127.0.0.1` or `localhost` needs `--direct`.
  Without it, `mcp token` exits 2 with "`http://10.0.1.3:3773` is plain http.
  Use https, or pass --direct if you trust this network." With it, `mcp token`
  warns once: "Direct connections skip Cloudflare Access, and plain http sends
  the token unencrypted. Use it only on a network you trust."
- Only `mcp token` takes `--direct`. The saved record says whether the origin
  has Cloudflare credentials, so `mcp call` needs no flag
- A LAN or VPN address only answers when the server runs with `T3_BIND=all`

### What CodeWarp already does

From its `t3code` repo:

- It derives the issuer from the request and honors `X-Forwarded-Proto: https`
  (`apps/server/src/requestUrl.ts`). The tunnel ingress sets no
  `httpHostHeader`, so the Host stays `code.gocloudlaunch.com` and the issuer
  should match the public origin
- It sends `iss` on the authorization redirect
  (`apps/server/src/auth/McpOAuth.ts`)
- It refuses writes from read-only clients with `capability_denied`
  (`apps/server/src/mcp/McpToolAccess.ts`). Reads skip the runtime mode limit,
  so a read-only client can read Auto threads

## Changes to PR #3

- `mcp token`: drop `--access`, the local pairing code, and the T3 runtime record
  and listener checks. Redeem with `access: "read-only"`, require `--url`, and
  add `--direct`
- `mcp pair`: new server command
- `mcp call`: require `--url`
- Help: list `mcp pair` as a server command
- Skill: swap launching and sending for draft links (below). Keep discovery,
  reading, waiting, and revoking
- SETUP.md: drop the `auto` default and `--access`, add the two-machine flow and
  the `--direct` rule, and change the Cloudflare section's "No service tokens"
  line
- Tests: fixed read-only scopes in place of the per-level cases, plus `--url`,
  `--direct`, and Cloudflare header cases
- PR #3's `~/.ssh/codelaunch-mcp/local.json` holds an Auto token. CodeLaunch
  stops reading it. Revoke that `codelaunch` client on the server and delete the
  file. No migration code

## Saved connections

Store one private credential file per URL origin. Hash the normalized origin
for the filename and keep the origin inside the file. Each record holds the T3
bearer and expiry, plus Cloudflare credentials when the origin uses them. Check
the record's origin before using its credentials. Successful renewal atomically
replaces that origin's record. Each call opens and closes its own MCP protocol
session. `mcp token` prints the origin it saved.

Renewal reuses the origin's saved Cloudflare credentials and prompts for them
only when none are saved or Access refuses them. Refreshing a service token in
Cloudflare extends it and keeps its ID and secret, so the saved record keeps
working.

Pairing codes and Cloudflare secrets enter through hidden prompts, stdin, or
private files. CodeLaunch passes secrets to curl through private files and keeps
them out of command arguments and logs. The skill supplies the URL and leaves
the credential file to CodeLaunch.

### Failure messages

T3 answers a missing, expired, or revoked bearer with 401 and a
`WWW-Authenticate: Bearer` challenge (`apps/server/src/mcp/McpHttpServer.ts`).
Report that as the MCP token. Report a redirect, or a 401 or 403 without that
challenge, as the Cloudflare service token.

### URL rule for the skill and setup docs

Use the same base URL for `mcp token` and `mcp call`. For CodeWarp on this Mac,
use `http://127.0.0.1:<port>`, the address `codelaunch status` shows. `0.0.0.0`
is a bind address, so never connect to it. Behind Cloudflare, use the HTTPS
hostname. On a LAN, VPN, or Tailscale, use the server's address with
`--direct`. An origin includes the scheme, host, and port. `localhost` and
`127.0.0.1` are different hostnames for credential lookup, just as a public
hostname differs from its resolved IP. Keep the selected hostname literal and
pair again when changing origins. [Web origins]

The skill builds draft links on the same URL it passes to `--url`. If the
conversation hasn't named a server, it asks the user, who can copy the origin
from `mcp token`'s output.

## Draft links

MCP results link threads to T3's hosted app, not to this server. For OAuth
clients, the server builds each thread's `link` as
`/threads/<environmentId>/<threadId>` on `T3CODE_HOSTED_APP_URL`, which
defaults to `https://app.t3.codes` (`threadLinkFor` in
`apps/server/src/mcp/McpInvocationContext.ts`). The web app serves the same
path itself and redirects it to the thread with the query intact
(`apps/web/src/routes/threads.$environmentId.$threadId.tsx`). Upstream T3 Code
ships the same link code and routes, so the skill fixes the link on the client
and works with both. Leave `T3CODE_HOSTED_APP_URL` alone, since T3 Connect's
sign-in pages use it too.

- New thread: `<URL>/new?prompt=<text>`. Add `repo=owner/name` to open it in
  the matching project, or leave it out for a scratch thread. `provider` and
  `model` are optional (`packages/shared/src/promptLinks.ts`)
- Follow-up: the thread's `link` with its origin swapped for `<URL>`, plus
  `?prompt=<text>`
- Encode the prompt with jq's `@uri`. Prompts cap at 8,000 characters. The app
  strips hidden characters and tells the user how many it removed
- The link only fills the composer. The user picks Auto and sends, then the
  agent follows the thread with `t3_thread_wait` and `t3_thread_read`

## Verify

- Through the public HTTPS hostname, check Access with a valid service token.
  Check that missing or invalid Cloudflare credentials are refused. A valid
  service token alone should reach CodeWarp's MCP authentication challenge.
- Mint a read-only code on the Mac and exchange it over HTTPS. List and read
  threads with the installed skill. Verify that CodeWarp refuses direct sends,
  launches, and attempts to redeem a read-only code at a higher access level.
- Locally, `codelaunch mcp pair | codelaunch mcp token --url
  http://127.0.0.1:<port>` gets a read-only token, and `t3_thread_launch` fails
  with `capability_denied`.
- Plain http to a LAN or VPN address fails without `--direct` and warns with
  it. The Cloudflare URL with `--direct` fails with the Cloudflare message.
- Pair distinct origins and confirm a call uses only the credentials for its
  requested origin. Verify that switching from `127.0.0.1` to `localhost` does
  not reuse the original record. Exercise JSON, SSE, and session cleanup.
- Open a new-thread draft link and an existing-thread follow-up link. Confirm
  each opens the intended CodeWarp server and starts only when the user sends
  it. Verify the remote client can read the result of an approved Auto turn.
- Revoke the T3 session and disable the Cloudflare test token independently.
  Check that failure messages identify which credential needs attention.

Keep npm packaging macOS-only. Run the HTTPS pilot from the Mac that hosts
CodeWarp. A second-machine check can follow when another Mac is available.

[Cloudflare service tokens]: https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/
[Web origins]: https://www.rfc-editor.org/rfc/rfc6454.html#section-5
