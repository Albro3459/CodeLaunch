# CodeLaunch

Run T3 Code or CodeWarp on a Mac and give agents read-only access to its MCP
tools from macOS or Linux. `codelaunch server start` keeps the Mac awake and
starts the backend. The default mode uses T3 Connect for browser and iOS access.

In custom mode, use localhost, allow LAN and VPN access with `T3_BIND=all`, or
add Cloudflare Tunnel + Access. Custom mode can also publish mobile notifications
through T3 Connect.

[Quick setup](QUICK-SETUP.md) · [Configuration and command reference](SETUP.md) · [Recorded tool versions](TOOL-VERSIONS.md)

## Install

Use the same npm package on macOS and Linux. The MCP client needs Node 22 or
newer, Bash, `curl`, `jq`, and `openssl`. See the [Linux setup](SETUP.md#linux-client).

```bash
npm install -g @albro3459/codelaunch
```

On the server Mac, run `codelaunch server setup` to create `~/.codelaunch/.env`.
Fill it in, then run `codelaunch server start`. Use `codelaunch server --help`
for server commands. See [MCP tokens](SETUP.md#mcp-tokens) to pair a client and
install the skill for reading threads and preparing draft links.

To update, run `npm install -g @albro3459/codelaunch@latest`. Starting with 1.2,
host commands go under `server`, and skill installation goes under `mcp skill`.

**Run `codelaunch server stop` and `codelaunch server restart` outside T3**, like in Terminal or
over SSH. A T3 agent or T3's own terminal runs under the server, so it stops along
with T3, and restart never brings T3 back.

## Development

- `npm test` runs the functional tests with fake T3 commands and loopback MCP
  servers. Host lifecycle tests run on macOS
- `npm run test:smoke` starts a real T3 server in a sandbox with its own home and
  port, pinned to the version the live server runs, and checks the live server is
  still up afterward
- `./bin/codelaunch` runs the repo's code without installing it
- `npm link` points the global `codelaunch` at the repo to try changes for real.
  `npm install -g @albro3459/codelaunch` goes back to the release

To release, bump the version in the PR with `npm version patch|minor|major`, which
skips the git tag. After it merges, run `npm run deploy` from an up-to-date `main`.
It runs the tests first.

## T3 Code remote control screenshots

<table>
  <tr>
    <th align="center">Desktop</th>
    <th align="center">Mobile</th>
  </tr>
  <tr>
    <td align="center" valign="top">
      <img
        src="docs/images/codelaunch-desktop.webp"
        alt="T3 Code in a desktop browser"
        width="650"
      />
    </td>
    <td align="center" valign="top">
      <img
        src="docs/images/codelaunch-mobile.webp"
        alt="T3 Code on mobile"
        width="218"
      />
    </td>
  </tr>
</table>
