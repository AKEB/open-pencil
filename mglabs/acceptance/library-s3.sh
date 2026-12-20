#!/bin/sh
set -eu
export AWS_ACCESS_KEY_ID=drill
AWS_SECRET_ACCESS_KEY=$(openssl rand -hex 24)
export AWS_SECRET_ACCESS_KEY
dir=$(mktemp -d)
cid=$(docker run --pull=never -d --rm --memory=1g --cpus=2 -e AWS_ACCESS_KEY_ID -e AWS_SECRET_ACCESS_KEY -p 127.0.0.1::8333 docker.io/chrislusf/seaweedfs:latest server -s3 -ip=127.0.0.1 -ip.bind=0.0.0.0 -dir=/data -volume.max=32 -master.volumeSizeLimitMB=128)
trap 'docker stop "$cid" >/dev/null' EXIT
echo "Disposable bucket startup";url="http://$(docker port "$cid" 8333/tcp)"
curl --silent --show-error --retry-all-errors --retry 15 --retry-delay 1 --retry-max-time 25 "$url/" >/dev/null
for phase in publish place revise accept verify approve
do
 bun mglabs/acceptance/library-s3.mjs "$phase" "$dir/design.fig" "$url"
done
# The readers share one library. Only one team's key is retired.
configure(){
  printf '%s\n' "s3.configure $* -apply" | docker exec -i "$cid" weed shell >/dev/null 2>&1
}
for key in red blue
do
  configure -user="$key" -actions=Read,List -buckets=approved -access_key="$key" -secret_key="$key$AWS_SECRET_ACCESS_KEY"
done
sleep 3
bun mglabs/acceptance/library-s3.mjs readers "$dir/design.fig" "$url"
configure -user=red -delete
sleep 3
bun mglabs/acceptance/library-s3.mjs retired "$dir/design.fig" "$url"
