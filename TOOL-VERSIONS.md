# Tool versions

As tested and working together, recorded 2026-07-22.

| Tool | Version |
| --- | --- |
| macOS | 26.5 (build 25F71), Apple Silicon (arm64) |
| cloudflared | 2026.7.2 (built 2026-07-15) |
| Claude Code | 2.1.217 |
| Codex CLI | 0.147.0 (`codex-cli`, on PATH; recorded 2026-08-07) |
| T3 Code Desktop | 0.0.32 (`T3 Code (Alpha).app`, cask `t3-code`; recorded 2026-08-07) |
| t3 CLI (`npx t3@$T3_CHANNEL`) | 0.0.32 (`latest`) / 0.0.33-nightly.20260808.1029 (`nightly`) |
| Node | v24.18.0 |
| npm | 11.16.0 |
| jq | 1.8.1 |
| qrencode | 4.1.1 |

Notes:

- The CLI dist-tag comes from `T3_CHANNEL` in `~/.codelaunch/.env` and must match the
  installed desktop app - `codelaunch server start`, `restart` and `publish` enforce this since both
  sides share the `~/.t3` store and the CLI migrates its schema. Nightly moves
  daily, so versions above are whatever `npm view t3 dist-tags` returned when
  recorded.
- The `t3-code` cask auto-updates. Re-record its version (and re-check the
  backend port/binding) after updates.
