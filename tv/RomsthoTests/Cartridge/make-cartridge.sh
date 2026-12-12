#!/bin/sh
# Turns cartridge.s into cartridge.gba, with the assembler that comes with Xcode.
set -eu
cd "$(dirname "$0")"
object=$(mktemp)
trap 'rm -f "$object"' EXIT
clang -target armv4t-none-eabi -c cartridge.s -o "$object"
# The program is the object file's .text, as it stands: nothing in it needs linking.
python3 -I - "$object" cartridge.gba <<'PY'
import struct, sys
elf = open(sys.argv[1], "rb").read()
table, = struct.unpack_from("<I", elf, 32)
size, count, names = struct.unpack_from("<HHH", elf, 46)
sections = [struct.unpack_from("<10I", elf, table + i * size) for i in range(count)]
strings = sections[names][4]
named = {elf[strings + s[0]:elf.index(b"\0", strings + s[0])]: s for s in sections}
assert b".rel.text" not in named, "something in it needs linking"
_, _, _, _, start, length, *_ = named[b".text"]
rom = bytearray(elf[start:start + length])
rom[0xBD] = -(0x19 + sum(rom[0xA0:0xBD])) & 0xFF  # the header's checksum
open(sys.argv[2], "wb").write(rom)
print(f"cartridge.gba, {len(rom)} bytes")
PY
