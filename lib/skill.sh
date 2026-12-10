skill_usage() {
  cat <<'EOF'
Usage: codelaunch mcp skill install [--codex] [--claude] [--manual-only]

  --codex        Link into ~/.codex/skills
  --claude       Link into ~/.claude/skills
  --manual-only  Require explicit invocation in the agent

With neither agent flag, install into each agent home that already exists.
EOF
}

cmd_skill() {
  case "${1:-help}" in
    install) shift ;;
    help|-h|--help) skill_usage; return 0 ;;
    *) skill_usage >&2; return 2 ;;
  esac

  local arg codex=0 claude=0 source="$CODELAUNCH_ROOT/skills"
  for arg in "$@"; do
    case "$arg" in
      --codex) codex=1 ;;
      --claude) claude=1 ;;
      --manual-only) source="$CODELAUNCH_ROOT/skills/manual" ;;
      -h|--help) skill_usage; return 0 ;;
      *) skill_usage >&2; return 2 ;;
    esac
  done

  local agent home dir link previous_dir= found=0 failed=0
  local agents=()
  if [ "$codex" = 0 ] && [ "$claude" = 0 ]; then
    agents=(claude codex)
  else
    [ "$claude" = 0 ] || agents+=(claude)
    [ "$codex" = 0 ] || agents+=(codex)
    for agent in "${agents[@]}"; do
      home="$HOME/.$agent"
      if [ ! -d "$home" ]; then
        echo "no $agent home at $home" >&2
        return 1
      fi
    done
  fi

  source=$(cd -P "$source/codelaunch-mcp" && pwd -P) || return 1
  for agent in "${agents[@]}"; do
    home="$HOME/.$agent"
    [ -d "$home" ] || continue
    found=1
    if ! dir=$(cd -P "$home" && mkdir -p skills && cd -P skills && pwd -P); then
      failed=1
      continue
    fi
    [ "$dir" != "$previous_dir" ] || continue
    previous_dir=$dir

    link="$dir/codelaunch-mcp"
    if [ -e "$link" ] && [ ! -L "$link" ]; then
      echo "refusing to replace $link" >&2
      failed=1
    elif ln -sfn "$source" "$link"; then
      echo "linked $link"
    else
      failed=1
    fi
  done
  if [ "$found" = 0 ]; then
    echo "no Claude Code or Codex homes found"
  fi
  return "$failed"
}
