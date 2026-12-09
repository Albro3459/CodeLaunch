---
name: codelaunch-mcp
description: Launch, message, or read threads in a CodeWarp or T3 Code environment over MCP using a CodeLaunch MCP token.
---

# CodeLaunch MCP

The agent runs on the client. The server runs CodeWarp or T3 Code and issues
the token that `codelaunch mcp call` uses on the client. The current setup runs
both roles on the same machine over loopback. When the user asks for this skill,
use `codelaunch mcp call` even if T3's built-in tools are available.

## Discover and call tools

Start with `tools/list` to check access and read each tool's input schema before
its first call.

```sh
codelaunch mcp call tools/list | jq -r '.tools[].name'
codelaunch mcp call tools/list | jq '.tools[] | select(.name == "t3_thread_launch") | .inputSchema'
codelaunch mcp call tools/call '{"name": "t3_thread_read", "arguments": {"threadId": "THREAD_ID"}}'
```

Read tool output in `.structuredContent` or in the text blocks under `.content`.
If the token is missing or the server returns 401, ask the user to run
`codelaunch mcp token` on the client. A 401 means the token expired or was
revoked. Leave the token file and request headers to CodeLaunch. Never read,
print, or copy the file or echo the headers.

## Work with threads

- Use `t3_project_list` to find a `projectId`. Use `scratch: true` for a thread
  without a project.
- Launch with `t3_thread_launch`, passing `title`, `message`, and either
  `projectId` or `scratch`. Give each launch a `clientRequestId` and reuse it
  when retrying that launch with the same token.
- If the server asks for `modelSelection`, use `orchestrator_capabilities` to
  find the available providers and models. Follow the launch schema.
- `runtimeMode` is capped by the token's access (`auto` by default). Request
  `runtimeMode: "auto"` when the user wants Auto and the provider supports it.
  If you get `capability_denied`, check whether the token grants the requested
  operation and runtime mode.
- Use `t3_thread_list` to find existing threads, `t3_thread_send` to message a
  thread, and `t3_thread_read` or `t3_thread_wait` to follow it. A wait can take
  up to 45 seconds per call. Use a `clientRequestId` for sends too. If a send
  loses its reply, check the thread and reuse the same ID for any retry.

Keep tool calls and thread prompts within the user's authorized scope,
including any external actions requested in a prompt.

## Revoke access

Revoke a token only when the user asks. This ends that client's access. On the
server, list the matching sessions and identify the one the user wants revoked.
Several can share the same label after renewal. Use the issue and expiry times
or ask the user to identify the session if it is ambiguous.

```sh
codelaunch -- auth session list --json \
  | jq '.[] | select(.subject == "mcp-client" and .client.label == "codelaunch") | {sessionId, issuedAt, expiresAt}'
codelaunch -- auth session revoke SESSION_ID
```

Use the actual session ID in place of `SESSION_ID`. Check for `Revoked session`
in the CLI output. If the server is elsewhere or the user prefers the browser,
have them revoke the client under **Settings → Sharing & access → Authorized
clients** on the server. After revoking the active client's token,
`codelaunch mcp call tools/list` fails with the renewal hint.
