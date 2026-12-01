#!/bin/sh
set -eu
: "${S33_JSON_JAR:?Set S33_JSON_JAR to org.json:json:20250517}"
for name in S33_ORIGIN S33_CA_PEM S33_USER S33_KEY; do
    printenv "$name" >/dev/null || { echo "Missing $name" >&2; exit 2; }
done
project=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
javac -cp "$S33_JSON_JAR" -d "$out" "$project/app/src/main/java/ai/deepseek/harness/mobile/Workplace.java" "$project/checks/LiveCheck.java"
java -cp "$out:$S33_JSON_JAR" ai.deepseek.harness.mobile.LiveCheck
