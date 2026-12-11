skill_usage() {
  cat <<'EOF'
Usage: codelaunch mcp skill install --agents|--claude|--codex [--manual-only]

  --agents       Claude Code and Codex. Install in ~/.agents/skills and link
                 to it from Claude Code's skills folder
  --claude       Claude Code only. Install in Claude Code's skills folder
  --codex        Codex only. Install in ~/.agents/skills
  --manual-only  Require explicit invocation in the agent

Choose one target. Installing replaces this skill where the target reads it
and removes its other copies, including the legacy one in Codex's skills
folder. Claude Code's home is $CLAUDE_CONFIG_DIR or ~/.claude, and Codex's is
$CODEX_HOME or ~/.codex.
EOF
}

cmd_skill() {
  case "${1:-help}" in
    install) shift ;;
    help|-h|--help) skill_usage; return 0 ;;
    *) skill_usage >&2; return 2 ;;
  esac

  local arg target= source="$CODELAUNCH_ROOT/skills/codelaunch-mcp"
  for arg in "$@"; do
    case "$arg" in
      --agents|--claude|--codex)
        if [ -n "$target" ]; then
          skill_usage >&2
          return 2
        fi
        target=${arg#--}
        ;;
      --manual-only) source="$CODELAUNCH_ROOT/skills/manual/codelaunch-mcp" ;;
      -h|--help) skill_usage; return 0 ;;
      *) skill_usage >&2; return 2 ;;
    esac
  done
  if [ -z "$target" ]; then
    skill_usage >&2
    return 2
  fi

  local name=codelaunch-mcp agents="$HOME/.agents/skills"
  local claude=${CLAUDE_CONFIG_DIR:-$HOME/.claude} codex=${CODEX_HOME:-$HOME/.codex}
  local install=$agents
  if [ "$target" = claude ]; then
    if [ ! -d "$claude" ]; then
      echo "no Claude Code home at $claude" >&2
      return 1
    fi
    install=$claude/skills
  fi

  source=$(cd -P "$source" && pwd -P) || return 1
  # Link through fnm's default alias so the skill survives Node upgrades
  local fnm=${FNM_DIR:-$HOME/.local/share/fnm} installation
  if installation=$(cd -P "$fnm/aliases/default" 2>/dev/null && pwd -P) \
    && [[ "$source" == "$installation"/* ]]; then
    source="$fnm/aliases/default${source#"$installation"}"
  fi

  local installed linked= dir real
  installed=$(mkdir -p "$install" && cd -P "$install" && pwd -P) || return 1
  rm -rf "$installed/$name"
  ln -s "$source" "$installed/$name"
  echo "installed $install/$name -> $source"

  if [ "$target" = agents ]; then
    if [ ! -d "$claude" ]; then
      echo "skipped Claude Code link: no Claude Code home at $claude"
    else
      linked=$(mkdir -p "$claude/skills" && cd -P "$claude/skills" && pwd -P) || return 1
      if [ "$linked" = "$installed" ]; then
        echo "skipped Claude Code link: $claude/skills leads to $agents"
      else
        rm -rf "$linked/$name"
        ln -s "$agents/$name" "$linked/$name"
        echo "linked $claude/skills/$name -> $agents/$name"
      fi
    fi
  fi

  # Skills folders can lead to each other, so compare real paths before removing
  for dir in "$agents" "$claude/skills" "$codex/skills"; do
    real=$(cd -P "$dir" 2>/dev/null && pwd -P) || continue
    if [ "$real" != "$installed" ] && [ "$real" != "$linked" ] \
      && { [ -e "$real/$name" ] || [ -L "$real/$name" ]; }; then
      rm -rf "$real/$name"
      echo "removed $dir/$name"
    fi
  done
}
