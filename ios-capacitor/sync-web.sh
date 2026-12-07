#!/bin/sh
# Bundles the web app into the native project so the store build ships the
# files itself (App Store Guideline 4.2 rejects apps that only load a
# website) — instead of loading the live site via server.url. Run this
# before every iOS/Android store build; then build/archive in Xcode.
set -e
cd "$(dirname "$0")"
rm -rf www && mkdir -p www/lib www/program_templates
cp ../index.html ../firebase-config.js ../favicon.svg ../manifest.json ../sw.js www/
cp ../lib/app-core.js ../lib/exercise-media.js ../lib/exercise-library.json www/lib/
cp ../program_templates/body-recomposition-v1.json www/program_templates/
cp -R ../icons www/icons
mkdir -p www/assets && cp -R ../assets/exercises www/assets/
# Records which commit is inside this native bundle (shown in Profile >
# Diagnostics). "dirty": true means uncommitted web changes were bundled.
BUILD_TARGET=ios sh ../scripts/stamp-build-info.sh www/build-info.json
# Every file the page loads must be inside the bundle.
for f in lib/app-core.js lib/exercise-media.js lib/exercise-library.json program_templates/body-recomposition-v1.json build-info.json; do
  [ -f "www/$f" ] || { echo "missing www/$f" >&2; exit 1; }
done
node ./node_modules/@capacitor/cli/bin/capacitor copy ios
