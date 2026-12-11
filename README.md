# CodeLaunch

CodeLaunch runs T3 Code or CodeWarp on macOS and keeps the Mac awake while the
server runs.

- **T3 Connect** is the default. Open your server in the hosted web app at
  [app.t3.codes](https://app.t3.codes) or in the T3 Code iOS app.
- **Custom mode** serves the web interface from your Mac. Use localhost, enable
  LAN and VPN access with `T3_BIND=all`, or add Cloudflare Tunnel + Access.
  Cloudflare and direct access can run together. T3 Connect can still deliver
  mobile notifications.

The bundled MCP client gives agents on macOS and Linux read-only access to a
T3 Code or CodeWarp server. With the bundled skill, agents can send you draft
links. Open a link to review the prompt and approve it by pressing Send.

[Quick setup](QUICK-SETUP.md) · [Configuration and command reference](SETUP.md) · [Recorded tool versions](TOOL-VERSIONS.md)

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

## Install

**macOS** supports the full CLI, including server management and the MCP client.
**Linux** supports the MCP client, including skill installation. Server commands
require macOS.

Use the same npm package on both platforms. The MCP client needs Node 22 or newer,
Bash, `curl`, `jq`, and `openssl`. See the [Linux setup](SETUP.md#linux-client).

```bash
npm install -g @albro3459/codelaunch
```

On the server Mac, run `codelaunch server setup` to create `~/.codelaunch/.env`.
Fill it in, then run `codelaunch server start`. Use `codelaunch server --help`
for server commands. See [MCP tokens](SETUP.md#mcp-tokens) to pair a client and
install the skill for reading threads and preparing draft links.

To update, run `npm install -g @albro3459/codelaunch@latest`. Host commands go
under `server`, and skill installation goes under `mcp skill`.

After updating, run `codelaunch mcp skill install --agents` so Claude Code and
Codex share one copy of the skill. See [Use the connection](SETUP.md#use-the-connection)
to install for one agent or with `--manual-only`.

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
