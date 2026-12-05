#!/usr/bin/env bash
# ops/next.sh (NXT-01): the separate local review stack, Compose project `glidepath-next`.
#
#   ops/next.sh init              create .env.next from .env.next.example with fresh random secrets (never overwrites)
#   ops/next.sh build [service]   build glidepath/logic:next then glidepath/web:next, one at a time (16 GB Mac)
#   ops/next.sh up                start db, migrate, logic, worker, web and mail (never builds; run `build` first)
#   ops/next.sh down [--wipe]     remove the glidepath-next containers and network; volumes stay unless --wipe
#   ops/next.sh logs [args]       docker compose logs (default: --tail 100 -f)
#   ops/next.sh ps                docker compose ps
#
# Every call is `docker compose -p glidepath-next -f docker-compose.next.yml --env-file .env.next`: another project
# (the live demo, `glidepath`) is never named, and its .env is never read. Web https://localhost:8443 and
# http://localhost:8081, mailpit http://localhost:8026. Images are tagged `next`; glidepath/*:dev is never touched.
# Written for bash 3.2 (macOS).

set -eu -o pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

PROJECT=glidepath-next
FILE=docker-compose.next.yml
ENVFILE=.env.next

dc() { docker compose -p "$PROJECT" -f "$FILE" --env-file "$ENVFILE" "$@"; }

need_env() {
  [ -f "$ENVFILE" ] || { echo "next: $ENVFILE missing; run ops/next.sh init" >&2; exit 2; }
}

mem_check() {
  command -v memory_pressure >/dev/null 2>&1 || return 0
  memory_pressure 2>/dev/null | grep -i 'free percentage' || true
}

cmd="${1:-}"
[ $# -gt 0 ] && shift

case "$cmd" in
  init)
    if [ -f "$ENVFILE" ]; then echo "next: $ENVFILE exists, left as it is"; exit 0; fi
    command -v openssl >/dev/null 2>&1 || { echo "next: openssl is needed to generate secrets" >&2; exit 2; }
    umask 077
    awk -v a="$(openssl rand -hex 24)" -v b="$(openssl rand -hex 24)" -v c="$(openssl rand -hex 24)" -v d="$(openssl rand -hex 24)" '
      /^POSTGRES_PASSWORD=$/ { print "POSTGRES_PASSWORD=" a; next }
      /^OWNER_DB_PASSWORD=$/ { print "OWNER_DB_PASSWORD=" b; next }
      /^APP_DB_PASSWORD=$/ { print "APP_DB_PASSWORD=" c; next }
      /^AUTH_SECRET=$/ { print "AUTH_SECRET=" d; next }
      { print }' .env.next.example > "$ENVFILE"
    echo "next: wrote $ENVFILE with fresh secrets"
    ;;
  build)
    need_env
    services="${1:-logic web}"
    for s in $services; do
      case "$s" in logic|web) ;; *) echo "next: build takes logic or web, not '$s'" >&2; exit 2 ;; esac
      echo "next: memory before building $s:"; mem_check
      dc build "$s"
    done
    echo "next: memory after build:"; mem_check
    ;;
  up)
    need_env
    for img in glidepath/logic:next glidepath/web:next; do
      docker image inspect "$img" >/dev/null 2>&1 || { echo "next: image $img missing; run ops/next.sh build" >&2; exit 2; }
    done
    dc up -d --no-build "$@"
    echo "next: https://localhost:8443  http://localhost:8081  mailpit http://localhost:8026"
    ;;
  down)
    need_env
    wipe=""
    for a in "$@"; do
      case "$a" in --wipe) wipe="-v" ;; *) echo "next: down takes --wipe only, not '$a'" >&2; exit 2 ;; esac
    done
    # shellcheck disable=SC2086
    dc down --remove-orphans $wipe
    ;;
  logs)
    need_env
    if [ $# -eq 0 ]; then dc logs --tail 100 -f; else dc logs "$@"; fi
    ;;
  ps)
    need_env
    dc ps "$@"
    ;;
  *)
    sed -n '2,/^# Written for/p' "${BASH_SOURCE[0]}" | sed '$d' | sed 's/^# \{0,1\}//'
    [ -z "$cmd" ] || [ "$cmd" = -h ] || [ "$cmd" = --help ] || exit 2
    ;;
esac
