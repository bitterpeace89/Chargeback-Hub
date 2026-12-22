#!/bin/sh
# Copies the packaged default/ and static/ folders from a built .tgz into the repo root so
# Cribl can install the app straight from Git. Run after `npm run build && npx apps package`.
set -e
tgz="$1"
[ -f "$tgz" ] || { echo "usage: $0 build/Chargeback_Hub-X.Y.Z.tgz" >&2; exit 1; }
rm -rf default static
tar -xzf "$tgz" default static
test -f static/index.html && test -f default/policies.yml
echo "Synced install layout from $tgz"
