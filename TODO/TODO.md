# TODO

## Open

- [ ] Local MCP tokens and agent skill in PR #3. Plan in [MCP-PLAN.md](MCP-PLAN.md).
- [ ] MCP over Cloudflare for remote agents. Draft in
  [MCP-CLOUDFLARE-PLAN.md](MCP-CLOUDFLARE-PLAN.md).

## Recurring

- [ ] After a `t3-code` cask auto-update: re-check the version, that the backend
  still binds on the configured host and port. In connect mode, re-check that `t3 connect`'s
  login/link/unlink subcommands and the `authenticated`, `desired`, and `linkMode`
  fields of `connect status --json` still behave the way `codelaunch start` expects.
- [ ] Audit remote access occasionally: `t3 auth session list` /
  `t3 auth pairing list`, revoke anything stale. Skim the Cloudflare Access
  logs too.
- [ ] Keep the T3 example settings in sync with the live config.

## Settled (do not reopen)

- The `a42e4ef` T3 Connect review is closed: five fixes applied, both open
  questions decided. `codelaunch restart` is meant to mint a fresh token and show the
  QR in custom mode.
- MFA is the Cloudflare account's own 2FA via the built-in Cloudflare IdP
  (restricted to account members, pinned to one email). No Independent MFA, no
  OTP. Tested: a different Cloudflare account is refused.
- T3 Desktop **Network access** stays "Limited to this machine". The tunnel
  connects over loopback and pairing tokens come from the CLI.
- Always-on = plugged in + `caffeinate -dims` + Remote Login + Wake for network
  access (see QUICK-SETUP.md). Tested: survives lock and lid close on power.
