#!/bin/sh
# Logic tests for Shared/*.swift (sessions, pending task, suggestions, event parsing). Runs on the Mac only.
set -e
cd "$(dirname "$0")/.."
out="${TMPDIR:-/tmp}/safari-agent-shared-tests"
swiftc -parse-as-library Shared/Store.swift Shared/Suggestions.swift Shared/Profiles.swift Tests/SharedTests.swift -o "$out"
"$out"
