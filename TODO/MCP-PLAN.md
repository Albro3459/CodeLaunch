# CodeLaunch MCP token plan

An agent on one machine drives CodeWarp (or T3 Code) through the server's `/mcp`
endpoint with its own token. This first pass is a local PoC: mint the token on
the machine running the backend, call `/mcp` on `127.0.0.1`, and prove an agent
can launch a thread, message it, and read it. Cloudflare comes after the PoC
works.

No CodeWarp code change. Everything goes through the MCP OAuth endpoints the T3
server already serves.

## Decided (do not reopen)

- No CodeWarp change. `mcp token` scripts the server's own MCP OAuth flow with a
  pairing code from the T3 CLI
- Access level `auto` by default, so threads the agent launches can run in Auto.
  `codelaunch -- auth session issue --subject mcp-client` can't do this: those
  tokens have no runtime mode ceiling, so they fall back to Supervised
- Token lifetime is the server's fixed 30 days (`MCP_CLIENT_SESSION_TTL`). No
  refresh token, so rerun `mcp token` to renew
- Tokens live in `~/.ssh/codelaunch-mcp/`, dir 700, files 600
- The MCP client lives in the CLI as `codelaunch mcp ...`, in bash like the rest
- The skill lives in this repo under `skills/`, and `codelaunch skill install`
  links it into the agents' skill folders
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
  - `POST /oauth/mcp/revoke`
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
codelaunch mcp token  [--name NAME] [--access LEVEL]
codelaunch mcp tools  [TOOL] [--name NAME]
codelaunch mcp call   TOOL [JSON] [--name NAME]
codelaunch mcp revoke [--name NAME]
codelaunch skill install
```

- `NAME` defaults to `local`. It names the token file, and later the remote host
- `LEVEL` defaults to `auto`. Anything outside the five levels exits 2
- `mcp` goes in `lib/mcp.sh`. `skill install` is small, so it lives in
  `bin/codelaunch` like `setup` and `logs`

### mcp token

Runs on the machine with the backend. Works in every mode since it only talks to
loopback.

1. Base URL is `http://127.0.0.1:${T3_PORT:-3773}`, the same default `status`
   uses. Refuse when nothing listens there, with the same `lsof` check as `pair`
2. `GET /.well-known/oauth-authorization-server`. If that fails, or its
   `token_endpoint` isn't `<base>/oauth/mcp/token`, exit 1 with something like
   "this T3 build doesn't serve MCP tokens". This is the T3 Code vs CodeWarp
   check (see Open questions)
3. Mint a pairing code:
   `t3_cli auth pairing create --ttl 2m --label "codelaunch mcp NAME" --scope ... --json`,
   one `--scope` per scope from the table, then read `.credential`
4. Register: `POST /oauth/mcp/register` with
   `{"client_name": "codelaunch NAME", "redirect_uris": ["http://127.0.0.1/codelaunch-mcp"]}`,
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
7. Exchange: `POST /oauth/mcp/token`, form-encoded, with `grant_type=authorization_code`,
   `code`, `redirect_uri`, `client_id`, `code_verifier` and `resource`. It returns
   `access_token`, `expires_in` and `scope`
8. Write `~/.ssh/codelaunch-mcp/NAME.json` under `umask 077`, so it's never
   readable by others, even for a moment:

   ```json
   {
     "url": "http://127.0.0.1:3773",
     "token": "<access_token>",
     "access": "auto",
     "label": "codelaunch local",
     "expiresAt": "2027-01-07T18:00:00Z"
   }
   ```

   When NAME.json already exists, revoke its token first (best effort), so
   replaced tokens don't pile up in Authorized clients
9. Print the name, file, access and expiry. Never print the token, pairing code
   or auth code

Keep secrets off command lines, where `ps` shows them. Hand curl the token, codes
and verifier through files (`-H @file`, `--data-binary @file`,
`--data-urlencode name@file`) in a `mktemp -d` dir that a trap removes.

### mcp tools and mcp call

Read NAME.json. Each run is one short MCP session:

1. `POST /mcp` with `initialize`: `protocolVersion: "2025-06-18"`,
   `capabilities: {}`, `clientInfo: {name: "codelaunch", version: <version>}`.
   Read `Mcp-Session-Id` from the response headers
2. `POST /mcp` with `notifications/initialized`, plus `Mcp-Session-Id` and
   `MCP-Protocol-Version: 2025-06-18`. Expect 202
3. `POST /mcp` with the real request (`tools/list` or `tools/call`) and the same
   two headers
4. `DELETE /mcp` with the session ID to end it

Every request sends `Authorization: Bearer`, `Content-Type: application/json` and
`Accept: application/json, text/event-stream`, and never `Origin`. Headers come
from the temp header file.

For an SSE reply (`Content-Type: text/event-stream`), take the `data:` lines and
pick the JSON-RPC message whose `id` matches, since notifications can come
first. Otherwise parse the body as JSON. Stay in bash and jq. If SSE parsing in
bash gets ugly, ask before adding a Node helper, since CLI-PLAN keeps the code
bash.

Output:

- `mcp tools`: one line per tool, the name and the first line of its description
- `mcp tools TOOL`: that tool's full `inputSchema` as JSON, so an agent can
  build arguments
- `mcp call TOOL [JSON]`: JSON defaults to `{}`. Print `structuredContent` as
  JSON when it's there, otherwise the `text` parts of `content`. Exit 1 with the
  message on a JSON-RPC `error` or `isError: true`
- 401: "the NAME token expired or was revoked. Run codelaunch mcp token on the
  machine running T3"
- No NAME.json: "no MCP token named NAME. Run codelaunch mcp token on the
  machine running T3"

`t3_thread_wait` can hold a call for up to 45s, so give the handshake a short
curl timeout and the call step a long one.

### mcp revoke

`POST /oauth/mcp/revoke`, form-encoded, with `token`. Per RFC 7009 it returns
200 even for an unknown token. Then delete NAME.json. Afterward
`codelaunch -- auth session list` no longer shows it.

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
environment through `codelaunch mcp`. Keep it short like the other skills. The
PoC steps stay in this plan.

- Frontmatter `name: codelaunch-mcp`. The description should trigger on using a
  CodeWarp/T3 environment over MCP through codelaunch: launching, messaging or
  reading threads there with a codelaunch MCP token
- Setup check: run `codelaunch mcp tools`. If there's no token, ask the user to
  run `codelaunch mcp token` on the machine running T3. Don't mint one yourself,
  since it creates a credential
- Read a tool's schema with `codelaunch mcp tools TOOL` before calling it the
  first time. Don't guess arguments
- Core flow:
  - `t3_project_list` to find a `projectId`, or launch with `scratch: true`
  - `t3_thread_launch` with `title`, `message`, and `projectId` or `scratch`.
    Pass a `clientRequestId` and reuse it on retry, so a lost reply doesn't
    launch twice
  - `t3_thread_wait` (up to 45s per call) or `t3_thread_read` to follow it
  - `t3_thread_send` to message it
  - `t3_thread_list` to find threads
- Pass arguments as one JSON string in single quotes
- `runtimeMode` can't go above the token's access, which is `auto` by default
- Never read, print or copy the token file, and never echo request headers
- An agent running inside T3 may also have T3's built-in tools. When the user
  asks for this skill, use `codelaunch mcp` anyway, since the point is testing
  the token path
- Errors: 401 means the token expired or was revoked, so tell the user.
  `capability_denied` means the token's access is too low

## Tests

Extend `npm test`, with the same rules as CLI-PLAN: temp `HOME`, fakes first on
`PATH`, random free port, never 3773.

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
  - `mcp call` runs initialize, initialized, tools/call, then DELETE, with the
    session and protocol headers after initialize. JSON and SSE replies both
    parse, `structuredContent` gets printed, `isError` and JSON-RPC errors exit
    1, and 401 prints the renew hint
  - `mcp tools` lists names, and `mcp tools TOOL` prints the schema
  - `mcp revoke` posts the token and deletes the file
  - A missing token file prints the hint
  - `skill install` links into `.claude/skills` and `.codex/skills` when they
    exist, replaces a link, and refuses a real folder
  - `help` lists the new commands
- Smoke test (`npm run test:smoke`, a real server in a sandbox): after
  `start -d`, run `mcp token` and `mcp tools` and check `t3_thread_launch` is
  listed. That answers the T3 vs CodeWarp question for the package the smoke
  test pins. Launching a thread needs a configured provider, so that part stays
  in the manual PoC

## PoC acceptance

Manual, on the real local CodeWarp:

1. `npm link` in the repo so `codelaunch` runs the branch
2. CodeWarp runs locally (`codelaunch start`, any mode)
3. `codelaunch mcp token`. Settings → Authorized clients shows
   "codelaunch local", and `codelaunch -- auth session list` lists it
4. `codelaunch skill install`
5. In a fresh agent session (Claude Code or Codex), using only the skill:
   - Launch a scratch thread with "Reply with exactly: pong"
   - Wait or read until it answers `pong`
   - Send "Reply with exactly: pong 2" to the same thread
   - Read the thread and see both turns
6. In CodeWarp, the thread exists and runs in Auto
7. `codelaunch mcp revoke`. The next `codelaunch mcp tools` fails with the renew
   hint
8. `npm test` passes. `npm install -g @albro3459/codelaunch` goes back to the
   release

## Docs

- `codelaunch help` lists the five new commands
- SETUP.md gets an "MCP tokens" section: what the token is, where it's stored,
  30 days, `auto` by default, how to revoke, and the skill install
- README.md gets one line pointing to it
- Minor version bump (`npm version minor`) in the PR, per CLI-PLAN

## Open questions to settle during the work

- Does plain `t3@latest` serve `/oauth/mcp/*`? CodeWarp's `t3code` tracks stable
  T3, so probably yes. The step 2 check and the smoke test settle it. If it
  doesn't, `mcp token` says so and exits
- Does `t3_thread_launch` from an outside client with no `modelSelection` pick
  the default model? If it errors, the skill should tell the agent to pass one,
  with the shape from `codelaunch mcp tools t3_thread_launch`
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
- `mcp token --url https://code.gocloudlaunch.com` from another machine, with a
  pairing code from CodeWarp's "Create pairing link" (Settings → Authorized
  clients) read from a prompt instead of the T3 CLI, and the CF headers on every
  request. NAME.json gains the CF credentials or a path to them
- Check SSE through the tunnel. Subscription streams send keepalives every 15s
  (Effect's MCP transport), and `t3_thread_wait` caps at 45s, both under
  Cloudflare's reported ~100s idle cutoff
- Turn on strict service token authentication. It's org-wide and returns
  401/403 instead of a login redirect
