#!/usr/bin/env bash
# Usage: echo MEMORY_TOKEN=test123 > .dev.vars; npm run db:migrate:local; npx wrangler dev --port 8799; then run this on a fresh local DB.
# End-to-end local test: OAuth (DCR + PKCE), MCP with OAuth token, static token, hooks API, dashboard.
set -u
B=http://localhost:8799
J=/tmp/cj.txt; rm -f $J
ok(){ echo "PASS  $1"; }; bad(){ echo "FAIL  $1  ($2)"; }
chk(){ [ "$2" = "$3" ] && ok "$1" || bad "$1" "got $2 want $3"; }

code=$(curl -s -o /tmp/r.txt -D /tmp/h.txt -w '%{http_code}' $B/mcp -X POST -H 'content-type: application/json' -d '{}')
chk "MCP without auth -> 401" "$code" 401
grep -qi 'www-authenticate:.*resource_metadata' /tmp/h.txt && ok "401 points to resource metadata" || bad "WWW-Authenticate" "$(grep -i www-auth /tmp/h.txt)"

prm=$(curl -s $B/.well-known/oauth-protected-resource/mcp)
echo "$prm" | grep -q '"resource":"http://localhost:8799/mcp"' && ok "protected resource metadata" || bad "PRM" "$prm"
asm=$(curl -s $B/.well-known/oauth-authorization-server)
echo "$asm" | grep -q '/oauth/register' && ok "auth server metadata has registration" || bad "ASM" "$asm"

reg=$(curl -s $B/oauth/register -H 'content-type: application/json' -d '{"client_name":"Test Claude","redirect_uris":["https://claude.ai/api/mcp/auth_callback"],"token_endpoint_auth_method":"none","grant_types":["authorization_code","refresh_token"],"response_types":["code"]}')
CID=$(echo "$reg" | node -pe 'JSON.parse(require("fs").readFileSync(0)).client_id')
[ -n "$CID" ] && [ "$CID" != undefined ] && ok "dynamic client registration" || bad "DCR" "$reg"

VER=$(node -e 'console.log(require("crypto").randomBytes(32).toString("base64url"))')
CH=$(node -e 'console.log(require("crypto").createHash("sha256").update(process.argv[1]).digest("base64url"))' "$VER")
RU=https://claude.ai/api/mcp/auth_callback
AUTHQ="response_type=code&client_id=$CID&redirect_uri=$(node -pe 'encodeURIComponent(process.argv[1])' $RU)&code_challenge=$CH&code_challenge_method=S256&state=st123&scope=memory&resource=$(node -pe 'encodeURIComponent(process.argv[1])' $B/mcp)"

code=$(curl -s -c $J -b $J -o /tmp/consent.html -w '%{http_code}' "$B/authorize?$AUTHQ")
chk "consent page shown" "$code" 200
grep -q 'Connect Test Claude' /tmp/consent.html && grep -q 'claude.ai' /tmp/consent.html && ok "consent shows client + redirect host" || bad "consent content" "$(head -c 400 /tmp/consent.html)"
HANDLE=$(grep -o 'name="handle" value="[^"]*"' /tmp/consent.html | sed 's/.*value="//;s/"$//' | node -pe 'require("fs").readFileSync(0,"utf8").trim().replace(/&#(\d+);/g,(_,n)=>String.fromCharCode(n))')

code=$(curl -s -c $J -b $J -o /dev/null -w '%{http_code}' $B/authorize --data-urlencode "handle=$HANDLE" -d decision=approve -d password=wrong)
chk "wrong password rejected" "$code" 401

curl -s -c $J -b $J -o /dev/null -D /tmp/h2.txt $B/authorize --data-urlencode "handle=$HANDLE" -d decision=approve -d password=test123
LOC=$(grep -i '^location:' /tmp/h2.txt | tr -d '\r' | cut -d' ' -f2-)
echo "$LOC" | grep -q '^https://claude.ai/api/mcp/auth_callback?code=' && echo "$LOC" | grep -q 'state=st123' && ok "approve redirects with code + state" || bad "approve redirect" "$LOC $(head -c 300 /tmp/h2.txt)"
CODE=$(node -pe 'new URL(process.argv[1]).searchParams.get("code")' "$LOC")

tok=$(curl -s $B/oauth/token -d grant_type=authorization_code --data-urlencode "code=$CODE" --data-urlencode "redirect_uri=$RU" -d client_id=$CID -d code_verifier=$VER --data-urlencode "resource=$B/mcp")
AT=$(echo "$tok" | node -pe 'JSON.parse(require("fs").readFileSync(0)).access_token')
RT=$(echo "$tok" | node -pe 'JSON.parse(require("fs").readFileSync(0)).refresh_token')
[ -n "$AT" ] && [ "$AT" != undefined ] && ok "token exchange (PKCE)" || bad "token" "$tok"

mcp(){ # $1 bearer, $2 body, $3 session
  curl -s -X POST $B/mcp -H "Authorization: Bearer $1" -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' ${3:+-H "mcp-session-id: $3"} -H 'mcp-protocol-version: 2025-06-18' -D /tmp/mh.txt -d "$2"; }
init='{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}'
for who in oauth static; do
  T=$AT; [ $who = static ] && T=test123
  out=$(mcp "$T" "$init"); SID=$(grep -i '^mcp-session-id:' /tmp/mh.txt | awk '{print $2}' | tr -d '\r')
  echo "$out" | grep -q '"serverInfo":{"name":"code-mem"' && ok "MCP initialize with $who token" || bad "init $who" "$out"
  mcp "$T" '{"jsonrpc":"2.0","method":"notifications/initialized"}' "$SID" >/dev/null
  out=$(mcp "$T" '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"save_memory","arguments":{"project":"shop","title":"Saved via '$who'","content":"checkout bug fixed"}}}' "$SID")
  echo "$out" | grep -q 'Saved memory' && ok "save_memory via $who" || bad "save $who" "$out"
done

code=$(curl -s -o /dev/null -w '%{http_code}' -X POST $B/mcp -H 'Authorization: Bearer not-a-token' -H 'content-type: application/json' -d "$init")
chk "bad token on MCP -> 401" "$code" 401

rt=$(curl -s $B/oauth/token -d grant_type=refresh_token --data-urlencode "refresh_token=$RT" -d client_id=$CID)
echo "$rt" | grep -q access_token && ok "refresh token works" || bad "refresh" "$rt"

# deny path
curl -s -c $J -b $J -o /tmp/consent2.html "$B/authorize?$AUTHQ"
H2=$(grep -o 'name="handle" value="[^"]*"' /tmp/consent2.html | sed 's/.*value="//;s/"$//' | node -pe 'require("fs").readFileSync(0,"utf8").trim().replace(/&#(\d+);/g,(_,n)=>String.fromCharCode(n))')
curl -s -c $J -b $J -o /dev/null -D /tmp/h3.txt $B/authorize --data-urlencode "handle=$H2" -d decision=deny
grep -i '^location:' /tmp/h3.txt | grep -q 'error=access_denied' && ok "deny -> access_denied" || bad "deny" "$(head -c 300 /tmp/h3.txt)"

# hooks API with static token
code=$(curl -s -o /dev/null -w '%{http_code}' -H 'Authorization: Bearer test123' "$B/api/context?project=shop")
chk "hooks API with static token" "$code" 200

# dashboard
code=$(curl -s -o /dev/null -w '%{http_code}' $B/dashboard); chk "dashboard needs login (redirect)" "$code" 302
code=$(curl -s -o /dev/null -w '%{http_code}' $B/login -d password=nope); chk "dashboard wrong password" "$code" 401
D=/tmp/dj.txt; rm -f $D
code=$(curl -s -c $D -o /dev/null -w '%{http_code}' $B/login -d password=test123); chk "dashboard login" "$code" 303
code=$(curl -s -b $D -o /tmp/dash.html -w '%{http_code}' $B/dashboard); chk "dashboard page" "$code" 200
code=$(curl -s -b $D -o /dev/null -w '%{http_code}' $B/api/stats); chk "cookie without CSRF header -> 401" "$code" 401
st=$(curl -s -b $D -H 'X-CodeMem: 1' $B/api/stats); echo "$st" | grep -q '"memories":2' && ok "stats via session ($st)" || bad "stats" "$st"
pr=$(curl -s -b $D -H 'X-CodeMem: 1' $B/api/projects); echo "$pr" | grep -q '"project":"shop","count":2' && ok "projects" || bad "projects" "$pr"
ls=$(curl -s -b $D -H 'X-CodeMem: 1' "$B/api/list?q=checkout"); echo "$ls" | node -e 'const a=JSON.parse(require("fs").readFileSync(0));process.exit(a.length===2?0:1)' && ok "search in dashboard" || bad "list" "$ls"
code=$(curl -s -b $D -H 'X-CodeMem: 1' -o /dev/null -w '%{http_code}' -X PATCH $B/api/memories/1 -H 'content-type: application/json' -d '{"title":"Edited","status":"done"}'); chk "edit memory" "$code" 200
code=$(curl -s -b $D -H 'X-CodeMem: 1' -o /dev/null -w '%{http_code}' -X DELETE $B/api/memories/2); chk "delete memory" "$code" 204
code=$(curl -s -b $D -H 'X-CodeMem: 1' -o /dev/null -w '%{http_code}' -X DELETE $B/api/memories/2); chk "delete again -> 404" "$code" 404
code=$(curl -s -b $D -o /dev/null -w '%{http_code}' -X POST $B/logout); chk "logout" "$code" 303

# connected apps: list, revoke, token stops working
D=/tmp/dj.txt; rm -f $D; curl -s -c $D -o /dev/null $B/login -d password=test123
gr=$(curl -s -b $D -H 'X-CodeMem: 1' $B/api/grants); echo "$gr" | grep -q '"client":"Test Claude"' && ok "connected apps lists the connector by name" || bad "grants" "$gr"
GID=$(echo "$gr" | node -pe 'JSON.parse(require("fs").readFileSync(0))[0].id')
NEWAT=$(echo "$rt" | node -pe 'JSON.parse(require("fs").readFileSync(0)).access_token')
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST $B/mcp -H "Authorization: Bearer $NEWAT" -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' -d "$init"); chk "connector token works before revoke" "$code" 200
code=$(curl -s -b $D -H 'X-CodeMem: 1' -o /dev/null -w '%{http_code}' -X DELETE "$B/api/grants/$(node -pe 'encodeURIComponent(process.argv[1])' "$GID")"); chk "revoke" "$code" 204
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST $B/mcp -H "Authorization: Bearer $NEWAT" -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' -d "$init"); chk "connector token rejected after revoke" "$code" 401

# v0.3 dashboard endpoints
code=$(curl -s -o /dev/null -w '%{http_code}' $B/dash/app.js); chk "dashboard script served" "$code" 200
info=$(curl -s -H 'Authorization: Bearer test123' $B/api/info); echo "$info" | grep -q '"version"' && ok "info endpoint ($info)" || bad "info" "$info"
curl -s -o /dev/null -H 'Authorization: Bearer test123' -H 'content-type: application/json' $B/api/memories -d '{"project":"shop","kind":"log","session_id":"sess-a","title":"Asked one","content":"Asked: one"}'
curl -s -o /dev/null -H 'Authorization: Bearer test123' -H 'content-type: application/json' $B/api/memories -d '{"project":"shop","kind":"summary","session_id":"sess-a","status":"done","title":"Session: did one","content":"- did one"}'
ss=$(curl -s -H 'Authorization: Bearer test123' $B/api/sessions); echo "$ss" | grep -q '"session_id":"sess-a".*"replies":1.*"title":"Session: did one"' && ok "sessions list with summary title" || bad "sessions" "$ss"
code=$(curl -s -o /dev/null -w '%{http_code}' -H 'Authorization: Bearer test123' $B/api/memories/1); chk "get one memory" "$code" 200
lst=$(curl -s -H 'Authorization: Bearer test123' "$B/api/list?exclude=log"); echo "$lst" | grep -q '"kind":"log"' && bad "exclude=log" "$lst" || ok "list without logs"
st=$(curl -s -H 'Authorization: Bearer test123' $B/api/stats); echo "$st" | grep -q '"sessions_week":1' && ok "weekly stats" || bad "weekly stats" "$st"
