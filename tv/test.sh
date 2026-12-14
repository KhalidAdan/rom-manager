#!/bin/sh
# Tests the TV app in the Apple TV simulator, against a real ROMSTHO server
# started for it with an empty database. Anything after it goes to xcodebuild:
#
#   sh tv/test.sh
#   sh tv/test.sh -only-testing:RomsthoTests/ServerTests
#
# Needs tv/build-cores.sh to have been run, and the web app built (`npm run build`).
set -eu
here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
port=5198
server=
trap '[ -z "$server" ] || kill "$server" 2> /dev/null; rm -rf "$work"' EXIT

export DATABASE_URL="file:$work/test.db" DISCS_FOLDER="$work/discs" SESSION_SECRET=test DEPLOY_SECRET=test
export TWITCH_CLIENT_ID=none TWITCH_SECRET=none APP_URL= SIGN_IN=accounts

cd "$here/.."
npx prisma migrate deploy > "$work/migrate.log" 2>&1 || { cat "$work/migrate.log"; exit 1; }
seats=$(npx tsx tv/test-server.ts | tail -1)
HOST=127.0.0.1 PORT=$port NODE_ENV=production node_modules/.bin/react-router-serve ./build/server/index.js > "$work/server.log" 2>&1 &
server=$!
for _ in $(seq 30); do
  curl -s -o /dev/null "http://localhost:$port/authenticate" && break
  sleep 1
done

cd "$here"
xcodegen generate > /dev/null
tv=$(xcrun simctl list devices available | grep -m1 'Apple TV' | grep -oE '[0-9A-F-]{36}')
# Saves from the last time would still be there
xcrun simctl bootstatus "$tv" -b > /dev/null
xcrun simctl uninstall "$tv" app.romstho.tv
# xcodebuild hands what starts with TEST_RUNNER_ on to the tests, without it
TEST_RUNNER_ROMSTHO_SERVER="http://localhost:$port" TEST_RUNNER_ROMSTHO_SEATS="$seats" \
  xcodebuild test -project Romstho.xcodeproj -scheme Romstho -destination "id=$tv" -collect-test-diagnostics never "$@"
