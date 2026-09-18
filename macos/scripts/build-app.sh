#!/bin/zsh
# Builds build/AuraMail.app (release). Usage: scripts/build-app.sh
set -euo pipefail
cd "$(dirname "$0")/.."
VERSION="1.0.0"
swift build -c release --arch arm64 --arch x86_64 2>/dev/null || swift build -c release
BIN="$(swift build -c release --show-bin-path)/AuraMail"
APP=build/AuraMail.app
rm -rf "$APP" && mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp "$BIN" "$APP/Contents/MacOS/AuraMail"

# Icon
ICONSET=build/AuraMail.iconset
rm -rf "$ICONSET" && mkdir -p "$ICONSET"
swiftc -O scripts/make-icon.swift -o build/make-icon 2>/dev/null
for s in 16 32 128 256 512; do
  build/make-icon "$ICONSET/icon_${s}x${s}.png" $s
  build/make-icon "$ICONSET/icon_${s}x${s}@2x.png" $((s * 2))
done
iconutil -c icns "$ICONSET" -o "$APP/Contents/Resources/AppIcon.icns"

cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>AuraMail</string>
  <key>CFBundleDisplayName</key><string>AuraMail</string>
  <key>CFBundleIdentifier</key><string>com.auramail.mac</string>
  <key>CFBundleExecutable</key><string>AuraMail</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$VERSION</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSMinimumSystemVersion</key><string>14.0</string>
  <key>LSApplicationCategoryType</key><string>public.app-category.productivity</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>LSFileQuarantineEnabled</key><true/>
  <key>NSPrincipalClass</key><string>NSApplication</string>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
  <key>CFBundleURLTypes</key><array><dict>
    <key>CFBundleURLName</key><string>Email Address</string>
    <key>CFBundleURLSchemes</key><array><string>mailto</string></array>
  </dict></array>
</dict></plist>
PLIST

# Ad-hoc signature with the hardened runtime so macOS will run it locally (use a Developer ID to distribute).
xattr -cr "$APP"
codesign --force --options runtime --timestamp=none --sign - "$APP"
echo "Built $APP"
