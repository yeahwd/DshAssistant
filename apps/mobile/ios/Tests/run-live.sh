#!/bin/sh
set -eu
ios_dir=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
build_dir=$(mktemp -d "${TMPDIR:-/tmp}/workplace-ios-live.XXXXXXXX")
trap 'rm -rf "$build_dir"' EXIT
swiftc -module-cache-path "$build_dir/modules" "$ios_dir/Workplace/WorkplaceAPI.swift" "$ios_dir/Tests/Live.swift" -o "$build_dir/live"
"$build_dir/live"
