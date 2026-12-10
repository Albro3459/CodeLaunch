# shellcheck shell=bash

mcp_select_origin() {
  local origin_and_hash hash
  if ! origin_and_hash=$(printf '%s' "$1" | node -e '
    const { createHash } = require("node:crypto");
    const input = require("node:fs").readFileSync(0, "utf8");
    const match = /^https?:\/\/(\[[a-f0-9:.]+\]|[a-z0-9.-]+)(?::([0-9]+))?\/?$/i.exec(input);
    if (!match || match[0] !== input) process.exit(2);
    const [, host] = match;
    const url = new URL(input);
    const dnsName = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
    // URL accepts numeric IPv4 aliases that curl may interpret differently
    if (!host.startsWith("[") && (!dnsName.test(host) || url.hostname !== host.toLowerCase())) process.exit(2);
    if (["0.0.0.0", "[::]", "[::ffff:0:0]"].includes(url.hostname) || url.port === "0") process.exit(2);
    process.stdout.write(url.origin + " " + createHash("sha256").update(url.origin).digest("hex"));
  ' 2>/dev/null); then
    echo 'MCP --url must be an http or https origin with a server hostname or IP address' >&2
    return 2
  fi
  IFS=' ' read -r mcp_base hash <<< "$origin_and_hash"
  mcp_scheme=${mcp_base%%:*}
  case "$mcp_base" in
    http://127.0.0.1|http://127.0.0.1:*|http://localhost|http://localhost:*) mcp_loopback_http=1 ;;
  esac
  mcp_token_file="$mcp_token_dir/$hash.json"
}

mcp_request() {
  local timeout=$1 method=$2 path=$3
  shift 3
  local headers=()
  if [ -s "$mcp_tmp/cloudflare" ]; then
    headers=(--header "@$mcp_tmp/cloudflare-headers")
  fi
  # Disable curlrc before any other option so it cannot turn on redirects
  mcp_status=$(curl --disable --silent --noproxy '*' --globoff --proto "=$mcp_scheme" \
    --connect-timeout 3 --max-time "$timeout" --request "$method" \
    --dump-header "$mcp_tmp/headers" --output "$mcp_tmp/body" \
    --write-out '%{http_code}' ${headers[@]+"${headers[@]}"} "$@" --url "$mcp_base$path" 2>/dev/null)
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
  local args=(--rawfile message "$mcp_tmp/message" --slurpfile cloudflare "$mcp_tmp/cloudflare")
  for file in pairing client code verifier state token session; do
    [ ! -s "$mcp_tmp/$file" ] || args+=(--rawfile "$file" "$mcp_tmp/$file")
  done
  jq -enr "${args[@]}" '
    reduce ((($ARGS.named | del(.message, .cloudflare) | .[]),
             ($cloudflare[] | .clientId, .clientSecret)) | ., @uri) as $secret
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
  local +x redirect part key value state seen='|' issuer='' returned_state='' code='' error='' description=''
  local +x parts

  if [ "$mcp_status" = 400 ]; then
    jq -rj '(.message // .error_description) | strings' "$mcp_tmp/body" > "$mcp_tmp/message" 2>/dev/null || true
    mcp_error_message 'the MCP pairing request was refused'
    return 1
  fi
  if [[ "$mcp_status" != 2[0-9][0-9] ]] ||
    ! redirect=$(jq -ers 'select(length == 1) | .[0].redirectTo | strings | select(test("[[:cntrl:]]") | not)' "$mcp_tmp/body" 2>/dev/null) ||
    [[ "$redirect" != "$redirect_uri"\?*=* || "$redirect" == *\#* ]]; then
    echo 'invalid MCP authorization response' >&2
    return 1
  fi

  IFS='&' read -r -a parts <<< "${redirect#*\?}"
  for part in "${parts[@]}"; do
    [[ "$part" == *=* ]] || continue
    if ! mcp_decode_query_value key "${part%%=*}" || ! mcp_decode_query_value value "${part#*=}" ||
      [[ "$seen" == *"|$key|"* || "$key" == *'|'* ]]; then
      echo 'invalid MCP authorization response' >&2
      return 1
    fi
    seen="$seen$key|"
    case "$key" in
      iss) issuer=$value ;;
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
  if [ "$issuer" != "$mcp_base" ]; then
    echo 'MCP authorization issuer did not match the selected origin' >&2
    return 1
  fi
  printf '%s' "$code" > "$mcp_tmp/code"
  if [ -n "$error" ] || [ -z "$code" ]; then
    printf '%s' "$description" > "$mcp_tmp/message"
    mcp_error_message 'the MCP pairing request was refused'
    return 1
  fi
}

mcp_owner_only() {
  local file=$1 mode listing suffix
  [ ! -L "$file" ] && [ -O "$file" ] || return 1
  case "$CODELAUNCH_OS" in
    Darwin)
      mode=$(stat -f '%Lp' "$file" 2>/dev/null) || return 1
      # macOS shows @ for extended attributes even when an ACL is present
      listing=$(LC_ALL=C ls -ldeb "$file" 2>/dev/null) || return 1
      suffix='@'
      ;;
    Linux)
      mode=$(stat -c '%a' -- "$file" 2>/dev/null) || return 1
      listing=$(LC_ALL=C ls -ldb -- "$file" 2>/dev/null) || return 1
      # GNU ls uses . for a security context without an ACL
      suffix='[.]'
      ;;
    *) return 1 ;;
  esac
  [[ "$mode" =~ ^[0-7]{1,4}$ ]] && (( (8#$mode & 077) == 0 )) &&
    [[ "$listing" =~ ^[-d][rwxstST-]{9}$suffix?[[:blank:]] && "$listing" != *$'\n'* ]]
}

mcp_private_file() {
  [ -f "$1" ] && mcp_owner_only "$1"
}

mcp_make_temp_dir() {
  mcp_tmp=$(mktemp -d "${TMPDIR:-/tmp}/codelaunch-mcp.XXXXXXXX") &&
    mcp_owner_only "$mcp_tmp" || {
    echo 'could not create a private MCP temporary directory' >&2
    return 1
  }
  : > "$mcp_tmp/cloudflare"
}

mcp_load_record() {
  mcp_owner_only "$mcp_token_dir" && mcp_private_file "$mcp_token_file" &&
    cat "$mcp_token_file" > "$mcp_tmp/credentials" &&
    jq -es --arg url "$mcp_base" 'length == 1 and (.[0] | .url == $url and .access == "read-only")' \
      "$mcp_tmp/credentials" >/dev/null 2>&1
}

mcp_cloudflare_headers() {
  jq -ers --arg field "$2" '
    select(length == 1) | .[0] | (if $field == "" then . else .[$field] end)
    | select(.clientId | strings | test("\\A[!-~]+\\z"))
    | select(.clientSecret | strings | test("\\A[!-~]+\\z"))
    | {clientId, clientSecret}
  ' "$1" > "$mcp_tmp/cloudflare" 2>/dev/null &&
    jq -er '"CF-Access-Client-Id: \(.clientId)\nCF-Access-Client-Secret: \(.clientSecret)"' \
      "$mcp_tmp/cloudflare" > "$mcp_tmp/cloudflare-headers" 2>/dev/null
}

mcp_prompt() {
  local +x value=''
  if ! IFS= read -r -s -p "$1" value; then
    printf '\n' >&2
    return 1
  fi
  printf '\n' >&2
  printf '%s' "$value" > "$2"
}

mcp_read_cloudflare() {
  local file=${CODELAUNCH_MCP_CLOUDFLARE_CREDENTIALS_FILE:-}
  if [ -n "$file" ] && [ "$mcp_cloudflare_file_used" = 0 ]; then
    mcp_cloudflare_file_used=1
    case "$file" in /*) ;; *) file="./$file" ;; esac
    if ! mcp_private_file "$file" || ! mcp_cloudflare_headers "$file" ''; then
      echo 'Cloudflare credentials need a private, owner-only JSON file with clientId and clientSecret' >&2
      return 1
    fi
    return 0
  fi

  # The pairing code can come from a pipe while Access credentials come from the terminal
  mcp_cloudflare_prompts=$((mcp_cloudflare_prompts + 1))
  if ! { mcp_prompt 'Cloudflare Access client ID: ' "$mcp_tmp/cf-id" <&3 2>&3 &&
    mcp_prompt 'Cloudflare Access client secret: ' "$mcp_tmp/cf-secret" <&3 2>&3; } \
    2>/dev/null 3<>/dev/tty; then
    echo 'enter Cloudflare credentials in a terminal or set CODELAUNCH_MCP_CLOUDFLARE_CREDENTIALS_FILE' >&2
    return 1
  fi
  jq -n --rawfile clientId "$mcp_tmp/cf-id" --rawfile clientSecret "$mcp_tmp/cf-secret" \
    '{clientId: $clientId, clientSecret: $clientSecret}' > "$mcp_tmp/cf-input" || return 1
  if ! mcp_cloudflare_headers "$mcp_tmp/cf-input" ''; then
    echo 'enter a valid Cloudflare Access client ID and secret' >&2
    return 1
  fi
}

mcp_read_pairing() {
  local +x pairing=''
  if [ -t 0 ]; then
    mcp_prompt 'MCP pairing code: ' "$mcp_tmp/pairing" || return 1
  else
    IFS= read -r pairing || [ -n "$pairing" ] || return 1
    printf '%s' "$pairing" > "$mcp_tmp/pairing" || return 1
  fi
  jq -Rse 'test("\\A[!-~]+\\z")' "$mcp_tmp/pairing" >/dev/null 2>&1
}

mcp_access_error() {
  local challenge
  case "$mcp_status" in
    401|403)
      challenge=$(mcp_header www-authenticate | LC_ALL=C tr '[:upper:]' '[:lower:]')
      if [[ "$challenge" =~ (^|,[[:blank:]]*)bearer([[:blank:]]|$) ]]; then
        echo "the MCP token is missing, has expired or was revoked. Get one with codelaunch mcp token --url $mcp_base$mcp_renew_option" >&2
        return 0
      fi
      ;;
    3[0-9][0-9]) ;;
    *) return 1 ;;
  esac
  mcp_cloudflare_rejected=1
  echo "Cloudflare service token refused (HTTP $mcp_status). Check your Access credentials and try codelaunch mcp token --url $mcp_base" >&2
}

mcp_oauth_request() {
  local failure=$1
  shift
  if mcp_request 8 "$@" && [[ "$mcp_status" == 2[0-9][0-9] ]]; then
    return 0
  fi
  mcp_access_error || printf '%s\n' "$failure" >&2
  return 1
}

mcp_prepare_oauth() {
  mcp_cloudflare_rejected=0
  mcp_oauth_request 'could not discover the MCP authorization server' GET /.well-known/oauth-authorization-server || return 1
  if ! jq -es --arg issuer "$mcp_base" '
    length == 1 and (.[0] |
      .issuer == $issuer and
      .authorization_endpoint == ($issuer + "/oauth/mcp/authorize") and
      .token_endpoint == ($issuer + "/oauth/mcp/token") and
      .registration_endpoint == ($issuer + "/oauth/mcp/register") and
      ((has("revocation_endpoint") | not) or .revocation_endpoint == ($issuer + "/oauth/mcp/revoke")) and
      ((has("decision_endpoint") | not) or .decision_endpoint == ($issuer + "/oauth/mcp/decision")))
  ' "$mcp_tmp/body" >/dev/null 2>&1; then
    echo 'MCP OAuth issuer or endpoints did not match the selected origin' >&2
    return 1
  fi
  mcp_oauth_request 'could not discover the MCP protected resource' GET /.well-known/oauth-protected-resource/mcp || return 1
  if ! jq -es --arg issuer "$mcp_base" '
    length == 1 and (.[0] | .resource == ($issuer + "/mcp") and .authorization_servers == [$issuer])
  ' "$mcp_tmp/body" >/dev/null 2>&1; then
    echo 'MCP protected resource or authorization server did not match the selected origin' >&2
    return 1
  fi

  mcp_oauth_request 'could not register the MCP client' POST /oauth/mcp/register --header 'Content-Type: application/json' \
    --data-binary '{"client_name":"codelaunch","redirect_uris":["http://127.0.0.1/codelaunch-mcp"]}' ||
    return 1
  if ! jq -ejs 'select(length == 1) | .[0].client_id | strings | select(length > 0)' \
    "$mcp_tmp/body" > "$mcp_tmp/client" 2>/dev/null; then
    echo 'could not register the MCP client' >&2
    return 1
  fi
}

mcp_token() {
  local direct=0 use_cloudflare=0 challenge
  local redirect_uri=http://127.0.0.1/codelaunch-mcp
  if [ "$#" -lt 2 ] || [ "$#" -gt 3 ] || [ "$1" != --url ] ||
    { [ "$#" -eq 3 ] && [ "$3" != --direct ]; }; then
    echo 'usage: codelaunch mcp token --url URL [--direct]' >&2
    return 2
  fi
  [ "$#" -ne 3 ] || direct=1
  mcp_select_origin "$2" || return $?
  case "$mcp_base" in
    https://*) [ "$direct" = 1 ] || use_cloudflare=1 ;;
    http://*)
      if [ "$mcp_loopback_http" = 0 ]; then
        if [ "$direct" = 0 ]; then
          echo "$mcp_base is plain http. Use https, or pass --direct if you trust this network." >&2
          return 2
        fi
        echo 'Direct connections skip Cloudflare Access, and plain http sends the token unencrypted. Use it only on a network you trust.' >&2
      fi
      ;;
  esac

  mcp_make_temp_dir || return 1
  if [ "$use_cloudflare" = 1 ]; then
    if ! mcp_load_record || ! mcp_cloudflare_headers "$mcp_tmp/credentials" cloudflare; then
      mcp_read_cloudflare || return 1
    fi
  fi
  until mcp_prepare_oauth; do
    if [ "$use_cloudflare" = 0 ] || [ "$mcp_cloudflare_rejected" = 0 ] || [ "$mcp_cloudflare_prompts" -ge 2 ]; then
      return 1
    fi
    mcp_read_cloudflare || return 1
  done

  if ! openssl rand -base64 32 2>/dev/null | tr '/+' '_-' | tr -d '=\n' > "$mcp_tmp/verifier" ||
    ! challenge=$(openssl dgst -sha256 -binary < "$mcp_tmp/verifier" 2>/dev/null |
      openssl base64 -A 2>/dev/null | tr '/+' '_-' | tr -d '=\n') ||
    ! openssl rand -base64 16 2>/dev/null | tr '/+' '_-' | tr -d '=\n' > "$mcp_tmp/state"; then
    echo 'could not generate MCP authorization parameters' >&2
    return 1
  fi
  if ! mcp_read_pairing; then
    echo 'enter a two-minute code from codelaunch server mcp pair' >&2
    return 1
  fi
  jq -n --rawfile pairing "$mcp_tmp/pairing" --rawfile client "$mcp_tmp/client" \
    --rawfile state "$mcp_tmp/state" --arg redirect "$redirect_uri" \
    --arg challenge "$challenge" --arg resource "$mcp_base/mcp" '
      {authorization: {response_type: "code", client_id: $client, redirect_uri: $redirect,
        code_challenge: $challenge, code_challenge_method: "S256", state: $state, resource: $resource},
       decision: {_tag: "pairing-code", access: "read-only", code: $pairing}}
    ' > "$mcp_tmp/decision" 2>/dev/null || return 1
  if ! mcp_request 8 POST /oauth/mcp/decision --header 'Content-Type: application/json' \
    --data-binary "@$mcp_tmp/decision"; then
    echo 'could not reach the MCP authorization endpoint' >&2
    return 1
  fi
  if mcp_access_error; then return 1; fi
  mcp_read_decision "$redirect_uri" || return 1

  mcp_oauth_request 'could not get an MCP token' POST /oauth/mcp/token \
    --data-urlencode grant_type=authorization_code --data-urlencode "code@$mcp_tmp/code" \
    --data-urlencode "redirect_uri=$redirect_uri" --data-urlencode "client_id@$mcp_tmp/client" \
    --data-urlencode "code_verifier@$mcp_tmp/verifier" --data-urlencode "resource=$mcp_base/mcp" || return 1
  if ! jq -es --arg url "$mcp_base" --slurpfile cloudflare "$mcp_tmp/cloudflare" '
      select(length == 1) | .[0] | .access_token as $token | .expires_in as $lifetime
      | select(.scope == "orchestration:read" and (.token_type | ascii_downcase) == "bearer")
      | select($token | strings | test("\\A[!-~]+\\z"))
      | select($lifetime | numbers | . > 0)
      | {url: $url, token: $token, access: "read-only", expiresAt: (now + $lifetime | floor | todateiso8601)}
        + (if $cloudflare == [] then {} else {cloudflare: $cloudflare[0]} end)
    ' "$mcp_tmp/body" > "$mcp_tmp/credentials" 2>/dev/null; then
    echo 'the server did not issue a read-only MCP bearer token' >&2
    return 1
  fi

  if [ -L "$mcp_token_dir" ] || [ -L "$mcp_token_file" ] || [ -d "$mcp_token_file" ]; then
    echo "could not write the MCP token to $mcp_token_file" >&2
    return 1
  fi
  if ! mkdir -p "$mcp_token_dir" || ! mcp_owner_only "$mcp_token_dir" ||
    ! mcp_staged=$(mktemp "$mcp_token_dir/.credentials.XXXXXXXX") || ! mcp_private_file "$mcp_staged" ||
    ! cat "$mcp_tmp/credentials" > "$mcp_staged" || ! mv -f "$mcp_staged" "$mcp_token_file"; then
    echo "could not write the MCP token to $mcp_token_file" >&2
    return 1
  fi
  mcp_staged=''
  printf 'MCP token saved for %s\n' "$mcp_base"
  jq -r '"Expires: \(.expiresAt)"' "$mcp_tmp/credentials"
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
  [ "$mcp_status" != "$expected" ] || return 0
  mcp_access_error || echo "the MCP server answered HTTP $mcp_status (expected $expected)" >&2
  return 1
}

mcp_call() {
  local params='{}' version record_loaded=0 has_cloudflare=0
  if [ "$#" -lt 3 ] || [ "$#" -gt 4 ] || [ "$1" != --url ] || [ -z "$3" ] || [[ "$3" == --* ]]; then
    echo 'usage: codelaunch mcp call --url URL METHOD [JSON]' >&2
    return 2
  fi
  [ "$#" -ne 4 ] || params=$4
  mcp_select_origin "$2" || return $?
  mcp_make_temp_dir || return 1
  if [ "$mcp_scheme" = http ] && [ "$mcp_loopback_http" = 0 ]; then
    mcp_renew_option=' --direct'
  fi
  if [ ! -e "$mcp_token_file" ] && [ ! -L "$mcp_token_file" ]; then
    echo "no MCP token for $mcp_base. Set one up with codelaunch mcp token --url $mcp_base$mcp_renew_option" >&2
    return 1
  fi
  if mcp_load_record; then
    record_loaded=1
    if jq -e 'has("cloudflare")' "$mcp_tmp/credentials" >/dev/null; then
      has_cloudflare=1
    elif [ "$mcp_scheme" = https ]; then
      mcp_renew_option=' --direct'
    fi
  fi
  if [ "$record_loaded" = 0 ] ||
    ! jq -ej '.token | strings | select(test("\\A[!-~]+\\z"))' \
      "$mcp_tmp/credentials" > "$mcp_tmp/token" 2>/dev/null; then
    echo "invalid read-only MCP token file for $mcp_base. Get a new token with codelaunch mcp token --url $mcp_base$mcp_renew_option" >&2
    return 1
  fi
  if [ "$has_cloudflare" = 1 ]; then
    if [ "$mcp_scheme" != https ] || ! mcp_cloudflare_headers "$mcp_tmp/credentials" cloudflare; then
      echo "invalid Cloudflare credentials for $mcp_base. Renew them with codelaunch mcp token --url $mcp_base" >&2
      return 1
    fi
  fi
  if ! printf '%s' "$params" | jq -ecs --arg method "$3" '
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
    echo "could not reach the MCP server at $mcp_base to start a session" >&2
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
  local mcp_tmp='' mcp_staged='' mcp_base='' mcp_scheme='' mcp_status='' mcp_session_open=0
  local mcp_loopback_http=0 mcp_renew_option=''
  local mcp_cloudflare_rejected=0 mcp_cloudflare_file_used=0 mcp_cloudflare_prompts=0
  local mcp_token_dir="$HOME/.ssh/codelaunch-mcp" mcp_protocol=2025-06-18
  local mcp_token_file=''
  umask 077
  trap mcp_cleanup EXIT
  trap 'exit 129' HUP
  trap 'exit 130' INT
  trap 'exit 143' TERM

  case "${1:-}" in
    token) shift; mcp_token "$@" ;;
    call) shift; mcp_call "$@" ;;
    -h|--help|help) mcp_usage ;;
    *) mcp_usage >&2; return 2 ;;
  esac
)
