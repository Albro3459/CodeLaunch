# CodeLaunch

Start, stop, pair, and restart T3 Code or CodeWarp on a Mac with one `codelaunch`
command. `codelaunch start` keeps the Mac awake and starts the backend. The default
mode uses T3 Connect for remote access. Sign in from the browser or iOS app to
reach the environment.

In custom mode, use localhost, allow LAN and VPN access with `T3_BIND=all`, or
add Cloudflare Tunnel + Access. Custom mode can also publish mobile notifications
through T3 Connect.

[Quick setup](QUICK-SETUP.md) · [Configuration and command reference](SETUP.md) · [Recorded tool versions](TOOL-VERSIONS.md)

## Install

Requires macOS, Node with npm, and `jq`.

```bash
npm install -g @albro3459/codelaunch
codelaunch setup
```

`codelaunch setup` creates `~/.codelaunch/.env` from `.env.example`. Fill it in,
then run `codelaunch start`. `codelaunch help` lists every command. Coming from the
old scripts, move the repo config instead: `mv .env ~/.codelaunch/.env`.

To update, run `npm install -g @albro3459/codelaunch@latest`.

To let a local or remote agent read threads and prepare draft links, see [MCP tokens](SETUP.md#mcp-tokens).

**Run `codelaunch stop` and `codelaunch restart` outside T3**, like in Terminal or
over SSH. A T3 agent or T3's own terminal runs under the server, so it stops along
with T3, and restart never brings T3 back.

## Development

- `npm test` runs the functional tests against a fake T3 server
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
