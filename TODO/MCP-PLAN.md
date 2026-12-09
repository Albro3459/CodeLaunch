# CodeLaunch MCP token plan

An agent on one machine drives CodeWarp (or T3 Code) through the server's `/mcp`
endpoint with its own token. This first pass is a local PoC: one machine is both
server and client, the client calls `/mcp` on `127.0.0.1`, and an agent proves
it can launch a thread, message it, and read it. Cloudflare comes after the PoC
works.

No CodeWarp code change. Everything goes through the MCP OAuth endpoints the T3
server already serves.

## Server and client

It's one CLI, but the MCP pieces split by role. A machine can be both, and in
this PoC it is.

| | Server (runs CodeWarp) | Client (runs the agent) |
| --- | --- | --- |
| Grants access | One-time pairing code, from "Create pairing link" in the browser or `codelaunch -- auth pairing create` | |
| Gets the token | | `codelaunch mcp token` swaps the pairing code for a 30-day token in `~/.ssh/codelaunch-mcp/` |
| Skill | | `codelaunch skill install` |
| Uses it | | The agent runs `codelaunch mcp call` |
| Revokes | Settings → Authorized clients, or `codelaunch -- auth session revoke` | Later: its own token through `/oauth/mcp/revoke` |

- Only the short-lived, single-use pairing code moves between machines. The
  30-day token is created on the client and never copied
- When the server is the same machine, `mcp token` mints the pairing code itself
  through the local T3 CLI, so there's no code to pass around. That's the only
  form this PoC builds. The remote form comes with Cloudflare (see the end)
- The server only needs CodeLaunch for the local case and for revoking from the
  CLI. A remote server just runs CodeWarp, since pairing codes and revoking also
  work in the browser
- The agent always runs on the client

## Decided (do not reopen)

- No CodeWarp change. `mcp token` scripts the server's own MCP OAuth flow with a
  pairing code from the T3 CLI
- Access level `auto` by default, so threads the agent launches can run in Auto.
  `codelaunch -- auth session issue --subject mcp-client` can't do this: those
  tokens have no runtime mode ceiling, so they fall back to Supervised
- Token lifetime is the server's fixed 30 days (`MCP_CLIENT_SESSION_TTL`). No
  refresh token, so rerun `mcp token` to renew
- One token, `~/.ssh/codelaunch-mcp/local.json`. Dir 700, file 600
- Three client commands: `mcp token`, `mcp call` and `skill install`. No
  `revoke`, since the server handles that (Settings → Authorized clients, or
  `codelaunch -- auth session revoke`). No `tools`, since `mcp call tools/list`
  plus `jq` covers it
- The code stays bash, like the rest of the CLI
- The skill lives in this repo under `skills/`, and `skill install` links it into
  the agents' skill folders
- Tests extend the existing node suite
- Localhost only for now. Cloudflare decisions are at the bottom

## How the server issues MCP tokens

Read from CodeWarp's `t3code`. Paths are under
`~/GitHub/CodeWarp/t3code/apps/server/src` unless they start with `packages/`.

- `/mcp` takes `Authorization: Bearer <token>` and only accepts MCP client
  sessions (`auth/EnvironmentAuth.ts`, `authenticateMcpClient`). Any `Origin`
  header gets a 403 (`mcp/McpHttpServer.ts`)
- The OAuth server (`auth/mcpOAuthHttp.ts`, paths in
  `packages/contracts/src/environmentHttp.ts`):
  - `GET /.well-known/oauth-authorization-server`
  - `POST /oauth/mcp/register`
  - `POST /oauth/mcp/decision`
  - `POST /oauth/mcp/token`
- `/oauth/mcp/decision` is a JSON API, and the browser approve page is just one
  caller. It takes `{_tag: "pairing-code", access, code}`. A plain pairing code
  works when its scopes cover the access level (`auth/McpOAuth.ts` `approve`,
  `consumeMcpApprovalCode` in `auth/EnvironmentAuth.ts`)
- `peer/PeerLinks.ts` `signIn` runs this exact flow from code: register, decide
  with a pairing code, exchange. Nothing listens at its redirect URI because the
  code comes back in the decision response. Use it as the reference
- Access levels: `read-only`, `approval-required` (Supervised),
  `auto-accept-edits`, `auto`, `full-access`. The level is the highest runtime
  mode the client's threads may use (`mcp/McpInvocationContext.ts`,
  `clientModeCeiling`). Read-only can't launch or send at all
- Scopes the pairing code needs per level (`packages/contracts/src/auth.ts`,
  `mcpClientScopes`):

  | Level | Scopes |
  | --- | --- |
  | `read-only` | `orchestration:read` |
  | `full-access` | `orchestration:read`, `orchestration:operate`, `settings:write`, `source-control:write` |
  | everything else | `orchestration:read`, `orchestration:operate` |

- Transport (`mcp/McpHttpServer.ts` on Effect's `McpServer.layerHttp`): POST
  only (GET is 405), DELETE ends the session. Needs `Content-Type:
  application/json` and `Accept: application/json, text/event-stream`, or it
  answers 415/406. Replies come back as JSON or SSE (`data: ...` lines). Protocol
  version `2025-06-18` (`peer/PeerMcpClient.ts`, which also shows the handshake)
- CodeWarp's "Use T3 Code in another app (MCP)" dialog mints approval codes, but
  this build hides it without T3 Connect. We don't need it

## Commands

```
codelaunch mcp token [--access LEVEL]
codelaunch mcp call  METHOD [JSON]
codelaunch skill install
```

- All three are client commands
- `mcp token` gets a token from a server and writes the token file. For now the
  server has to be this machine
- `mcp call` is what the agent uses. It sends one MCP request with the token and
  prints the result
- `skill install` puts the skill where the client's agents find it
- `LEVEL` defaults to `auto`. Anything outside the five levels exits 2
- `mcp` goes in `lib/mcp.sh`. `skill install` is small, so it lives in
  `bin/codelaunch` like `setup` and `logs`
- `codelaunch help` lists all three as client commands, with one line saying the
  server revokes tokens in Settings → Authorized clients or with
  `codelaunch -- auth session revoke`

### mcp token

Client command. For now it only handles a server on this same machine, so it
mints the pairing code itself through the local T3 CLI and only talks to
loopback. That works in every mode.

1. Base URL is `http://127.0.0.1:${T3_PORT:-3773}`, the same default `status`
   uses. Refuse when nothing listens there, with the same `lsof` check as `pair`
2. `GET /.well-known/oauth-authorization-server`. If that fails, or its
   `token_endpoint` isn't `<base>/oauth/mcp/token`, exit 1 with something like
   "this T3 build doesn't serve MCP tokens". This is the T3 Code vs CodeWarp
   check (see Open questions)
3. Mint a pairing code:
   `t3_cli auth pairing create --ttl 2m --label "codelaunch mcp" --scope ... --json`,
   one `--scope` per scope from the table, then read `.credential`
4. Register: `POST /oauth/mcp/register` with
   `{"client_name": "codelaunch", "redirect_uris": ["http://127.0.0.1/codelaunch-mcp"]}`,
   then read `client_id`. Never send `software_id`, since `t3code-peer-link` turns
   the client into a linked environment
5. PKCE and state with `openssl`: 32 random bytes as base64url for the verifier
   (43 chars), base64url SHA-256 of the verifier without padding for the
   challenge, 16 random bytes as base64url for the state
6. Decide: `POST /oauth/mcp/decision` with

   ```json
   {
     "authorization": {
       "response_type": "code",
       "client_id": "<client_id>",
       "redirect_uri": "http://127.0.0.1/codelaunch-mcp",
       "code_challenge": "<challenge>",
       "code_challenge_method": "S256",
       "state": "<state>",
       "resource": "<base>/mcp"
     },
     "decision": { "_tag": "pairing-code", "access": "auto", "code": "<pairing code>" }
   }
   ```

   It answers `{"redirectTo": "<redirect_uri>?code=...&state=...&iss=..."}`.
   URL-decode the params and check `state` matches. A 400, or `error` and
   `error_description` in `redirectTo`, means it was refused: print the
   description and exit 1 without writing anything. The auth code lives 60s
7. Exchange: `POST /oauth/mcp/token`, form-encoded, with
   `grant_type=authorization_code`, `code`, `redirect_uri`, `client_id`,
   `code_verifier` and `resource`. It returns `access_token`, `expires_in` and
   `scope`
8. Write `~/.ssh/codelaunch-mcp/local.json` under `umask 077`, so it's never
   readable by others, even for a moment. It replaces an existing file. The old
   token stays valid until it expires or gets revoked in the browser

   ```json
   {
     "url": "http://127.0.0.1:3773",
     "token": "<access_token>",
     "access": "auto",
     "expiresAt": "2027-01-07T18:00:00Z"
   }
   ```

9. Print the file, access and expiry. Never print the token, pairing code or
   auth code

Keep secrets off command lines, where `ps` shows them. Hand curl the token, codes
and verifier through files (`-H @file`, `--data-binary @file`,
`--data-urlencode name@file`) in a `mktemp -d` dir that a trap removes.

### mcp call

`codelaunch mcp call METHOD [JSON]` sends one JSON-RPC request,
`{"jsonrpc": "2.0", "id": 1, "method": METHOD, "params": JSON}`, with `JSON`
defaulting to `{}`. In practice `METHOD` is `tools/list` or `tools/call`.

It reads `local.json` and runs one short MCP session:

1. `POST /mcp` with `initialize`: `protocolVersion: "2025-06-18"`,
   `capabilities: {}`, `clientInfo: {name: "codelaunch", version: <version>}`.
   Read `Mcp-Session-Id` from the response headers
2. `POST /mcp` with `notifications/initialized`, plus `Mcp-Session-Id` and
   `MCP-Protocol-Version: 2025-06-18`. Expect 202
3. `POST /mcp` with the request and the same two headers
4. `DELETE /mcp` with the session ID to end it

Every request sends `Authorization: Bearer`, `Content-Type: application/json` and
`Accept: application/json, text/event-stream`, and never `Origin`. Headers come
from the temp header file.

For an SSE reply (`Content-Type: text/event-stream`), take the `data:` lines and
pick the JSON-RPC message with `id` 1, since notifications can come first.
Otherwise parse the body as JSON.

Output stays raw so the helper stays small:

- Print the JSON-RPC `result` as JSON. The agent uses `jq` for the parts it
  wants
- Exit 1 on a JSON-RPC `error`, printing its message, and on `result.isError:
  true` after printing the result
- 401: "the MCP token expired or was revoked. Get a new one with codelaunch mcp
  token"
- No `local.json`: "no MCP token. Set one up with codelaunch mcp token"

`t3_thread_wait` can hold a call for up to 45s, so give the handshake a short
curl timeout and the request step a long one.

If SSE parsing in bash gets ugly, ask before adding a Node helper.

### skill install

- Links `skills/codelaunch-mcp` from the installed package to
  `~/.claude/skills/codelaunch-mcp` and `~/.codex/skills/codelaunch-mcp`, for
  each parent folder that exists
- Replaces an existing link and refuses to touch a real folder at that path
- The link points into the global npm install, so it breaks after a Node version
  switch, same as the `codelaunch` command itself. Rerun it after reinstalling
- Add `skills` to `files` in package.json

## Skill

`skills/codelaunch-mcp/SKILL.md` teaches an agent to drive a CodeWarp or T3
environment through `codelaunch mcp call`. Keep it short like the other skills.
The PoC steps stay in this plan.

- Frontmatter `name: codelaunch-mcp`. The description should trigger on using a
  CodeWarp/T3 environment over MCP through codelaunch: launching, messaging or
  reading threads there with a codelaunch MCP token
- Start with the roles. The agent runs on the client. The server is the machine
  running CodeWarp, which may be this same machine. The client's token comes from
  the server, and `codelaunch mcp call` uses it
- Setup check: `codelaunch mcp call tools/list`. If there's no token, ask the
  user to set one up with `codelaunch mcp token` on this client. Don't run it
  yourself, since it creates a credential
- Find tools and read a schema before the first call. Don't guess arguments:

  ```sh
  codelaunch mcp call tools/list | jq -r '.tools[].name'
  codelaunch mcp call tools/list | jq '.tools[] | select(.name == "t3_thread_launch") | .inputSchema'
  ```

- Call a tool:

  ```sh
  codelaunch mcp call tools/call '{"name": "t3_thread_read", "arguments": {"threadId": "..."}}'
  ```

- Core flow:
  - `t3_project_list` to find a `projectId`, or launch with `scratch: true`
  - `t3_thread_launch` with `title`, `message`, and `projectId` or `scratch`.
    Pass a `clientRequestId` and reuse it on retry, so a lost reply doesn't
    launch twice
  - `t3_thread_wait` (up to 45s per call) or `t3_thread_read` to follow it
  - `t3_thread_send` to message it
  - `t3_thread_list` to find threads
- Tool results come back under `.structuredContent`, or as text in `.content`
- `runtimeMode` can't go above the token's access, which is `auto` by default
- Never read, print or copy the token file, and never echo request headers
- An agent running inside T3 may also have T3's built-in tools. When the user
  asks for this skill, use `codelaunch mcp call` anyway, since the point is
  testing the token path
- Errors: 401 means the token expired or was revoked, so tell the user.
  `capability_denied` means the token's access is too low
- Revoking happens on the server, and only when the user asks, since it ends
  the agent's own access. When this machine is the server, find the session and
  revoke it with the T3 CLI:

  ```sh
  codelaunch -- auth session list --json \
    | jq -r '.[] | select(.subject == "mcp-client" and .client.label == "codelaunch") | .sessionId'
  codelaunch -- auth session revoke <sessionId>
  ```

  Otherwise, or if the user prefers the browser, have them revoke it in the
  server's CodeWarp under Settings → Authorized clients. Then
  `codelaunch mcp call tools/list` fails with the renew hint

## Tests

Extend `npm test` (`node --test`). Same setup as the existing tests: each test
gets a temp `HOME` from `sandbox()` in `test/helpers.mjs`, fakes go first on
`PATH`, and ports are random and free, never 3773.

- Add a fake T3 HTTP server for the OAuth and MCP endpoints, for example
  `test/fakes/t3-http.mjs`, run by the fake `npx serve` in place of its plain TCP
  listener or started by the test. It logs every request (method, path, headers,
  body) to `$FAKE_DIR` for asserts. Its tokens and codes are fake, so logging
  them is fine
- Fake `npx auth pairing create` already returns `PAIRCODE1` and logs its args
- Cases:
  - `mcp token` writes `~/.ssh/codelaunch-mcp/local.json` (dir 700, file 600)
    with the fake token and expiry. Pairing create got the scopes for the level,
    register had no `software_id`, and the decision had `access: "auto"` and the
    pairing code. The verifier sent to `/token` hashes to the challenge. Output
    has no token, pairing code or auth code
  - `--access read-only` and `--access full-access` pick their scopes. A bad
    level exits 2
  - Refuses when nothing listens on the port, and when the well-known endpoint
    404s
  - A refused decision prints its description and writes nothing
  - `mcp call` runs initialize, initialized, the request, then DELETE, with the
    session and protocol headers after initialize. JSON and SSE replies both
    parse, and `result` gets printed. JSON-RPC errors and `isError` exit 1, and
    401 prints the renew hint
  - A missing token file prints the hint
  - `skill install` links into `.claude/skills` and `.codex/skills` when they
    exist, replaces a link, and refuses a real folder
  - `help` lists the new commands
- Smoke test (`npm run test:smoke`, a real server in a sandbox): after
  `start -d`, run `mcp token` and `mcp call tools/list`, and check
  `t3_thread_launch` is listed. That answers the T3 vs CodeWarp question for the
  package the smoke test pins. Launching a thread needs a configured provider,
  so that part stays in the manual PoC

## PoC acceptance

Manual, on the real local CodeWarp. This machine is both server and client:

1. `npm link` in the repo so `codelaunch` runs the branch
2. CodeWarp runs locally (`codelaunch start`, any mode)
3. `codelaunch mcp token`. Settings → Authorized clients shows "codelaunch", and
   `codelaunch -- auth session list` lists it
4. `codelaunch skill install`
5. In a fresh agent session (Claude Code or Codex), using only the skill:
   - Launch a scratch thread with "Reply with exactly: pong"
   - Wait or read until it answers `pong`
   - Send "Reply with exactly: pong 2" to the same thread
   - Read the thread and see both turns
6. In CodeWarp, the thread exists and runs in Auto
7. Ask the agent to revoke the token with the skill's steps. The next
   `codelaunch mcp call tools/list` fails with the renew hint, and the session is
   gone from Settings → Authorized clients
8. `npm test` passes. `npm install -g @albro3459/codelaunch` goes back to the
   release

## Docs and release

- SETUP.md gets an "MCP tokens" section that opens with the server and client
  table, then covers what the token is, where it's stored, 30 days, `auto` by
  default, revoking on the server, and the skill install
- README.md gets one line pointing to it
- Minor version bump in the PR with `npm version minor`. The repo `.npmrc` sets
  `git-tag-version=false`, so it only edits package.json

## Open questions to settle during the work

- Does plain `t3@latest` serve `/oauth/mcp/*`? CodeWarp's `t3code` tracks stable
  T3, so probably yes. The step 2 check and the smoke test settle it. If it
  doesn't, `mcp token` says so and exits
- Does `t3_thread_launch` from an outside client with no `modelSelection` pick
  the default model? If it errors, the skill should tell the agent to pass one,
  with the shape from the tool's schema
- Auto depends on the provider ("Supported providers approve routine actions;
  others still ask"). Note which provider the PoC thread ran on

## Later: Cloudflare

Not part of this PoC. Decided in planning, kept here so the next pass doesn't
redo it:

- Create a Cloudflare Access service token in the dashboard, or with
  `POST /accounts/$ACCT/access/service_tokens` and `"duration": "720h"`.
  Cloudflare generates the Client ID and secret and shows the secret once. The
  scoped API token needs the Access: Service Tokens edit permission
- Add a Service Auth policy with that token to the existing
  `code.gocloudlaunch.com` Access app. No new tunnel, hostname or app, and no
  `/mcp`-only scope. Covering the whole hostname also lets `mcp token` reach
  `/oauth/mcp/*` from another machine. SETUP.md's "No service tokens" line
  changes to match
- Requests send `CF-Access-Client-Id` and `CF-Access-Client-Secret` alongside
  `Authorization: Bearer`. Don't use `read_service_tokens_from_header:
  Authorization`, since that collides with the T3 bearer
- Both tokens last 30 days. Turn on the "Expiring Access Service Token" alert
- `mcp token` gains a remote form, like `--url https://code.gocloudlaunch.com`,
  run on the client with a pairing code from CodeWarp's "Create pairing link"
  (Settings → Authorized clients) read from a prompt, and the CF headers on
  every request. The token file gains the CF credentials or a path to them
- Several hosts bring back a name for each token file, and a matching option on
  `mcp call`
- A client on another machine can't run the server's T3 CLI. It can revoke its own
  token with `POST /oauth/mcp/revoke` (form-encoded `token`, RFC 7009, 200 even
  for an unknown token) plus the CF headers. Add that to the skill then, without
  printing the token
- Check SSE through the tunnel. Subscription streams send keepalives every 15s
  (Effect's MCP transport), and `t3_thread_wait` caps at 45s, both under
  Cloudflare's reported ~100s idle cutoff
- Turn on strict service token authentication. It's org-wide and returns
  401/403 instead of a login redirect
