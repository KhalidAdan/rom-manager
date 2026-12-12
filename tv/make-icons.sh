#!/bin/sh
# ROMSTHO's icon for the Apple TV, made from the web app's (public/icons):
# tvOS wants it in layers, so the focus can tilt it, at its own sizes, and a
# wide Top Shelf picture besides. The back layer is the icon's near-black, and
# the front is the cartridge. Run it again when the icon changes:
#
#   sh tv/make-icons.sh
#
# Needs ImageMagick (brew install imagemagick).
set -eu
here=$(cd "$(dirname "$0")" && pwd)
icon="$here/../public/icons/icon-512x512.png"
out="$here/Romstho/Assets.xcassets/App Icon & Top Shelf Image.brandassets"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# The icon is small and the Top Shelf isn't, so the cartridge is cut out afresh: enlarged, its edges made hard
# again, and filled with its two colours. What's dark in it is left clear.
magick "$icon" -colorspace gray -resize 800% -blur 0x5 -level 38%,46% "$work/shape.png"
magick -size 4096x4096 'xc:#f2f1ea' -fill '#d6a33b' -draw 'rectangle 900,2370 3220,2640' \
  "$work/shape.png" -alpha off -compose CopyOpacity -composite -trim +repage "$work/cartridge.png"

back() { magick -size "$1x$2" gradient:'#242424'-'#0a0a0a' -colorspace sRGB -type TrueColor "PNG24:$3"; }
# front <width> <height> <how wide the cartridge is> <file>
front() { magick -background none "$work/cartridge.png" -resize "$3x" -gravity center -extent "$1x$2" "$4"; }
shelf() { back "$1" "$2" "$work/back.png"; front "$1" "$2" "$3" "$work/front.png"; magick "$work/back.png" "$work/front.png" -composite "PNG24:$4"; }

home="$out/App Icon.imagestack"
store="$out/App Icon - App Store.imagestack"
back 400 240 "$home/Back.imagestacklayer/Content.imageset/back.png"
back 800 480 "$home/Back.imagestacklayer/Content.imageset/back@2x.png"
front 400 240 290 "$home/Front.imagestacklayer/Content.imageset/front.png"
front 800 480 580 "$home/Front.imagestacklayer/Content.imageset/front@2x.png"
back 1280 768 "$store/Back.imagestacklayer/Content.imageset/back.png"
front 1280 768 928 "$store/Front.imagestacklayer/Content.imageset/front.png"
shelf 1920 720 640 "$out/Top Shelf Image.imageset/top-shelf.png"
shelf 3840 1440 1280 "$out/Top Shelf Image.imageset/top-shelf@2x.png"
shelf 2320 720 640 "$out/Top Shelf Image Wide.imageset/top-shelf-wide.png"
shelf 4640 1440 1280 "$out/Top Shelf Image Wide.imageset/top-shelf-wide@2x.png"
echo "made the icon and the Top Shelf pictures in $out"
