#!/bin/sh
# Checks a RUNNING shipit from the outside. Used on your laptop and in CI.
# Usage: sh scripts/smoke.sh http://localhost:3000 secrets/api_key.txt
set -eu
BASE="${1:-http://localhost:3000}"
KEY="$(tr -d '\r\n' < "${2:-secrets/api_key.txt}")"
CODE() { curl -s -o /dev/null -w '%{http_code}' "$@"; }
check() { if [ "$2" = "$3" ]; then echo "PASS  $1"; else echo "FAIL  $1 (got $3, wanted $2)"; exit 1; fi; }

check "app is alive"               200 "$(CODE "$BASE/healthz")"
check "database is reachable"      200 "$(CODE "$BASE/readyz")"
check "write without key refused"  401 "$(CODE -X POST "$BASE/releases")"
check "bad input refused"          400 "$(CODE -X POST "$BASE/releases" -H "x-api-key: $KEY" -H 'content-type: application/json' -d '{"service":"BAD NAME","version":"1"}')"
check "write with key saved"       201 "$(CODE -X POST "$BASE/releases" -H "x-api-key: $KEY" -H 'content-type: application/json' -d '{"service":"smoke-test","version":"1.0.0"}')"
curl -s "$BASE/releases" | grep -q smoke-test && echo "PASS  release is listed"
