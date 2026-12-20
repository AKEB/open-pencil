#!/bin/bash
set -euo pipefail
export STUDIO_TEST_SECRET="$(uuidgen)"
export AWS_ACCESS_KEY_ID=studio
export AWS_SECRET_ACCESS_KEY="$STUDIO_TEST_SECRET"
id="$(uuidgen | tr '[:upper:]' '[:lower:]')"
container="$(docker run --pull=never -d --rm --memory=1g --cpus=2 -e AWS_ACCESS_KEY_ID -e AWS_SECRET_ACCESS_KEY -p 127.0.0.1:8396:8333 docker.io/chrislusf/seaweedfs:latest server -s3 -ip=127.0.0.1 -ip.bind=0.0.0.0 -dir=/data -volume.max=1)"
trap 'docker stop "$container" >/dev/null' EXIT
for _ in {1..40}; do
 if curl --silent --max-time 2 http://127.0.0.1:8396/ >/dev/null; then break; fi
 sleep 1
done
bun mglabs/acceptance/catalogue.mjs publish "$id"
bun mglabs/acceptance/catalogue.mjs verify "$id"
