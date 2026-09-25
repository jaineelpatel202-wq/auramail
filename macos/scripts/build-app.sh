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

echo "Building $CONFIG…"
# DerivedData deliberately left where Xcode puts it, OUTSIDE this repository. The repo usually lives on an
# iCloud-synced Desktop, which stamps FinderInfo onto files it touches, and codesign refuses to sign a bundle
# carrying one ("resource fork, Finder information, or similar detritus not allowed").
xcodebuild -project AuraMail.xcodeproj -scheme AuraMail -configuration "$CONFIG" "${ARCHFLAGS[@]}" build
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
codesign --verify --strict ~/Applications/AuraMail.app

echo
echo "  ~/Applications/AuraMail.app   $(du -sh ~/Applications/AuraMail.app | cut -f1)  $(lipo -archs ~/Applications/AuraMail.app/Contents/MacOS/AuraMail)"
echo "  open ~/Applications/AuraMail.app"
echo
echo "Signed to run locally. To give it to anyone else you need a Developer ID certificate and notarisation,"
echo "or they will have to right-click → Open past Gatekeeper."
