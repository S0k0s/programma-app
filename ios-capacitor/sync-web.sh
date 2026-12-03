#!/bin/sh
# Bundles the web app into the native project so the store build ships the
# files itself (App Store Guideline 4.2 rejects apps that only load a
# website) — instead of loading the live site via server.url. Run this
# before every iOS/Android store build; then build/archive in Xcode.
set -e
cd "$(dirname "$0")"
rm -rf www && mkdir -p www/lib
cp ../index.html ../firebase-config.js ../favicon.svg ../manifest.json ../sw.js www/
cp ../lib/app-core.js www/lib/
cp -R ../icons www/icons
mkdir -p www/assets && cp -R ../assets/exercises www/assets/
npx cap sync ios
