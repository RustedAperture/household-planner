#!/bin/sh
# Docker makes a missing data folder as root, and `docker exec` starts as root too.
# Everything has to run as node, or the app could not write to files the other one made.
if [ "$(id -u)" = 0 ]; then
  chown -R node:node "$DATA_DIR"
  exec setpriv --reuid=node --regid=node --init-groups "$@"
fi
exec "$@"
