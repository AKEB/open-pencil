#!/usr/bin/env bash
set -eo pipefail
sudo apt-get update
sudo apt-get install --yes --no-install-recommends \
  build-essential libappindicator3-dev libdbus-1-dev librsvg2-dev \
  libwebkit2gtk-4.1-dev patchelf pkg-config rpm xdg-utils
