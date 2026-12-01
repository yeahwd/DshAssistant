#!/bin/sh
set -eu
ios_dir=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
work_dir=$(mktemp -d "${TMPDIR:-/tmp}/workplace-ios-check.XXXXXXXX")
trap 'rm -rf "$work_dir"' EXIT
swiftc -module-cache-path "$work_dir/modules" "$ios_dir/Workplace/WorkplaceAPI.swift" "$ios_dir/Tests/Core.swift" -o "$work_dir/core"
"$work_dir/core"
swiftc -typecheck -module-cache-path "$work_dir/modules" "$ios_dir/Workplace/WorkplaceAPI.swift" "$ios_dir/Tests/Live.swift"
plutil -lint "$ios_dir"/Config/* "$ios_dir"/Workplace/*.lproj/*.strings "$ios_dir/Workplace.xcodeproj/project.pbxproj"
sdk=$(xcrun --sdk macosx --show-sdk-path)
arch=$(uname -m)
swiftc -swift-version 5 -target "$arch-apple-ios17.0-macabi" -sdk "$sdk" \
    -Fsystem "$sdk/System/iOSSupport/System/Library/Frameworks" -I "$sdk/System/iOSSupport/usr/include" \
    -L "$sdk/System/iOSSupport/usr/lib" -module-cache-path "$work_dir/catalyst" "$ios_dir"/Workplace/*.swift -o "$work_dir/Workplace"
vtool -show-build "$work_dir/Workplace"
echo 'PASS complete SwiftUI, UIKit, Keychain and notification app linked under the Mac Catalyst SDK'
