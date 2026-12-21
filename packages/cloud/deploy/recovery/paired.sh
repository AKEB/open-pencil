#!/usr/bin/env bash
# Run from the repository root. Only disposable local fixtures, no production inputs.
set -euo pipefail
base=packages/cloud/deploy/recovery
dir=$(mktemp -d)
pg=
store=
replacement=
cleanup() {
  for id in "$store" "$replacement"; do
    if [[ -n "$id" ]]; then podman stop -t 1 "$id" >/dev/null 2>&1 || true; fi
  done
  if [[ -n "$pg" ]]; then podman stop -t 1 "$pg" >/dev/null || true; fi
  rm -f "$dir"/{pw,s3pw,reopened.fig}
  rmdir "$dir"
}
trap cleanup EXIT
umask 077
openssl rand -hex 24 > "$dir/pw"
openssl rand -hex 24 > "$dir/s3pw"
export POSTGRES_PASSWORD
POSTGRES_PASSWORD=$(cat "$dir/pw")
pg=$(podman run -d --rm --pull never -e POSTGRES_PASSWORD -e POSTGRES_DB=drill78 -p 127.0.0.1:54975:5432 docker.io/library/postgres:17-alpine)
unset POSTGRES_PASSWORD
replacement=$(podman run -d --rm --pull never -p 127.0.0.1:8396:8333 docker.io/chrislusf/seaweedfs:latest server -s3 -dir=/data -ip=127.0.0.1 -ip.bind=0.0.0.0)
store=$(podman run -d --rm --label mglabs.fixture=source150 --pull never -p 127.0.0.1:8395:8333 docker.io/chrislusf/seaweedfs:latest server -s3 -dir=/data -ip=127.0.0.1 -ip.bind=0.0.0.0)
for i in {1..45}; do
  if curl -fsS http://127.0.0.1:8396/ >/dev/null 2>&1 && curl -fsS http://127.0.0.1:8395/ >/dev/null 2>&1 && podman exec "$pg" pg_isready -U postgres -d drill78 >/dev/null; then break; fi
  sleep 1
done
bun "$base/paired.mjs" "$dir" init
bun "$base/large.mjs" "$dir" --paired
bun "$base/paired.mjs" "$dir" restore "$pg" "$store"
