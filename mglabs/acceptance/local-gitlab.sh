#!/bin/sh
# Run from the repository root. Use only a new, isolated, unexposed GitLab CE.
set -eu
name="studio-gitlab-$(openssl rand -hex 10)"
podman network create --internal "$name" >/dev/null
cleanup() {
  if [ -n "${container:-}" ]; then
    podman stop -t 30 "$container" >/dev/null || true
    podman rm -v "$container" >/dev/null
  fi
  podman network rm "$name" >/dev/null
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
export GITLAB_OMNIBUS_CONFIG="external_url 'http://gitlab.local'; prometheus_monitoring['enable']=false; puma['worker_processes']=0; sidekiq['concurrency']=5; gitlab_rails['usage_ping_enabled']=false; gitlab_rails['smtp_enable']=false; gitlab_kas['enable']=false; letsencrypt['enable']=false; registry['enable']=false; gitlab_rails['initial_root_password']='$(openssl rand -hex 25)';"
container=$(podman run --pull=never -d --name "$name" --hostname gitlab.local --network "$name" --shm-size 256m --env GITLAB_OMNIBUS_CONFIG docker.io/gitlab/gitlab-ce:latest)
unset GITLAB_OMNIBUS_CONFIG
attempts=0
until podman exec "$container" curl -fsS --max-time 4 http://127.0.0.1/-/readiness >/dev/null 2>&1; do
  attempts=$((attempts+1))
  if [ "$attempts" -gt 100 ]; then echo 'GitLab did not become ready' >&2; exit 1; fi
  sleep 4
done
MGLABS_GITLAB_FIXTURE="$name" bun mglabs/acceptance/local-gitlab.mjs
