---
name: codelaunch-mcp
description: Read and follow CodeWarp or T3 Code threads through CodeLaunch's read-only MCP connection, or prepare draft links for the user to send.
disable-model-invocation: true
---

# CodeLaunch MCP

## Select the server

Use `codelaunch mcp call --url URL` for this skill. The client runs on macOS and
Linux. Server commands run on macOS. Use the origin the user selected, or ask
which server to use. The user can copy the origin from `codelaunch mcp token`
output.

Keep the same scheme, hostname, and port for pairing and calls. Pair again when
the origin changes. `localhost`, `127.0.0.1`, and any other names for the same
server have separate credentials. For a server on this Mac, use
`http://127.0.0.1:<port>` from `codelaunch server status`. `0.0.0.0` is a bind
address.
Use the public HTTPS hostname for Cloudflare Access. Direct LAN, VPN, or Tailscale
connections require `--direct` when redeeming a code. Direct connections skip
Cloudflare Access, and plain HTTP sends credentials unencrypted. Use those
connections only on a trusted network.

## Discover and call tools

Set `server_url` to the selected origin. Start with `tools/list` and read each
tool's input schema before its first call.

```sh
codelaunch mcp call --url "$server_url" tools/list | jq -r '.tools[].name'
codelaunch mcp call --url "$server_url" tools/list \
  | jq '.tools[] | select(.name == "t3_thread_read") | .inputSchema'
codelaunch mcp call --url "$server_url" tools/call \
  '{"name": "t3_thread_read", "arguments": {"threadId": "THREAD_ID"}}'
```

Read tool output in `.structuredContent` or in the text blocks under `.content`.

- Use `t3_project_list` and `t3_thread_list` to find a project or thread.
- Use `t3_thread_read` to read the target thread, including threads running in
  Auto. Use `t3_thread_wait` to follow a run. Each wait takes up to 45 seconds.

## Prepare a draft

For a new thread, use `<origin>/new?prompt=<encoded prompt>`. Add
`&repo=<encoded owner/name>` to select a project by its GitHub repository, or
omit it for a scratch thread. Use `provider` and `model` only when the user has
selected them.

For a follow-up, use the target thread's `thread.link` from `t3_thread_read`
on the selected server. Parse it as an HTTP(S) URL and verify that the original
path is exactly `/threads/<environmentId>/<threadId>`, with two nonempty ID
segments and valid percent escapes. Reject literal or percent-encoded dot
segments. Verify that the decoded thread ID matches the thread you read.
Discard the link's origin, query, and fragment. Use the original encoded path
on the selected origin and append `?prompt=<encoded prompt>`. If the link is
missing or invalid, give the user the draft text to paste into the thread.

Encode each query value separately with jq's `@uri`. For example, set `prompt`
to the draft text and encode it with `jq -nr --arg prompt "$prompt" '$prompt | @uri'`.
Keep prompts within 8,000 characters before encoding and keep secrets out of
draft URLs. The app strips hidden characters and reports how many it removed.
If the entire draft is numeric or parses as JSON, give the user paste-ready
text. The app's router can change the spelling or formatting of those values.

Give the user the draft URL. It fills the composer. The user reviews the prompt,
chooses Auto, and sends it. Once they send, use `t3_thread_wait` and
`t3_thread_read` to follow the run if requested. For a new thread, find it with
`t3_thread_list` or ask the user for its link if it is ambiguous.

## Set up or renew access

Ask the user to run `codelaunch server mcp pair` on the server, then
`codelaunch mcp token --url URL [--direct]` on the client. The server command
prints only a one-use, read-only pairing code that expires in two minutes. The
client reads the code from a hidden prompt or from stdin.
For renewal, keep the connection's original mode, including `--direct` when used.

Use the CLI's error to identify the credential. A missing saved connection or a
401 with a Bearer challenge calls for a new T3 MCP token. An Access redirect or
an Access 401/403 without a Bearer challenge calls for checking the Cloudflare
service token and its Service Auth policy. Renewal reuses saved Cloudflare
credentials when Access accepts them. Otherwise the CLI prompts for the client
ID and secret. For noninteractive setup, the user can set
`CODELAUNCH_MCP_CLOUDFLARE_CREDENTIALS_FILE` to the path of an owner-only JSON
file with `clientId` and `clientSecret` fields.
Leave credential files, prompts, and headers to the user and CodeLaunch. Keep
pairing codes, bearer tokens, client IDs, and secrets out of environment
variables, chat, command arguments, and the agent's context.

## Revoke access

Revoke a token only when the user asks. This ends that client's session. On the
server, list the matching sessions and identify the one the user wants revoked.
Several can share the same label after renewal. Use the issue and expiry times
or ask the user to identify the session if it is ambiguous.

```sh
codelaunch server -- auth session list --json \
  | jq '.[] | select(.subject == "mcp-client" and .client.label == "codelaunch") | {sessionId, issuedAt, expiresAt}'
codelaunch server -- auth session revoke SESSION_ID
```

Use the actual session ID in place of `SESSION_ID`. Check for `Revoked session`
in the CLI output. If the server is elsewhere or the user prefers the browser,
have them revoke the client under **Settings → Sharing & access → Authorized
clients** on the server. After revoking the active client's token,
`codelaunch mcp call --url URL tools/list` fails with the renewal hint. Cloudflare
access is separate. Revoke the Cloudflare service token in Zero Trust or remove
it from the app's Service Auth policy when the user asks to end that access.
