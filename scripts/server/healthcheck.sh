#!/bin/sh
set -eu

url=${1:-http://127.0.0.1:3773/.well-known/t3/environment}
if ! curl --fail --silent --show-error --max-time 10 --output /dev/null "$url"; then
  logger -t kotrai-healthcheck "HTTP check failed for $url"
  exit 1
fi
