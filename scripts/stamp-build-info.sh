#!/bin/sh
# Writes build-info.json for the web build (GitHub Pages) from the current
# commit. Run after committing code changes, then commit build-info.json:
#   scripts/stamp-build-info.sh && git add build-info.json && git commit -m "Stamp build info"
# The recorded commit is the code commit the page was built from.
set -e
# Resolve the output path before changing to the repo root, so relative
# paths (e.g. www/build-info.json from sync-web.sh) stay relative to the caller.
case "${1:-}" in
  "") OUT="" ;;
  /*) OUT="$1" ;;
  *) OUT="$(pwd)/$1" ;;
esac
cd "$(dirname "$0")/.."
OUT="${OUT:-$(pwd)/build-info.json}"
COMMIT=$(git rev-parse --short=7 HEAD)
DIRTY=$(git diff --quiet HEAD -- index.html lib program_templates anthropic-proxy.js 2>/dev/null && echo false || echo true)
VERSION=$(sed -n "s/^const APP_VERSION = '\(.*\)';/\1/p" index.html)
printf '{"version":"%s","commit":"%s","dirty":%s,"builtAt":"%s","target":"%s"}\n' \
  "$VERSION" "$COMMIT" "$DIRTY" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "${BUILD_TARGET:-web}" > "$OUT"
cat "$OUT"
