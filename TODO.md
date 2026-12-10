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
| `codelaunch mcp skill install [--codex] [--claude] [--manual-only]` | Install the bundled MCP skill for Codex or Claude Code | macOS and Linux |
| `codelaunch server start`, `stop`, `restart`, `status`, `logs`, `setup`, `publish` | Manage the local T3 Code or CodeWarp instance | Apple Silicon macOS |
| `codelaunch server pair` | Mint a browser or app pairing code | Apple Silicon macOS |
| `codelaunch server mcp pair` | Mint a one-use, two-minute MCP code scoped to `orchestration:read` | Apple Silicon macOS |
| `codelaunch server -- <args>` | Run the configured T3 CLI, including local MCP session listing and revocation | Apple Silicon macOS |

## Implementation

- [ ] Keep one Bash CLI in `@albro3459/codelaunch`. Allow npm installs on
  macOS and Linux. Ship both command groups and the bundled skill in one
  package and release, using npm's `bin` mapping. The install has no
  lifecycle hooks for fetching or registering plugins.
- [ ] Give `server` and `mcp` separate dispatch paths and help. Load host
  config and process helpers only when running a supported server command.
  `help`, `version`, and MCP client commands work without sourcing the host
  `.env` or creating host runtime directories.
- [ ] Detect the support boundary from the OS and architecture. Gate every
  `server` entry point before it can load host code. Root help on Linux and
  Intel Macs lists the client commands and explains that server commands
  require Apple Silicon macOS (arm64). An explicit server invocation prints
  that requirement to stderr and exits with a nonzero status. `mcp --help`
  lists client commands on both platforms. `server --help` lists host
  commands on a supported Mac.
- [ ] Cut over to the new command paths in one release. Remove the old
  top-level host commands and `--`, `mcp pair`, and `skill install`. Update
  calls, help, examples, and errors to use the new paths.
- [ ] Port the MCP client's platform-specific checks. Keep the origin hash
  and saved credential format compatible with existing installs. Review BSD
  `stat`, macOS ACL checks, and availability of `shasum` on Linux. Check
  owner-only access before reading or writing credentials, including the
  staging file and directory. Cover ACLs, symlinks, and atomic renewal on the
  filesystems used for verification.
- [ ] Keep the read-only pairing and tool call flow on both platforms. Support
  trusted direct connections and HTTPS through Cloudflare Access. Take
  pairing codes and Cloudflare values through the existing private inputs.
  Supply only the credential file path via the client environment for
  noninteractive Cloudflare pairing.
- [ ] Install into `~/.agents/skills` with `--codex` and `~/.claude/skills`
  with `--claude`. With neither selector, use the standard directories that
  already exist. If both directories resolve to the same location through
  a symlink, install the skill once. Use only these standard destinations.
- [ ] Keep automatic skill discovery enabled by default. `--manual-only`
  installs a variant with `disable-model-invocation: true` in `SKILL.md`
  for Claude Code and `policy.allow_implicit_invocation: false` in
  `agents/openai.yaml` for Codex. Use one source for the skill body.
  When switching modes or moving to the current Codex directory, handle old
  CodeLaunch-managed links so an automatic copy does not remain discoverable
  alongside the manual-only copy. Preserve user-managed skills and links.
- [ ] Update the README, setup and quick setup guides, and bundled MCP skill.
  Show the same npm install on both platforms, document the Linux client
  dependencies, and label which machine runs each command. Keep user review
  and submission of drafts in the skill workflow.

Linux host lifecycle support and any Node or TypeScript migration are follow-ups.

## Verification

- [ ] Pack the npm release and install the tarball in a temporary prefix on
  Apple Silicon macOS and Ubuntu. Check the actual `codelaunch` entry point,
  `version`, platform-specific help, and skill installation.
- [ ] Verify each skill destination, the default selection, and a shared
  directory reached through a symlink. Check that `--manual-only` removes
  the skill from automatic discovery and leaves `/codelaunch-mcp` in Claude
  Code and `$codelaunch-mcp` in Codex available for explicit invocation.
- [ ] Check that Linux rejects server commands before invoking host tools
  or reading host config. Verify that the client works with no server
  runtime directory in its home and that the old command paths fail on
  both platforms.
- [ ] Run the existing macOS functional suite and the isolated server smoke
  test, including the start and restart pairing behavior from PR #9. Add
  Linux client coverage to the existing direct and HTTPS transport tests
  with fake credentials.
- [ ] From a Linux client, redeem a fresh code and list and read threads on
  an existing test server over a trusted direct connection and over
  Cloudflare HTTPS. Confirm that CodeWarp rejects a write with the issued
  read-only token. Use temporary client storage. Revoke test sessions and
  clear temporary credentials after verification.

## OCI test VMs

Use the CloudGateway `Frontend/Linux/test-vm` setup as the reference. Its
Chicago runs covered Ubuntu 24.04 on arm64 and amd64, and verified teardown
with follow-up OCI reads.

- [ ] Keep CodeLaunch test Terraform and its state separate from the
  CloudGateway and production stacks. Launch one VM at a time in Chicago
  (`us-chicago-1`). Pass the exact approved compartment and subnet OCIDs as
  inputs. Use the existing network as a reference only. Review the create
  plan for a single new test instance without edits to existing resources.
- [ ] Test Ubuntu 24.04 LTS on arm64 and amd64. Allow Ubuntu 26.04 LTS when
  OCI offers a compatible image. Prefer arm64 for development runs and use
  amd64 when arm capacity is unavailable. Start arm64 with
  `VM.Standard.A1.Flex` at 1 OCPU and 1 GB. Check whether the Always Free
  `VM.Standard.E2.1.Micro` is offered for amd64.
  CloudGateway used `VM.Standard.E4.Flex` at 1 OCPU and 1 GB when Chicago
  lacked the Micro shape. Make that paid fallback an explicit choice. Check
  home-region eligibility, available shape capacity, and room for the
  default 50 GB boot volume before applying.
- [ ] Reuse the CloudGateway console-only `backdoor` login inputs and
  approved public SSH keys for `ubuntu`. Feed the console password hash
  from the existing private config. Keep tfvars, plan, and state files in
  private storage outside Git. Use the authorized SSH key from the agent's
  machine and keep pairing codes and Cloudflare credentials out of
  Terraform, cloud-init, and logs.
- [ ] Use cloud-init to prepare the VM. Build the candidate with `npm pack`,
  then have the agent transfer and install that tarball over the approved
  SSH path. Run focused package and MCP checks from Linux over Cloudflare
  and a trusted direct route to a test server. Use a temporary peer if the
  direct route requires CloudGateway Mesh.
- [ ] Set `preserve_boot_volume = false`. Capture the new instance OCID
  from the run's Terraform state and confirm its attached boot volume OCID
  in OCI. On success or failure, revoke the test MCP sessions, remove any
  temporary Mesh peer, and review the destroy plan against the recorded
  instance OCID. Scope any volume cleanup to the recorded boot volume OCID.
  Query OCI for both exact IDs to confirm the instance is terminated and its
  boot volume is gone before closing the run.
