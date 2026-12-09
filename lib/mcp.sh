# shellcheck shell=bash

mcp_server_listens() {
  [ "$(LC_ALL=C TZ=UTC ps -p "$mcp_pid" -o lstart= 2>/dev/null)" = "$mcp_process_start" ] || return 1
  lsof -nP -iTCP:"$mcp_port" -sTCP:LISTEN -Fpn 2>/dev/null |
    awk -v pid="$mcp_pid" -v port="$mcp_port" '
      /^p/ { owner = substr($0, 2) }
      $0 == "n127.0.0.1:" port || $0 == "n*:" port {
        if (owner == pid) found = 1
        else other = 1
      }
      END { exit !(found && !other) }
    '
}

mcp_local_server() {
  local state="${T3CODE_HOME:-$HOME/.t3}/userdata/server-runtime.json" listener recorded_start process_epoch
  if [ ! -f "$state" ] || [ ! -O "$state" ] ||
    ! listener=$(jq -ers '
      select(length == 1) | .[0]
      | select(.version == 1 and .pid > 0 and .port >= 1 and .port <= 65535)
      | [.pid, .port, (.startedAt | sub("\\.[0-9]+Z$"; "Z") | fromdateiso8601)]
      | select(all(.[]; type == "number" and floor == .)) | @tsv
    ' "$state" 2>/dev/null); then
    echo 'no local T3 server runtime record. Start T3 with codelaunch start' >&2
    return 1
  fi
  IFS=$'\t' read -r mcp_pid mcp_port recorded_start <<< "$listener"
  if ! mcp_process_start=$(LC_ALL=C TZ=UTC ps -p "$mcp_pid" -o lstart= 2>/dev/null) ||
    ! process_epoch=$(LC_ALL=C TZ=UTC date -j -f '%a %b %e %T %Y' "$mcp_process_start" +%s 2>/dev/null) ||
    [ "$process_epoch" -gt "$recorded_start" ] || ! mcp_server_listens; then
    echo "the recorded T3 process isn't listening on loopback port $mcp_port. Start T3 with codelaunch start" >&2
    return 1
  fi

  mcp_base=http://127.0.0.1
  [ "$mcp_port" = 80 ] || mcp_base="$mcp_base:$mcp_port"
}

mcp_request() {
  local timeout=$1 method=$2 path=$3
  shift 3
  # The port can be reused if T3 stopped after reading its runtime record
  mcp_server_listens || return 1
  # Disable curlrc before any other option and connect directly to loopback
  mcp_status=$(curl --disable --silent --noproxy '*' --proto '=http' \
    --connect-timeout 3 --max-time "$timeout" --request "$method" \
    --dump-header "$mcp_tmp/headers" --output "$mcp_tmp/body" \
    --write-out '%{http_code}' "$@" --url "$mcp_base$path" 2>/dev/null)
}

mcp_cleanup() {
  local file
  if [ "$mcp_session_open" = 1 ]; then
    mcp_request 5 DELETE /mcp --header "@$mcp_tmp/request-headers" || true
  fi
  if [ -n "$mcp_staged" ]; then
    unlink "$mcp_staged" 2>/dev/null || true
  fi
  if [ -n "$mcp_tmp" ]; then
    for file in "$mcp_tmp"/*; do
      [ ! -f "$file" ] || unlink "$file"
    done
    rmdir "$mcp_tmp"
  fi
}

mcp_error_message() {
  local fallback=$1 file
  local args=(--rawfile message "$mcp_tmp/message")
  for file in pairing code verifier state token session; do
    [ ! -s "$mcp_tmp/$file" ] || args+=(--rawfile "$file" "$mcp_tmp/$file")
  done
  jq -enr "${args[@]}" '
    reduce ($ARGS.named | del(.message) | .[] | ., @uri) as $secret
      ($message; split($secret) | join("[redacted]"))
    | gsub("[[:cntrl:]]"; " ") | select(length > 0)
  ' >&2 2>/dev/null || printf '%s\n' "$fallback" >&2
}

mcp_decode_query_value() {
  local +x input=${2//+/ } output='' byte
  while [[ "$input" == *%* ]]; do
    output=$output${input%%\%*}
    input=${input#*%}
    [[ "$input" == [[:xdigit:]][[:xdigit:]]* && "${input:0:2}" != 00 ]] || return 1
    printf -v byte '%b' "\\x${input:0:2}"
    output=$output$byte
    input=${input:2}
  done
  printf -v "$1" '%s' "$output$input"
}

mcp_read_decision() {
  local redirect_uri=$1
  local +x redirect part key value state returned_state='' code='' error='' description=''
  local +x parts

  if [ "$mcp_status" = 400 ]; then
    jq -rj '(.message // .error_description) | strings' "$mcp_tmp/body" > "$mcp_tmp/message" 2>/dev/null || true
    mcp_error_message 'the MCP pairing request was refused'
    return 1
  fi
  if [[ "$mcp_status" != 2[0-9][0-9] ]] ||
    ! redirect=$(jq -er '.redirectTo | strings | select(test("[[:cntrl:]]") | not)' "$mcp_tmp/body" 2>/dev/null) ||
    [[ "$redirect" != "$redirect_uri"\?*=* || "$redirect" == *\#* ]]; then
    echo 'invalid MCP authorization response' >&2
    return 1
  fi

  IFS='&' read -r -a parts <<< "${redirect#*\?}"
  for part in "${parts[@]}"; do
    [[ "$part" == *=* ]] || continue
    if ! mcp_decode_query_value key "${part%%=*}" || ! mcp_decode_query_value value "${part#*=}"; then
      echo 'invalid MCP authorization response' >&2
      return 1
    fi
    case "$key" in
      state) returned_state=$value ;;
      code) code=$value ;;
      error) error=$value ;;
      error_description) description=$value ;;
    esac
  done
  state=$(< "$mcp_tmp/state")
  if [ "$returned_state" != "$state" ]; then
    echo 'MCP authorization state did not match' >&2
    return 1
  fi
  printf '%s' "$code" > "$mcp_tmp/code"
  if [ -n "$error" ] || [ -z "$code" ]; then
    printf '%s' "$description" > "$mcp_tmp/message"
    mcp_error_message 'the MCP pairing request was refused'
    return 1
  fi
}

mcp_token() {
  local access=auto challenge
  local redirect_uri=http://127.0.0.1/codelaunch-mcp
  local scopes=(--scope orchestration:read)
  if [ "$#" -eq 2 ] && [ "$1" = --access ]; then
    access=$2
  elif [ "$#" -ne 0 ]; then
    echo 'usage: codelaunch mcp token [--access LEVEL]' >&2
    return 2
  fi
  case "$access" in
    read-only) ;;
    approval-required|auto-accept-edits|auto) scopes+=(--scope orchestration:operate) ;;
    full-access) scopes+=(--scope orchestration:operate --scope settings:write --scope source-control:write) ;;
    *) echo 'MCP access must be read-only, approval-required, auto-accept-edits, auto or full-access' >&2; return 2 ;;
  esac

  mcp_local_server || return 1
  mcp_tmp=$(mktemp -d "${TMPDIR:-/tmp}/codelaunch-mcp.XXXXXXXX")

  if ! mcp_request 8 GET /.well-known/oauth-authorization-server || [[ "$mcp_status" != 2[0-9][0-9] ]] ||
    ! jq -e --arg endpoint "$mcp_base/oauth/mcp/token" '.token_endpoint == $endpoint' "$mcp_tmp/body" >/dev/null 2>&1; then
    echo "this T3 build doesn't serve MCP tokens" >&2
    return 1
  fi
  if ! t3_cli auth pairing create --ttl 2m --label 'codelaunch mcp' "${scopes[@]}" --json 2>/dev/null |
    jq -ej '.credential | strings | select(length > 0)' > "$mcp_tmp/pairing" 2>/dev/null; then
    echo 'could not create a pairing code for MCP' >&2
    return 1
  fi

  if ! mcp_request 8 POST /oauth/mcp/register --header 'Content-Type: application/json' \
    --data-binary '{"client_name":"codelaunch","redirect_uris":["http://127.0.0.1/codelaunch-mcp"]}' ||
    [[ "$mcp_status" != 2[0-9][0-9] ]] ||
    ! jq -ej '.client_id | strings | select(length > 0)' "$mcp_tmp/body" > "$mcp_tmp/client" 2>/dev/null; then
    echo 'could not register the MCP client' >&2
    return 1
  fi

  if ! openssl rand -base64 32 2>/dev/null | tr '/+' '_-' | tr -d '=\n' > "$mcp_tmp/verifier" ||
    ! challenge=$(openssl dgst -sha256 -binary < "$mcp_tmp/verifier" 2>/dev/null |
      openssl base64 -A 2>/dev/null | tr '/+' '_-' | tr -d '=\n') ||
    ! openssl rand -base64 16 2>/dev/null | tr '/+' '_-' | tr -d '=\n' > "$mcp_tmp/state"; then
    echo 'could not generate MCP authorization parameters' >&2
    return 1
  fi
  jq -n --rawfile pairing "$mcp_tmp/pairing" --rawfile client "$mcp_tmp/client" \
    --rawfile state "$mcp_tmp/state" --arg access "$access" --arg redirect "$redirect_uri" \
    --arg challenge "$challenge" --arg resource "$mcp_base/mcp" '
      {authorization: {response_type: "code", client_id: $client, redirect_uri: $redirect,
        code_challenge: $challenge, code_challenge_method: "S256", state: $state, resource: $resource},
       decision: {_tag: "pairing-code", access: $access, code: $pairing}}
    ' > "$mcp_tmp/decision" 2>/dev/null
  if ! mcp_request 8 POST /oauth/mcp/decision --header 'Content-Type: application/json' \
    --data-binary "@$mcp_tmp/decision"; then
    echo 'could not reach the MCP authorization endpoint' >&2
    return 1
  fi
  mcp_read_decision "$redirect_uri" || return 1

  if ! mcp_request 8 POST /oauth/mcp/token \
    --data-urlencode grant_type=authorization_code --data-urlencode "code@$mcp_tmp/code" \
    --data-urlencode "redirect_uri=$redirect_uri" --data-urlencode "client_id@$mcp_tmp/client" \
    --data-urlencode "code_verifier@$mcp_tmp/verifier" --data-urlencode "resource=$mcp_base/mcp" ||
    [[ "$mcp_status" != 2[0-9][0-9] ]] ||
    ! jq -es --arg url "$mcp_base" --arg access "$access" '
      select(length == 1) | .[0] | .access_token as $token | .expires_in as $lifetime
      | select($token | strings | test("\\A[!-~]+\\z"))
      | select($lifetime | numbers | . > 0)
      | {url: $url, token: $token, access: $access, expiresAt: (now + $lifetime | floor | todateiso8601)}
    ' "$mcp_tmp/body" > "$mcp_tmp/credentials" 2>/dev/null; then
    echo 'could not get an MCP token' >&2
    return 1
  fi

  if [ -L "$mcp_token_dir" ] || [ -d "$mcp_token_file" ]; then
    echo "could not write the MCP token to $mcp_token_file" >&2
    return 1
  fi
  mkdir -p "$mcp_token_dir"
  chmod 700 "$mcp_token_dir"
  mcp_staged=$(mktemp "$mcp_token_dir/.local.XXXXXXXX")
  cat "$mcp_tmp/credentials" > "$mcp_staged"
  mv -f "$mcp_staged" "$mcp_token_file"
  mcp_staged=''
  printf 'MCP token saved to %s\n' "$mcp_token_file"
  jq -r '"Access: \(.access)\nExpires: \(.expiresAt)"' "$mcp_tmp/credentials" 2>/dev/null
}

mcp_header() {
  awk -v name="$1" '
    /^HTTP\// { value = "" }
    index(tolower($0), name ":") == 1 {
      sub(/^[^:]+:[ \t]*/, ""); sub(/[ \t\r]+$/, ""); value = $0
    }
    END { print value }
  ' "$mcp_tmp/headers"
}

mcp_expect_status() {
  local expected=$1
  case "$mcp_status" in
    "$expected") return 0 ;;
    401) echo 'the MCP token expired or was revoked. Get a new one with codelaunch mcp token' >&2 ;;
    *) echo "the MCP server answered HTTP $mcp_status (expected $expected)" >&2 ;;
  esac
  return 1
}

mcp_call() {
  local params='{}' version
  if [ "$#" -lt 1 ] || [ "$#" -gt 2 ] || [ -z "${1:-}" ]; then
    echo 'usage: codelaunch mcp call METHOD [JSON]' >&2
    return 2
  fi
  [ "$#" -ne 2 ] || params=$2
  if [ ! -f "$mcp_token_file" ]; then
    echo 'no MCP token. Set one up with codelaunch mcp token' >&2
    return 1
  fi
  mcp_local_server || return 1
  mcp_tmp=$(mktemp -d "${TMPDIR:-/tmp}/codelaunch-mcp.XXXXXXXX")
  cat "$mcp_token_file" > "$mcp_tmp/credentials"
  if ! jq -es --arg url "$mcp_base" 'length == 1 and .[0].url == $url' "$mcp_tmp/credentials" >/dev/null 2>&1; then
    echo 'the stored MCP URL does not match the running local T3 server. Get a new token with codelaunch mcp token' >&2
    return 1
  fi
  if ! jq -ej '.token | strings | select(test("\\A[!-~]+\\z"))' "$mcp_tmp/credentials" > "$mcp_tmp/token" 2>/dev/null; then
    echo 'invalid MCP token file. Get a new token with codelaunch mcp token' >&2
    return 1
  fi
  if ! printf '%s' "$params" | jq -ecs --arg method "$1" '
    select(length == 1) | {jsonrpc: "2.0", id: 1, method: $method, params: .[0]}
  ' > "$mcp_tmp/request" 2>/dev/null; then
    echo 'MCP call parameters must be valid JSON' >&2
    return 2
  fi
  {
    printf 'Authorization: Bearer '
    cat "$mcp_tmp/token"
    printf '\nContent-Type: application/json\nAccept: application/json, text/event-stream\n'
  } > "$mcp_tmp/request-headers"

  version=$(jq -r .version "$CODELAUNCH_ROOT/package.json")
  jq -n --arg protocol "$mcp_protocol" --arg version "$version" '
    {jsonrpc: "2.0", id: 0, method: "initialize", params: {protocolVersion: $protocol,
      capabilities: {}, clientInfo: {name: "codelaunch", version: $version}}}
  ' > "$mcp_tmp/initialize"
  if ! mcp_post 8 "@$mcp_tmp/initialize"; then
    echo 'could not reach the local MCP server to start a session' >&2
    return 1
  fi
  mcp_expect_status 200 || return 1
  if ! mcp_header mcp-session-id | LC_ALL=C grep -Ex '[!-~]+' | tr -d '\n' > "$mcp_tmp/session"; then
    echo 'the MCP server did not return a valid session ID' >&2
    return 1
  fi
  {
    printf 'Mcp-Session-Id: '
    cat "$mcp_tmp/session"
    printf '\nMCP-Protocol-Version: %s\n' "$mcp_protocol"
  } >> "$mcp_tmp/request-headers"
  mcp_session_open=1
  if ! mcp_read_reply 0 ||
    ! jq -e --arg protocol "$mcp_protocol" '
      .jsonrpc == "2.0" and (has("error") | not) and .result.protocolVersion == $protocol
    ' "$mcp_tmp/reply" >/dev/null 2>&1; then
    echo "the MCP server did not initialize with protocol $mcp_protocol" >&2
    return 1
  fi
  if ! mcp_post 8 '{"jsonrpc":"2.0","method":"notifications/initialized"}'; then
    echo 'could not finish initializing the MCP session' >&2
    return 1
  fi
  mcp_expect_status 202 || return 1
  if ! mcp_post 60 "@$mcp_tmp/request"; then
    echo 'the MCP request did not return a reply. Check whether it ran before retrying' >&2
    return 1
  fi
  mcp_expect_status 200 || return 1
  mcp_reply
}

mcp_read_reply() {
  local id=$1 content_type body="$mcp_tmp/body"
  content_type=$(mcp_header content-type | tr '[:upper:]' '[:lower:]')
  if [[ "$content_type" == text/event-stream* ]]; then
    # jq reads the JSON messages in order, including any notifications
    body="$mcp_tmp/events"
    sed -n 's/^data: *//p' "$mcp_tmp/body" > "$body" || return 1
  fi
  jq -ecs --argjson id "$id" '[.[] | objects | select(.id == $id)] | first // empty' \
    "$body" > "$mcp_tmp/reply" 2>/dev/null
}

mcp_post() {
  mcp_request "$1" POST /mcp --header "@$mcp_tmp/request-headers" --data-binary "$2"
}

mcp_reply() {
  if ! mcp_read_reply 1; then
    echo 'the MCP server did not return the JSON-RPC reply' >&2
    return 1
  fi
  if jq -e '.error != null' "$mcp_tmp/reply" >/dev/null; then
    jq -rj '.error.message | strings' "$mcp_tmp/reply" > "$mcp_tmp/message" 2>/dev/null || true
    mcp_error_message 'the MCP request failed'
    return 1
  fi
  if ! jq 'if has("result") then .result else empty end' "$mcp_tmp/reply" > "$mcp_tmp/result" ||
    [ ! -s "$mcp_tmp/result" ]; then
    echo 'the MCP reply did not contain a result' >&2
    return 1
  fi
  cat "$mcp_tmp/result"
  if jq -e 'objects | .isError == true' "$mcp_tmp/result" >/dev/null; then
    return 1
  fi
}

cmd_mcp() (
  set +x
  local mcp_tmp='' mcp_staged='' mcp_base='' mcp_status='' mcp_session_open=0
  local mcp_pid mcp_port mcp_process_start
  local mcp_token_dir="$HOME/.ssh/codelaunch-mcp" mcp_protocol=2025-06-18
  local mcp_token_file="$mcp_token_dir/local.json"
  umask 077
  trap mcp_cleanup EXIT
  trap 'exit 129' HUP
  trap 'exit 130' INT
  trap 'exit 143' TERM

  case "${1:-}" in
    token) shift; mcp_token "$@" ;;
    call) shift; mcp_call "$@" ;;
    -h|--help|help) usage ;;
    *) usage >&2; return 2 ;;
  esac
)
