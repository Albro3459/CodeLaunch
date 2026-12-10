# Support the CodeLaunch MCP client on Linux

[Issue #8](https://github.com/Albro3459/CodeLaunch/issues/8) builds on
[PR #9](https://github.com/Albro3459/CodeLaunch/pull/9). An agent on Linux
should be able to install CodeLaunch from npm, redeem a read-only pairing
code from an existing server, and use the bundled skill to read threads and
prepare drafts for the user to send.

## Command layout

| Command | Job | Supported platforms |
| --- | --- | --- |
| `codelaunch help`, `codelaunch version` | Show available commands and the installed version | macOS and Linux |
| `codelaunch mcp token --url URL [--direct]` | Redeem a pairing code and save a read-only credential for the origin | macOS and Linux |
| `codelaunch mcp call --url URL METHOD [JSON]` | Call the server's MCP endpoint | macOS and Linux |
| `codelaunch mcp skill install [--codex] [--claude] [--manual-only]` | Link the bundled MCP skill into Codex or Claude Code | macOS and Linux |
| `codelaunch server start`, `stop`, `restart`, `status`, `logs`, `setup`, `publish` | Manage the local T3 Code or CodeWarp instance | macOS |
| `codelaunch server pair` | Mint a browser or app pairing code | macOS |
| `codelaunch server mcp pair` | Mint a one-use, two-minute MCP code scoped to `orchestration:read` | macOS |
| `codelaunch server -- <args>` | Run the configured T3 CLI, including local MCP session listing and revocation | macOS |

## Implementation

- [ ] Keep one Bash CLI in `@albro3459/codelaunch`. Set `os` to `darwin`
  and `linux` with no `cpu` field, and require Node 22 or newer in
  `engines` (Node 20 reached end of life in April 2026). Ship both command
  groups and the bundled skill in one package and release. The install has
  no lifecycle hooks for fetching or registering plugins.
- [ ] Give `server` and `mcp` separate dispatch paths and help. Load host
  config and process helpers only when running a server command. `help`,
  `version`, and MCP client commands work without sourcing the host `.env`
  or creating host runtime directories.
- [ ] Gate every `server` entry point on macOS (`uname -s`) before it can
  load host code. Skip the architecture check since T3 already requires
  Apple Silicon. Root help on Linux lists the client commands and explains
  that server commands require macOS. An explicit server invocation on
  Linux prints that requirement to stderr and exits with a nonzero status.
  `mcp --help` lists client commands on both platforms. `server --help`
  lists host commands on macOS.
- [ ] Cut over to the new command paths in one release. Remove the old
  top-level host commands and `--`, `mcp pair`, and `skill install`. They
  fail with the normal usage error. Update calls, help, examples, errors,
  and the skill to use the new paths. Release as a minor version, like
  1.2.0 or the next one after #9.
- [ ] Port the MCP client's platform-specific checks. Keep the origin hash
  and saved credential format compatible with existing installs. All three
  checks below fail closed on Linux today.
  - `shasum` comes from Perl and may be missing. Hash the origin in the
    existing `node -e` origin parser with `crypto.createHash("sha256")`,
    which gives the same hex
  - `stat -f '%Lp'` is BSD syntax for printing the permission bits. GNU
    `stat -f` describes the filesystem instead, so on Linux `%Lp` is read
    as a file name and the check fails. Use `stat -c '%a'` on Linux
  - GNU `ls` has no `-e` for listing ACLs. Keep `ls -lde` on macOS, since
    macOS shows `@` in place of `+` when a file has both extended
    attributes and an ACL. On Linux, check for `+` after the mode in
    `ls -ld`, which needs no `acl` package
  - Check owner-only access before reading or writing credentials,
    including the staging file and directory. Cover ACLs, symlinks, and
    atomic renewal on the filesystems used for verification
- [ ] Keep the read-only pairing and tool call flow on both platforms.
  Support trusted direct connections and HTTPS through Cloudflare Access.
  Take pairing codes and Cloudflare values through the existing private
  inputs. Supply only the credential file path through
  `CODELAUNCH_MCP_CLOUDFLARE_CREDENTIALS_FILE` for noninteractive
  Cloudflare pairing. Keep `--noproxy '*'` so credentials only go to the
  URL's host.
- [ ] `mcp skill install` links `codelaunch-mcp` into `~/.claude/skills`
  with `--claude` and `~/.codex/skills` with `--codex`. With neither
  selector, use each of `~/.claude` and `~/.codex` that exists. Create a
  missing `skills` folder, but never create `~/.claude` or `~/.codex`. An
  explicit selector fails when its home is missing.
- [ ] Replace an existing link at the destination, including one from
  another Node version or the other mode. Refuse a real folder or file
  there, since that's the user's own skill. Resolve real paths first. When
  both `skills` folders lead to the same place through a symlink, install
  once.
- [ ] Ship two skill folders, both named `codelaunch-mcp` to match the
  skill's `name`: `skills/codelaunch-mcp/` for automatic discovery and
  `skills/manual/codelaunch-mcp/` for `--manual-only`. The manual-only
  folder matches the default except for `disable-model-invocation: true`
  in `SKILL.md` for Claude Code and `policy.allow_implicit_invocation:
  false` in `agents/openai.yaml` for Codex. Add a test that fails when the
  two drift apart.
- [ ] Install the link flat as `<skills>/codelaunch-mcp`, since neither
  agent documents finding nested skills. Future skills go next to it as
  `codelaunch-<name>`. Links pick up each CLI upgrade and break after
  switching Node versions or uninstalling. Rerun the install then.
- [ ] Update the README, setup and quick setup guides, and bundled MCP
  skill. Show the same npm install on both platforms and label which
  machine runs each command. Keep user review and submission of drafts in
  the skill workflow. For Linux, document:
  - Dependencies: `bash`, `curl`, `jq`, `openssl`, and Node 22 or newer.
    Ubuntu 24.04's apt Node is 18, so install Node with NodeSource or nvm
  - `npm install -g` with a system Node needs `sudo` or a user prefix
  - The client ignores proxy settings and needs a direct connection
  - Tested on Ubuntu 24.04 arm64. It should work on Ubuntu 26.04 and x64,
    which are untested

Linux host lifecycle support and any Node or TypeScript migration are follow-ups.

## Verification

- [ ] Pack the npm release and install the tarball in a temporary prefix on
  macOS. Check the actual `codelaunch` entry point, `version`, help, and
  that the old command paths fail.
- [ ] On the Mac, verify each skill destination, the default selection,
  replacing an existing link, refusing a real folder, and a shared folder
  reached through a symlink. Check that
  `--manual-only` removes the skill from automatic discovery and leaves
  `/codelaunch-mcp` in Claude Code and `$codelaunch-mcp` in Codex available
  for explicit invocation. Skip skill installation on Linux, where `mkdir`
  and `ln` behave the same.
- [ ] Run the existing macOS functional suite and the isolated server smoke
  test, including the start and restart pairing behavior from PR #9. On
  Linux, run the client tests with Node 22 or newer and skip the server
  tests. Give the ACL test a Linux variant with `setfacl -d -m`, the Linux
  form of inherited access. Add Linux client coverage to the existing
  direct and HTTPS transport tests with fake credentials.
- [ ] On the Linux VM, run `help` and `version`. Check that server commands
  like `server status` fail before invoking host tools or reading host
  config, that the old command paths fail, and that the client works with
  no `~/.codelaunch` in its home.
- [ ] Run the live tests in this order. Pair through a pipe so the code
  stays out of the agent's context:
  `codelaunch server mcp pair | ssh VM 'codelaunch mcp token --url URL [--direct]'`.
  Use temporary client storage.
  1. Direct: run a sandbox server on the brodsky Mac on its own port and
     reach it from the VM over CloudGateway Mesh. Install the CloudGateway
     Linux CLI on the VM and have the user authorize it with the code it
     prints. Fall back to an SSH reverse tunnel from the Mac plus a hosts
     alias on the VM. Redeem a code with `--direct`, then list and read
     threads. Get this fully working before HTTPS.
  2. HTTPS: ask the user to confirm they're ready to approve draft links
     first. Go through Cloudflare to the brodsky Mac's own CodeWarp. Reuse
     the service token at `~/.ssh/Cloudflare/code-mcp.json` on the brodsky
     Mac. Confirm the path, and that its keys are `clientId` and
     `clientSecret` with `jq keys`, without printing values. Copy it with
     `ssh VM 'umask 077; cat > FILE' < ~/.ssh/Cloudflare/code-mcp.json` and
     point `CODELAUNCH_MCP_CLOUDFLARE_CREDENTIALS_FILE` at it. Redeem a
     code, then list and read threads.
  3. Over HTTPS, try to send "hello 1" directly through MCP and confirm
     CodeWarp rejects the write with the read-only token. Then give the
     user a new-thread draft link with "hello 1". After the user sends it
     and it runs, give a follow-up draft link with "hello 2" in the same
     thread. Follow both runs with `t3_thread_wait` and `t3_thread_read`.
  4. Revoke the test MCP sessions and clear temporary credentials.

## OCI test VM

Run this only when the user explicitly asks. Use the CloudGateway
`Frontend/Linux/test-vm` setup as the reference. Its Chicago runs covered
Ubuntu 24.04 and verified teardown with follow-up OCI reads.

- [ ] Keep CodeLaunch test Terraform and its state separate from the
  CloudGateway and production stacks. Launch one VM in Chicago
  (`us-chicago-1`). Pass the exact approved compartment and subnet OCIDs as
  inputs. Use the existing network as a reference only. Review the create
  plan for a single new test instance without edits to existing resources.
- [ ] Use Ubuntu 24.04 LTS. Check home-region eligibility, available
  capacity, and room for the default 50 GB boot volume before applying.
  Try shapes in this order:
  1. `VM.Standard.A1.Flex` (arm64) at 1 OCPU and 1 GB. Always Free covers
     3,000 OCPU-hours and 18,000 GB-hours a month across the tenancy,
     shared with CloudGateway
  2. `VM.Standard.E2.1.Micro` (amd64), Always Free when offered
  3. `VM.Standard.E4.Flex` (amd64) at 1 OCPU and 1 GB, the paid shape
     CloudGateway used when Chicago lacked the Micro shape
- [ ] Get the user's approval before applying anything that costs money,
  including A1 beyond its free allowance or outside the home region. State
  the shape, the hourly price, and the expected total for the run. Recheck
  prices with Oracle's price list API
  (`https://apexapps.oracle.com/pls/apex/cetools/api/v1/products/?currencyCode=USD`),
  since Oracle's pricing pages refuse automated fetches. List prices on
  2026-12-03:

  | Item | Per hour | 4-hour run | Left running a month |
  | --- | --- | --- | --- |
  | A1.Flex 1 OCPU / 1 GB beyond the free allowance | $0.0115 | $0.05 | $8.40 |
  | E4.Flex 1 OCPU / 1 GB | $0.0265 | $0.11 | $19.35 |
  | 50 GB Balanced boot volume beyond the free 200 GB | $0.0029 | $0.01 | $2.13 |

  A failed teardown is the main cost risk, which the OCID checks below
  cover.
- [ ] Reuse the CloudGateway console-only `backdoor` login inputs and
  approved public SSH keys for `ubuntu`. Feed the console password hash
  from the existing private config. Keep tfvars, plan, and state files in
  private storage outside Git. Use the authorized SSH key from the agent's
  machine and keep pairing codes and Cloudflare credentials out of
  Terraform, cloud-init, and logs.
- [ ] Use cloud-init to prepare the VM and install Node 22 or newer.
  Install the candidate from npm, a GitHub pre-release, or an `npm pack`
  tarball copied over SSH. Script the package checks and MCP calls where
  possible.
- [ ] Set `preserve_boot_volume = false`. Capture the new instance OCID
  from the run's Terraform state and confirm its attached boot volume OCID
  in OCI. On success or failure, revoke the test MCP sessions, remove the
  VM from CloudGateway Mesh, and review the destroy plan against the
  recorded instance OCID. Scope any volume cleanup to the recorded boot
  volume OCID. Query OCI for both exact IDs to confirm the instance is
  terminated and its boot volume is gone before closing the run.
