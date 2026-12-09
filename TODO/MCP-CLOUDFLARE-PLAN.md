# Read-only MCP over Cloudflare

Stack this PR on `mcp-token` (PR #3). A remote agent can list and read CodeWarp
threads over HTTPS. It can propose a new prompt or a follow-up as a draft link.
The user opens the draft on the intended server, reviews it, and sends it in
Auto. The remote token stays read-only.

Use `https://code.gocloudlaunch.com`, its existing Cloudflare Access app, and
its existing Tunnel route. Authorize the client's Cloudflare service token in
the app with Service Auth. Send `CF-Access-Client-Id` and
`CF-Access-Client-Secret` on OAuth and MCP requests. CodeWarp issues and checks
the separate MCP bearer. [Cloudflare service tokens]

## Commands

| Command | Role | Behavior |
| --- | --- | --- |
| `codelaunch mcp pair` | Server | Create a one-use pairing code with `orchestration:read` and a two-minute TTL |
| `codelaunch mcp token --url URL` | Client | Redeem the code for a read-only MCP bearer and save the connection for that URL |
| `codelaunch mcp call --url URL METHOD [JSON]` | Client | Load credentials for that URL and run the existing MCP handshake and tool call |

`mcp pair` wraps `codelaunch -- auth pairing create --scope orchestration:read
--ttl 2m`. These commands use fixed read-only access. Custom pairing goes
through `codelaunch --`. CodeWarp enforces the pairing code's scope and sets the
MCP bearer's lifetime. The two-minute TTL applies to the pairing code.

Remote token exchange uses the existing discovery, registration, decision,
and PKCE flow over HTTPS. Check the advertised issuer, endpoints, and resource
against the selected origin. Check the authorization response `iss`. Verify
TLS and reject redirects on credentialed requests. For local pairing, use the
same fixed scopes and keep the local runtime and listener checks.

## Saved connections

Store one private credential file per URL origin. Hash the normalized origin
for the filename and keep the origin inside the file. Each record holds the T3
bearer and expiry, plus the Cloudflare credentials for a remote connection.
Check the record's origin before using its credentials. Successful renewal
atomically replaces that origin's record. Each call opens and closes its own
MCP protocol session.

Pairing codes and Cloudflare secrets enter through hidden prompts or private
files. CodeLaunch passes secrets to curl through private files and keeps them
out of command arguments and logs. The skill supplies the URL and leaves the
credential file to CodeLaunch.

### URL rule for the skill and setup docs

Use the same base URL for `mcp token` and `mcp call`. For local CodeWarp, use
`http://127.0.0.1:<port>` with the running server's port. For remote CodeWarp,
use its HTTPS hostname. An origin includes the scheme, host, and port.
`localhost` and `127.0.0.1` are different hostnames for credential lookup, just
as a public hostname differs from its resolved IP. Keep the selected hostname
literal and pair again when changing origins. [Web origins]

## Verify

- From a second machine, check Access with a valid service token and check that
  missing or invalid Cloudflare credentials are refused. A valid service token
  alone should reach CodeWarp's MCP authentication challenge.
- Mint a read-only code on the Mac and exchange it over HTTPS. List and read
  threads with the installed skill. Verify that CodeWarp refuses direct sends,
  launches, and attempts to redeem a read-only code at a higher access level.
- Pair distinct origins and confirm a call uses only the credentials for its
  requested origin. Verify that switching from `127.0.0.1` to `localhost` does
  not reuse the original record. Exercise JSON, SSE, and session cleanup.
- Open a new-thread draft link and an existing-thread follow-up link. Confirm
  each opens the intended CodeWarp server and starts only when the user sends
  it. Verify the remote client can read the result of an approved Auto turn.
- Revoke the T3 session and disable the Cloudflare test token independently.
  Check that failure messages identify which credential needs attention.

Update the bundled skill and setup guide with the URL rule and the two-machine
flow when the client commands ship. The npm package currently declares macOS
support. Confirm the OS of the first remote client before extending support.

[Cloudflare service tokens]: https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/
[Web origins]: https://www.rfc-editor.org/rfc/rfc6454.html#section-5
