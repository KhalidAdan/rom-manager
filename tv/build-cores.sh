#!/bin/sh
# Builds the three emulator cores for the Apple TV and its simulator, into
# tv/Cores/ (not kept in the repository). Takes a minute; run it once, and
# again when a version below changes:
#
#   sh tv/build-cores.sh
#
# The versions are the ones inside the browser's player, so a snapshot made in
# one opens in the other. To read them out of a new EmulatorJS:
#
#   bsdtar -xOf public/emulatorjs/data/cores/mgba-wasm.data mgba_libretro.wasm | strings | grep 0.11
#
# Change them here and there together, or not at all.
set -eu

MGBA=c3e2040d615dda8178a061bbde832cd0662cedd1     # 0.11-dev c3e2040d6
GAMBATTE=81ec5705b678e0fd4897d5400d0400214ee5e2c2 # v0.5.0 81ec570
SNES9X=02e4e5c1e4231b04b92b02df203f45497d4541a3   # 1.62.3 02e4e5c

here=$(cd "$(dirname "$0")" && pwd)
out="$here/Cores"
work="$here/.cores-build"
oldest_tvos=17.0
mkdir -p "$out" "$work"

# source <repository> <commit>
source_of() {
  if [ ! -d "$work/$1" ]; then
    git clone --quiet --filter=blob:none --no-checkout "https://github.com/EmulatorJS/$1" "$work/$1"
  fi
  git -C "$work/$1" fetch --quiet origin "$2"
  git -C "$work/$1" checkout --quiet --force "$2"
}

# framework <name> <folder> <makefile> <sdk>
framework() {
  name=$1 folder="$work/$2" makefile=$3 sdk=$4
  target="arm64-apple-tvos$oldest_tvos"
  if [ "$sdk" = appletvsimulator ]; then target="$target-simulator"; fi
  root=$(xcrun --sdk "$sdk" --show-sdk-path)
  # The last four tell mGBA what Apple's C library has, so it doesn't bring its own.
  flags="-target $target -isysroot $root -DHAVE_LOCALE -DHAVE_XLOCALE -DHAVE_STRTOF_L -DHAVE_SNPRINTF_L"

  make -C "$folder" -f "$makefile" platform=tvos-arm64 IOSSDK="$root" clean > /dev/null
  if ! make -C "$folder" -f "$makefile" platform=tvos-arm64 IOSSDK="$root" \
    CC="clang $flags" CXX="clang++ $flags" LD="clang++ $flags" -j8 > "$work/$name-$sdk.log" 2>&1; then
    tail -20 "$work/$name-$sdk.log" >&2
    exit 1
  fi

  made="$work/$sdk/$name.framework"
  rm -rf "$made"
  mkdir -p "$made"
  mv "$folder/${name}_libretro_tvos.dylib" "$made/$name"
  install_name_tool -id "@rpath/$name.framework/$name" "$made/$name"
  platform=AppleTVOS
  if [ "$sdk" = appletvsimulator ]; then platform=AppleTVSimulator; fi
  cat > "$made/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>CFBundleExecutable</key><string>$name</string>
	<key>CFBundleIdentifier</key><string>app.romstho.core.$name</string>
	<key>CFBundleName</key><string>$name</string>
	<key>CFBundlePackageType</key><string>FMWK</string>
	<key>CFBundleShortVersionString</key><string>1.0</string>
	<key>CFBundleVersion</key><string>1</string>
	<key>CFBundleSupportedPlatforms</key><array><string>$platform</string></array>
	<key>MinimumOSVersion</key><string>$oldest_tvos</string>
</dict>
</plist>
PLIST
}

# core <name> <folder> <makefile>
core() {
  for sdk in appletvos appletvsimulator; do framework "$1" "$2" "$3" "$sdk"; done
  rm -rf "$out/$1.xcframework"
  xcodebuild -create-xcframework \
    -framework "$work/appletvos/$1.framework" \
    -framework "$work/appletvsimulator/$1.framework" \
    -output "$out/$1.xcframework" > /dev/null
  echo "built $1"
}

source_of mgba "$MGBA"
source_of gambatte-libretro "$GAMBATTE"
source_of snes9x "$SNES9X"
core mgba mgba Makefile.libretro
core gambatte gambatte-libretro Makefile.libretro
core snes9x snes9x/libretro Makefile
