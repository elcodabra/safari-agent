#!/bin/bash
# Waits for the paired iPhone, installs the signed build and launches the host app.
DEV=${1:-00008150-001458862183401C}
APP=$(ls -d ~/Library/Developer/Xcode/DerivedData/SafariAgent-*/Build/Products/Debug-iphoneos/SafariAgent.app | head -1)
for i in $(seq 1 360); do
  if xcrun devicectl device install app --device "$DEV" "$APP" >/tmp/sa-install.log 2>&1; then
    echo "installed"; xcrun devicectl device process launch --device "$DEV" dev.elcodabra.safariagent 2>&1 | tail -1; exit 0
  fi
  [ $((i % 12)) -eq 0 ] && echo "JCODE_PROGRESS {\"message\":\"waiting for iPhone ($((i*5))s)\"}"
  sleep 5
done
echo "timeout"; tail -3 /tmp/sa-install.log; exit 1
