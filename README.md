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

## Screenshots + Remote Control Demo

#### T3 Code Remote Control

<table>
  <tr>
    <th align="center">Desktop</th>
    <th align="center">Mobile</th>
  </tr>
  <tr>
    <td align="center" valign="top">
      <img
        src="https://github.com/user-attachments/assets/f3b13d12-4650-4609-be0e-618bef6e66ed"
        alt="T3 Code in the Browser"
        width="650"
      />
    </td>
    <td align="center" valign="top">
      <img
        src="https://github.com/user-attachments/assets/590268ab-e354-4a6c-9214-0ae50869f120"
        alt="T3 Code on mobile"
        width="218"
      />
    </td>
  </tr>
</table>

#### Mobile Demo

<table align="center">
  <tr>
    <td align="center">
      <video
        src="https://github.com/user-attachments/assets/32ff7ce2-fc4a-4eee-9fe8-e6e83ab5655e"
        width="220"
        controls
      ></video>
    </td>
  </tr>
</table>
