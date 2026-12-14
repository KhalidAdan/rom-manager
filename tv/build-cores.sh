#!/bin/sh
# Builds the emulator cores for the Apple TV and its simulator, into tv/Cores/
# (not kept in the repository). Takes a minute for the first three and six for
# the PSP's; run it once, and again when a version below changes:
#
#   sh tv/build-cores.sh            all of them
#   sh tv/build-cores.sh ppsspp     just that one
#
# The versions are the ones inside the browser's player, so a snapshot made in
# one opens in the other. To read them out of a new EmulatorJS:
#
#   bsdtar -xOf public/emulatorjs/data/cores/mgba-wasm.data mgba_libretro.wasm | strings | grep 0.11
#
# PPSSPP leaves its version out of there, but writes it near the start of every
# snapshot.
#
# Change them here and there together, or not at all.
set -eu

MGBA=c3e2040d615dda8178a061bbde832cd0662cedd1     # 0.11-dev c3e2040d6
GAMBATTE=81ec5705b678e0fd4897d5400d0400214ee5e2c2 # v0.5.0 81ec570
SNES9X=02e4e5c1e4231b04b92b02df203f45497d4541a3   # 1.62.3 02e4e5c
PPSSPP=fa917ebd212e083912d742c830eecb242b6a98ae   # fa917eb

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

# target_of <sdk>: what the compiler calls it
target_of() {
  case $1 in
    appletvsimulator) echo "arm64-apple-tvos$oldest_tvos-simulator" ;;
    *) echo "arm64-apple-tvos$oldest_tvos" ;;
  esac
}

# quietly <log> <command...>: show what it said only if it went wrong
quietly() {
  log="$work/$1.log"
  shift
  if ! "$@" > "$log" 2>&1; then
    tail -20 "$log" >&2
    exit 1
  fi
}

# compile <name> <folder> <makefile> <sdk>
compile() {
  name=$1 folder="$work/$2" makefile=$3 sdk=$4
  root=$(xcrun --sdk "$sdk" --show-sdk-path)
  # The last four tell mGBA what Apple's C library has, so it doesn't bring its own.
  flags="-target $(target_of "$sdk") -isysroot $root -DHAVE_LOCALE -DHAVE_XLOCALE -DHAVE_STRTOF_L -DHAVE_SNPRINTF_L"

  make -C "$folder" -f "$makefile" platform=tvos-arm64 IOSSDK="$root" clean > /dev/null
  quietly "$name-$sdk" make -C "$folder" -f "$makefile" platform=tvos-arm64 IOSSDK="$root" \
    CC="clang $flags" CXX="clang++ $flags" LD="clang++ $flags" -j8
  framework "$name" "$folder/${name}_libretro_tvos.dylib" "$sdk"
}

# framework <name> <library> <sdk>: the library as something an app may carry
framework() {
  name=$1 library=$2 sdk=$3
  made="$work/$sdk/$name.framework"
  rm -rf "$made"
  mkdir -p "$made"
  mv "$library" "$made/$name"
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

# finish <name>: the Apple TV's and the simulator's, as one
finish() {
  rm -rf "$out/$1.xcframework"
  xcodebuild -create-xcframework \
    -framework "$work/appletvos/$1.framework" \
    -framework "$work/appletvsimulator/$1.framework" \
    -output "$out/$1.xcframework" > /dev/null
  echo "built $1"
}

# core <name> <folder> <makefile>
core() {
  for sdk in appletvos appletvsimulator; do compile "$1" "$2" "$3" "$sdk"; done
  finish "$1"
}

# FFmpeg, which plays the films and music on PSP discs: PPSSPP's own copy, with
# its own choice of what to leave out.
# ffmpeg <sdk>
ffmpeg() {
  sdk=$1 made="$work/ffmpeg-$1"
  target="-target $(target_of "$sdk")"
  if [ -f "$made/lib/libavcodec.a" ] && [ "$(cat "$made/version")" = "$ffmpeg_version" ]; then return; fi
  rm -rf "$made"
  cd "$work/ppsspp-ffmpeg"
  . ./shared_options.sh
  # Their list of options is one string, to be taken apart at the spaces
  # shellcheck disable=SC2086
  quietly "ffmpeg-$sdk-configure" ./configure --prefix="$made" $CONFIGURE_OPTS \
    --enable-cross-compile --target-os=darwin --arch=aarch64 --cpu=generic --enable-pic \
    --cc="$(xcrun -f clang)" --sysroot="$(xcrun --sdk "$sdk" --show-sdk-path)" \
    --extra-cflags="$target -D_DARWIN_FEATURE_CLOCK_GETTIME=0" --extra-ldflags="$target"
  make clean > /dev/null 2>&1
  quietly "ffmpeg-$sdk" make -j8 install
  echo "$ffmpeg_version" > "$made/version"
  cd "$here"
}

# The PSP's is a far bigger thing than the others, built its own way.
psp_core() {
  source_of ppsspp "$PPSSPP"
  quietly ppsspp-parts git -C "$work/ppsspp" submodule update --init --recursive --depth 1 --jobs 6 \
    libretro/libretro-common ext/OpenXR-SDK ext/SPIRV-Cross ext/aemu_postoffice ext/armips ext/cpu_features \
    ext/freetype ext/glslang ext/libchdr ext/lua ext/miniupnp ext/naett ext/nanosvg ext/rapidjson ext/rcheevos ext/zstd

  ffmpeg_version=$(git -C "$work/ppsspp" rev-parse HEAD:ffmpeg)
  if [ ! -d "$work/ppsspp-ffmpeg" ]; then
    git clone --quiet --filter=blob:none --no-checkout https://github.com/hrydgard/ppsspp-ffmpeg "$work/ppsspp-ffmpeg"
    # It comes with more than a gigabyte of itself, ready made for other machines
    git -C "$work/ppsspp-ffmpeg" sparse-checkout set --no-cone '/*' '!/Windows*/' '!/android/' '!/ios/' '!/linux/' '!/macosx/' '!/tvos/' '!/wiiu/'
  fi
  git -C "$work/ppsspp-ffmpeg" fetch --quiet origin "$ffmpeg_version"
  git -C "$work/ppsspp-ffmpeg" checkout --quiet --force "$ffmpeg_version"

  for sdk in appletvos appletvsimulator; do
    ffmpeg "$sdk"
    quietly "ppsspp-$sdk-configure" cmake -S "$work/ppsspp" -B "$work/ppsspp-$sdk" -G Ninja \
      -DCMAKE_TOOLCHAIN_FILE="$here/psp-core.cmake" -DTV_SDK="$sdk" -DTV_TARGET="$(target_of "$sdk")" \
      -DCMAKE_BUILD_TYPE=Release -DLIBRETRO=ON -DFFMPEG_DIR="$work/ffmpeg-$sdk" -DCMAKE_POLICY_VERSION_MINIMUM=3.5
    quietly "ppsspp-$sdk" ninja -C "$work/ppsspp-$sdk" ppsspp_libretro
    strip -x "$work/ppsspp-$sdk/lib/ppsspp_libretro.dylib" 2> /dev/null
    framework ppsspp "$work/ppsspp-$sdk/lib/ppsspp_libretro.dylib" "$sdk"
  done
  finish ppsspp

  # What a PSP has built in: its fonts, and tables of how it rounds its numbers
  rm -rf "$out/PPSSPP"
  mkdir "$out/PPSSPP"
  for part in compat.ini flash0 knownfuncs.ini lang langregion.ini ppge_atlas.meta ppge_atlas.zim vfpu; do
    cp -R "$work/ppsspp/assets/$part" "$out/PPSSPP/$part"
  done
}

for name in ${*:-mgba gambatte snes9x ppsspp}; do
  case $name in
    mgba)
      source_of mgba "$MGBA"
      core mgba mgba Makefile.libretro
      ;;
    gambatte)
      source_of gambatte-libretro "$GAMBATTE"
      core gambatte gambatte-libretro Makefile.libretro
      ;;
    snes9x)
      source_of snes9x "$SNES9X"
      core snes9x snes9x/libretro Makefile
      ;;
    ppsspp) psp_core ;;
    *)
      echo "There's no core called $name" >&2
      exit 1
      ;;
  esac
done
