#!/bin/zsh
#
# Builds AuraMail.app with Xcode and stages it in ~/Applications.
#
#   scripts/build-app.sh            release build, staged and ready to open
#   scripts/build-app.sh --debug    faster build, no optimisation
#   scripts/build-app.sh --universal  arm64 + x86_64 (slower; for handing to someone else)
#
# Xcode, not SwiftPM: the app is an Xcode project, and its asset catalogue — which is where the icon comes
# from — is compiled by actool as part of that build. A swift-build would produce a working binary with no icon.
set -euo pipefail
cd "$(dirname "$0")/.."

CONFIG=Release
ARCHFLAGS=()
for arg in "$@"; do
  case "$arg" in
    --debug) CONFIG=Debug ;;
    --universal) ARCHFLAGS=(-arch arm64 -arch x86_64 ONLY_ACTIVE_ARCH=NO) ;;
    *) echo "unknown option: $arg" >&2; exit 2 ;;
  esac
done

# Version stamped from git, so two builds are never the same number.
#
# CFBundleVersion has to increase for macOS to treat a build as newer, and "1" forever meant every build this
# project ever produced called itself 1.0.0 (1) — in Finder, in crash reports, in the server's logs. The commit
# count increases with every commit and never goes backwards, which is exactly the contract. The short SHA says
# WHICH commit, and a tree with uncommitted changes says so rather than pretending to be that commit.
VERSION_NAME="$(awk -F" = " '/MARKETING_VERSION/{gsub(/;/,"",$2); print $2; exit}' AuraMail.xcodeproj/project.pbxproj)"
VERSION_NAME="${VERSION_NAME:-1.0.0}"
BUILD_NUMBER="$(git rev-list --count HEAD 2>/dev/null || echo 1)"
GIT_SHA="$(git rev-parse --short HEAD 2>/dev/null || echo unknown)"
if ! git diff --quiet HEAD -- . 2>/dev/null; then GIT_SHA="$GIT_SHA-dirty"; fi

echo "Building $CONFIG — build $BUILD_NUMBER ($GIT_SHA)…"
# DerivedData deliberately left where Xcode puts it, OUTSIDE this repository. The repo usually lives on an
# iCloud-synced Desktop, which stamps FinderInfo onto files it touches, and codesign refuses to sign a bundle
# carrying one ("resource fork, Finder information, or similar detritus not allowed").
xcodebuild -project AuraMail.xcodeproj -scheme AuraMail -configuration "$CONFIG" "${ARCHFLAGS[@]}" \
  CURRENT_PROJECT_VERSION="$BUILD_NUMBER" build
APP="$(xcodebuild -project AuraMail.xcodeproj -scheme AuraMail -configuration "$CONFIG" -showBuildSettings 2>/dev/null \
      | awk -F' = ' '/ BUILT_PRODUCTS_DIR /{d=$2} / FULL_PRODUCT_NAME /{n=$2} END{print d"/"n}')"
[[ -d "$APP" ]] || { echo "built app not found at $APP" >&2; exit 1; }

# actool fails quietly: a rejected icon leaves an app that builds, runs, and shows a blank document icon in the
# Dock. Fail here instead, where it is obvious.
[[ -f "$APP/Contents/Resources/AppIcon.icns" ]] || { echo "no AppIcon.icns in the bundle — check App/Assets.xcassets" >&2; exit 1; }

mkdir -p ~/Applications
rm -rf ~/Applications/AuraMail.app
cp -R "$APP" ~/Applications/AuraMail.app
xattr -cr ~/Applications/AuraMail.app
# Which commit this is, readable from the app itself. Written after copying, so the build in DerivedData is not
# touched, and re-signed because changing Info.plist invalidates the signature Xcode just applied.
/usr/libexec/PlistBuddy -c "Add :AuraMailGitSHA string $GIT_SHA" ~/Applications/AuraMail.app/Contents/Info.plist >/dev/null 2>&1 \
  || /usr/libexec/PlistBuddy -c "Set :AuraMailGitSHA $GIT_SHA" ~/Applications/AuraMail.app/Contents/Info.plist
codesign --force --options runtime --sign - ~/Applications/AuraMail.app
codesign --verify --strict ~/Applications/AuraMail.app

echo
echo "  ~/Applications/AuraMail.app   $(du -sh ~/Applications/AuraMail.app | cut -f1)  $(lipo -archs ~/Applications/AuraMail.app/Contents/MacOS/AuraMail)"
echo "  version $VERSION_NAME ($BUILD_NUMBER) — $GIT_SHA"
echo "  open ~/Applications/AuraMail.app"
echo
echo "Signed to run locally. To give it to anyone else you need a Developer ID certificate and notarisation,"
echo "or they will have to right-click → Open past Gatekeeper."
